import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { formatFolio } from './src/shared/scaleProtocol.ts';
import type { ParcialAlerta, ParcialEstado, ParcialRecord, ScaleStability, ScaleUnit } from './src/shared/scaleProtocol.ts';
import { formatLocalDateTime, getLocalDateKey } from './serverStorage.ts';

export interface CreateParcialEntryInput {
  parcialFolio: string;
  pesoInicialMp: number;
  pesoInicialBascula: number | null;
  estabilidadInicial: ScaleStability | 'offline';
  tramaInicialRaw: string | null;
  unidad: ScaleUnit;
  toleranceKg: number;
  decimals: number;
}

export interface CompleteParcialExitInput {
  parcialFolio: string;
  pesoFinalMp: number;
  pesoFinalBascula: number | null;
  estabilidadFinal: ScaleStability | 'offline';
  tramaFinalRaw: string | null;
  toleranceKg: number;
  decimals: number;
}

export interface ListParcialesFilter {
  estado?: ParcialEstado;
  fecha?: string;
  alerta?: ParcialAlerta;
  limit?: number;
}

interface LocalParcialesFile {
  version: 1;
  nextId: number;
  records: ParcialRecord[];
}

function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, Math.min(4, Math.max(0, decimals)));
  return Math.round(val * factor) / factor;
}

function toMysqlDateTime(ts: number): string {
  return formatLocalDateTime(ts);
}

function parseDateValue(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'number') return val;
  const parsed = Date.parse(String(val).replace(' ', 'T'));
  return Number.isFinite(parsed) ? parsed : null;
}

function toNullableNum(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function computeAlert(params: {
  estabilidadInicial: ScaleStability | 'offline';
  estabilidadFinal: ScaleStability | 'offline' | null;
  diferenciaInicial: number | null;
  diferenciaFinal: number | null;
  diferenciaNeta: number | null;
  toleranceKg: number;
}): ParcialAlerta {
  if (params.estabilidadInicial === 'offline' || params.estabilidadFinal === 'offline') {
    return 'BASCULA_OFFLINE';
  }
  const tol = Math.max(0, params.toleranceKg);
  const diffs = [params.diferenciaInicial, params.diferenciaFinal, params.diferenciaNeta].filter(
    (d): d is number => d !== null
  );
  if (diffs.some((d) => Math.abs(d) > tol)) {
    return 'DISCREPANCIA';
  }
  if (params.estabilidadInicial === 'unstable' || params.estabilidadFinal === 'unstable') {
    return 'PESO_INESTABLE';
  }
  return 'OK';
}

function escapeCsvCell(val: string): string {
  const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildParcialesCsv(records: ParcialRecord[], decimals: number): string {
  const header = [
    'ID_Interno',
    'Folio_Parcial_MP',
    'Estado',
    'Alerta',
    'Fecha_Entrada',
    'Peso_Inicial_MP',
    'Peso_Inicial_Bascula',
    'Dif_Inicial',
    'Estabilidad_Inicial',
    'Fecha_Salida',
    'Peso_Final_MP',
    'Peso_Final_Bascula',
    'Dif_Final',
    'Estabilidad_Final',
    'Neto_MP',
    'Neto_Bascula',
    'Dif_Neta',
    'Unidad',
  ].join(',');

  const fmt = (n: number | null): string => (n === null ? '' : n.toFixed(decimals));

  const rows = records.map((r) =>
    [
      escapeCsvCell(r.idLabel),
      escapeCsvCell(r.parcialFolio),
      escapeCsvCell(r.estado),
      escapeCsvCell(r.alerta),
      escapeCsvCell(formatLocalDateTime(r.fechaEntrada)),
      fmt(r.pesoInicialMp),
      fmt(r.pesoInicialBascula),
      fmt(r.diferenciaInicial),
      escapeCsvCell(r.estabilidadInicial),
      escapeCsvCell(formatLocalDateTime(r.fechaSalida)),
      fmt(r.pesoFinalMp),
      fmt(r.pesoFinalBascula),
      fmt(r.diferenciaFinal),
      escapeCsvCell(r.estabilidadFinal ?? ''),
      fmt(r.netoMp),
      fmt(r.netoBascula),
      fmt(r.diferenciaNeta),
      escapeCsvCell(r.unidad),
    ].join(',')
  );

  return '\uFEFF' + [header, ...rows].join('\r\n') + '\r\n';
}

function mapMysqlRow(row: RowDataPacket): ParcialRecord {
  const id = Number(row.id);
  return {
    id,
    idLabel: formatFolio(id),
    parcialFolio: String(row.parcial_folio),
    estado: row.estado === 'completado' ? 'completado' : 'abierto',
    unidad: (row.unidad || 'kg') as ScaleUnit,
    pesoInicialMp: Number(row.peso_inicial_mp),
    pesoInicialBascula: toNullableNum(row.peso_inicial_bascula),
    diferenciaInicial: toNullableNum(row.diferencia_inicial),
    estabilidadInicial: (row.estabilidad_inicial || 'unknown') as ScaleStability | 'offline',
    tramaInicialRaw: row.trama_inicial_raw ? String(row.trama_inicial_raw) : null,
    fechaEntrada: parseDateValue(row.fecha_entrada) ?? Date.now(),
    pesoFinalMp: toNullableNum(row.peso_final_mp),
    pesoFinalBascula: toNullableNum(row.peso_final_bascula),
    diferenciaFinal: toNullableNum(row.diferencia_final),
    estabilidadFinal: row.estabilidad_final ? (String(row.estabilidad_final) as ScaleStability | 'offline') : null,
    tramaFinalRaw: row.trama_final_raw ? String(row.trama_final_raw) : null,
    fechaSalida: parseDateValue(row.fecha_salida),
    netoMp: toNullableNum(row.neto_mp),
    netoBascula: toNullableNum(row.neto_bascula),
    diferenciaNeta: toNullableNum(row.diferencia_neta),
    alerta: (row.alerta || 'OK') as ParcialAlerta,
  };
}

export class ParcialesRepository {
  private pool: mysql.Pool | null = null;
  private engine: 'mysql' | 'local-json' = 'local-json';
  private dbLabel = 'Local JSON (data/parciales-db.json)';
  private localFilePath: string;
  private csvDir: string;
  private localState: LocalParcialesFile = { version: 1, nextId: 1, records: [] };

  constructor(baseDir: string) {
    const dataDir = path.resolve(baseDir, 'data');
    this.csvDir = path.resolve(dataDir, 'csv');
    this.localFilePath = path.resolve(dataDir, 'parciales-db.json');
    fs.mkdirSync(this.csvDir, { recursive: true });
  }

  getEngine(): { engine: 'mysql' | 'local-json'; label: string } {
    return { engine: this.engine, label: this.dbLabel };
  }

  async init(): Promise<void> {
    const host = (process.env.MYSQL_HOST || '').trim();
    const user = (process.env.MYSQL_USER || '').trim();
    const database = (process.env.MYSQL_DATABASE || '').trim();
    const port = Number.parseInt(process.env.MYSQL_PORT || '3306', 10) || 3306;
    const password = process.env.MYSQL_PASSWORD ?? '';

    if (host && user && database) {
      try {
        this.pool = mysql.createPool({
          host,
          port,
          user,
          password,
          database,
          waitForConnections: true,
          connectionLimit: 10,
          queueLimit: 0,
          timezone: 'local',
        });

        await this.pool.query(`
          CREATE TABLE IF NOT EXISTS pesajes_parciales (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT,
            parcial_folio VARCHAR(64) NOT NULL,
            estado ENUM('abierto', 'completado') NOT NULL DEFAULT 'abierto',
            unidad VARCHAR(16) NOT NULL DEFAULT 'kg',
            peso_inicial_mp DECIMAL(12,3) NOT NULL,
            peso_inicial_bascula DECIMAL(12,3) NULL,
            diferencia_inicial DECIMAL(12,3) NULL,
            estabilidad_inicial VARCHAR(16) NOT NULL DEFAULT 'unknown',
            trama_inicial_raw VARCHAR(255) NULL,
            fecha_entrada DATETIME NOT NULL,
            peso_final_mp DECIMAL(12,3) NULL,
            peso_final_bascula DECIMAL(12,3) NULL,
            diferencia_final DECIMAL(12,3) NULL,
            estabilidad_final VARCHAR(16) NULL,
            trama_final_raw VARCHAR(255) NULL,
            fecha_salida DATETIME NULL,
            neto_mp DECIMAL(12,3) NULL,
            neto_bascula DECIMAL(12,3) NULL,
            diferencia_neta DECIMAL(12,3) NULL,
            alerta VARCHAR(32) NOT NULL DEFAULT 'OK',
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY uk_parcial_folio (parcial_folio),
            KEY idx_estado (estado),
            KEY idx_fecha_entrada (fecha_entrada),
            KEY idx_alerta (alerta)
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        `);

        this.engine = 'mysql';
        this.dbLabel = `MySQL (${database}@${host})`;
        console.log(`[DB] Conectado a MySQL independiente: ${database}@${host}:${port}`);
        return;
      } catch (err) {
        console.error('[DB] No se pudo conectar a MySQL, usando respaldo local JSON:', err);
        if (this.pool) {
          await this.pool.end().catch(() => {});
          this.pool = null;
        }
      }
    }

    // Fallback to local atomic JSON
    this.engine = 'local-json';
    this.dbLabel = 'Local JSON (data/parciales-db.json)';
    this.loadLocal();
  }

  private loadLocal(): void {
    if (!fs.existsSync(this.localFilePath)) {
      this.localState = { version: 1, nextId: 1, records: [] };
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.localFilePath, 'utf-8')) as Partial<LocalParcialesFile>;
      const records = Array.isArray(parsed.records) ? parsed.records : [];
      const maxId = records.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
      this.localState = {
        version: 1,
        nextId: Math.max(Number(parsed.nextId) || 1, maxId + 1),
        records,
      };
    } catch {
      this.localState = { version: 1, nextId: 1, records: [] };
    }
  }

  private saveLocal(): void {
    const tmp = `${this.localFilePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.localState, null, 2), 'utf-8');
    fs.renameSync(tmp, this.localFilePath);
  }

  private async syncDailyCsv(dateKey: string, decimals: number): Promise<void> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
    const dayRecords = await this.list({ fecha: dateKey, limit: 2000 });
    const filePath = path.resolve(this.csvDir, `parciales-${dateKey}.csv`);
    if (!filePath.startsWith(this.csvDir + path.sep)) return;
    if (dayRecords.length === 0) {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      return;
    }
    const sorted = [...dayRecords].sort((a, b) => a.id - b.id);
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, buildParcialesCsv(sorted, decimals), 'utf-8');
    fs.renameSync(tmp, filePath);
  }

  async getByFolioOrId(folioOrId: string): Promise<ParcialRecord | null> {
    const key = folioOrId.trim();
    if (!key) return null;

    if (this.pool) {
      const numericId = /^\d+$/.test(key) ? Number(key) : -1;
      const [rows] = await this.pool.execute<RowDataPacket[]>(
        'SELECT * FROM pesajes_parciales WHERE parcial_folio = ? OR id = ? LIMIT 1',
        [key, numericId]
      );
      return rows.length > 0 ? mapMysqlRow(rows[0]) : null;
    }

    const numericId = /^\d+$/.test(key) ? Number(key) : -1;
    return this.localState.records.find((r) => r.parcialFolio === key || r.id === numericId) ?? null;
  }

  async list(filter: ListParcialesFilter = {}): Promise<ParcialRecord[]> {
    const limit = Math.min(2000, Math.max(1, Number(filter.limit) || 200));

    if (this.pool) {
      const clauses: string[] = [];
      const params: Array<string | number> = [];

      if (filter.estado) {
        clauses.push('estado = ?');
        params.push(filter.estado);
      }
      if (filter.alerta) {
        clauses.push('alerta = ?');
        params.push(filter.alerta);
      }
      if (filter.fecha && /^\d{4}-\d{2}-\d{2}$/.test(filter.fecha)) {
        clauses.push('(DATE(fecha_entrada) = ? OR DATE(fecha_salida) = ?)');
        params.push(filter.fecha, filter.fecha);
      }

      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const sql = `SELECT * FROM pesajes_parciales ${where} ORDER BY id DESC LIMIT ${limit}`;
      const [rows] = await this.pool.execute<RowDataPacket[]>(sql, params);
      return rows.map(mapMysqlRow);
    }

    return this.localState.records
      .filter((r) => {
        if (filter.estado && r.estado !== filter.estado) return false;
        if (filter.alerta && r.alerta !== filter.alerta) return false;
        if (filter.fecha) {
          const dIn = getLocalDateKey(r.fechaEntrada);
          const dOut = r.fechaSalida ? getLocalDateKey(r.fechaSalida) : '';
          if (dIn !== filter.fecha && dOut !== filter.fecha) return false;
        }
        return true;
      })
      .slice(0, limit);
  }

  async createEntry(input: CreateParcialEntryInput): Promise<{ record: ParcialRecord; duplicate: boolean }> {
    const existing = await this.getByFolioOrId(input.parcialFolio);
    if (existing && existing.parcialFolio === input.parcialFolio) {
      return { record: existing, duplicate: true };
    }

    const now = Date.now();
    const pesoInicialMp = roundTo(input.pesoInicialMp, input.decimals);
    const pesoInicialBascula =
      input.pesoInicialBascula !== null ? roundTo(input.pesoInicialBascula, input.decimals) : null;
    const diferenciaInicial =
      pesoInicialBascula !== null ? roundTo(pesoInicialMp - pesoInicialBascula, input.decimals) : null;

    const alerta = computeAlert({
      estabilidadInicial: input.estabilidadInicial,
      estabilidadFinal: null,
      diferenciaInicial,
      diferenciaFinal: null,
      diferenciaNeta: null,
      toleranceKg: input.toleranceKg,
    });

    let record: ParcialRecord;

    if (this.pool) {
      const [result] = await this.pool.execute<ResultSetHeader>(
        `INSERT INTO pesajes_parciales (
          parcial_folio, estado, unidad,
          peso_inicial_mp, peso_inicial_bascula, diferencia_inicial,
          estabilidad_inicial, trama_inicial_raw, fecha_entrada, alerta
        ) VALUES (?, 'abierto', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.parcialFolio,
          input.unidad,
          pesoInicialMp,
          pesoInicialBascula,
          diferenciaInicial,
          input.estabilidadInicial,
          input.tramaInicialRaw ? input.tramaInicialRaw.slice(0, 255) : null,
          toMysqlDateTime(now),
          alerta,
        ]
      );
      const id = Number(result.insertId);
      record = {
        id,
        idLabel: formatFolio(id),
        parcialFolio: input.parcialFolio,
        estado: 'abierto',
        unidad: input.unidad,
        pesoInicialMp,
        pesoInicialBascula,
        diferenciaInicial,
        estabilidadInicial: input.estabilidadInicial,
        tramaInicialRaw: input.tramaInicialRaw,
        fechaEntrada: now,
        pesoFinalMp: null,
        pesoFinalBascula: null,
        diferenciaFinal: null,
        estabilidadFinal: null,
        tramaFinalRaw: null,
        fechaSalida: null,
        netoMp: null,
        netoBascula: null,
        diferenciaNeta: null,
        alerta,
      };
    } else {
      const id = this.localState.nextId;
      this.localState.nextId += 1;
      record = {
        id,
        idLabel: formatFolio(id),
        parcialFolio: input.parcialFolio,
        estado: 'abierto',
        unidad: input.unidad,
        pesoInicialMp,
        pesoInicialBascula,
        diferenciaInicial,
        estabilidadInicial: input.estabilidadInicial,
        tramaInicialRaw: input.tramaInicialRaw,
        fechaEntrada: now,
        pesoFinalMp: null,
        pesoFinalBascula: null,
        diferenciaFinal: null,
        estabilidadFinal: null,
        tramaFinalRaw: null,
        fechaSalida: null,
        netoMp: null,
        netoBascula: null,
        diferenciaNeta: null,
        alerta,
      };
      this.localState.records = [record, ...this.localState.records].slice(0, 5000);
      this.saveLocal();
    }

    await this.syncDailyCsv(getLocalDateKey(now), input.decimals);
    return { record, duplicate: false };
  }

  async completeExit(input: CompleteParcialExitInput): Promise<ParcialRecord> {
    const existing = await this.getByFolioOrId(input.parcialFolio);
    if (!existing) {
      throw new Error(`No existe un parcial abierto con folio "${input.parcialFolio}".`);
    }
    if (existing.estado === 'completado') {
      throw new Error(`El parcial "${existing.parcialFolio}" ya fue cerrado previamente.`);
    }

    const now = Date.now();
    const pesoFinalMp = roundTo(input.pesoFinalMp, input.decimals);
    const pesoFinalBascula =
      input.pesoFinalBascula !== null ? roundTo(input.pesoFinalBascula, input.decimals) : null;
    const diferenciaFinal =
      pesoFinalBascula !== null ? roundTo(pesoFinalMp - pesoFinalBascula, input.decimals) : null;

    const netoMp = roundTo(Math.abs(existing.pesoInicialMp - pesoFinalMp), input.decimals);
    const netoBascula =
      existing.pesoInicialBascula !== null && pesoFinalBascula !== null
        ? roundTo(Math.abs(existing.pesoInicialBascula - pesoFinalBascula), input.decimals)
        : null;
    const diferenciaNeta = netoBascula !== null ? roundTo(netoMp - netoBascula, input.decimals) : null;

    const alerta = computeAlert({
      estabilidadInicial: existing.estabilidadInicial,
      estabilidadFinal: input.estabilidadFinal,
      diferenciaInicial: existing.diferenciaInicial,
      diferenciaFinal,
      diferenciaNeta,
      toleranceKg: input.toleranceKg,
    });

    const updated: ParcialRecord = {
      ...existing,
      estado: 'completado',
      pesoFinalMp,
      pesoFinalBascula,
      diferenciaFinal,
      estabilidadFinal: input.estabilidadFinal,
      tramaFinalRaw: input.tramaFinalRaw,
      fechaSalida: now,
      netoMp,
      netoBascula,
      diferenciaNeta,
      alerta,
    };

    if (this.pool) {
      await this.pool.execute(
        `UPDATE pesajes_parciales SET
          estado = 'completado',
          peso_final_mp = ?,
          peso_final_bascula = ?,
          diferencia_final = ?,
          estabilidad_final = ?,
          trama_final_raw = ?,
          fecha_salida = ?,
          neto_mp = ?,
          neto_bascula = ?,
          diferencia_neta = ?,
          alerta = ?
        WHERE id = ?`,
        [
          pesoFinalMp,
          pesoFinalBascula,
          diferenciaFinal,
          input.estabilidadFinal,
          input.tramaFinalRaw ? input.tramaFinalRaw.slice(0, 255) : null,
          toMysqlDateTime(now),
          netoMp,
          netoBascula,
          diferenciaNeta,
          alerta,
          existing.id,
        ]
      );
    } else {
      this.localState.records = this.localState.records.map((r) => (r.id === existing.id ? updated : r));
      this.saveLocal();
    }

    const datesToSync = Array.from(new Set([getLocalDateKey(existing.fechaEntrada), getLocalDateKey(now)]));
    for (const d of datesToSync) {
      await this.syncDailyCsv(d, input.decimals);
    }

    return updated;
  }

  async deleteById(id: number, decimals: number): Promise<boolean> {
    const existing = await this.getByFolioOrId(String(id));
    if (!existing || existing.id !== id) return false;

    if (this.pool) {
      await this.pool.execute('DELETE FROM pesajes_parciales WHERE id = ?', [id]);
    } else {
      this.localState.records = this.localState.records.filter((r) => r.id !== id);
      this.saveLocal();
    }

    const datesToSync = [getLocalDateKey(existing.fechaEntrada)];
    if (existing.fechaSalida) datesToSync.push(getLocalDateKey(existing.fechaSalida));
    for (const d of Array.from(new Set(datesToSync))) {
      await this.syncDailyCsv(d, decimals);
    }
    return true;
  }
}
