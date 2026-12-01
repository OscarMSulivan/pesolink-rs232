import fs from 'node:fs';
import path from 'node:path';
import type { CaptureRecord, ScaleConfig, StorageInfo, WeighTicket } from './src/shared/scaleProtocol.ts';

export interface PersistedDatabase {
  version: 1;
  nextFolio: number;
  tickets: WeighTicket[];
  captures: CaptureRecord[];
  config?: Partial<ScaleConfig>;
}

export function getLocalDateKey(timestamp: number = Date.now()): string {
  const d = new Date(timestamp);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatLocalDateTime(timestamp: number | null): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  const date = getLocalDateKey(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${date} ${hh}:${mm}:${ss}`;
}

function escapeCsvCell(val: string): string {
  const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildTicketsCsv(tickets: WeighTicket[], decimals: number): string {
  const header = [
    'Folio',
    'Estado',
    'Operacion',
    'Placa_o_Referencia',
    'Nota_Producto',
    'Fecha_Hora_Entrada',
    'Peso_Entrada',
    'Fecha_Hora_Salida',
    'Peso_Salida',
    'Peso_Bruto',
    'Peso_Tara',
    'Peso_Neto',
    'Unidad',
    'Origen',
  ].join(',');

  const fmtNum = (n: number | null): string => (n === null ? '' : n.toFixed(decimals));

  const rows = tickets.map((t) =>
    [
      escapeCsvCell(t.folioLabel),
      escapeCsvCell(t.status === 'completed' ? 'Completado' : 'En patio'),
      escapeCsvCell(t.operation),
      escapeCsvCell(t.reference),
      escapeCsvCell(t.note),
      escapeCsvCell(formatLocalDateTime(t.entryTimestamp)),
      fmtNum(t.entryWeight),
      escapeCsvCell(formatLocalDateTime(t.exitTimestamp)),
      fmtNum(t.exitWeight),
      fmtNum(t.grossWeight),
      fmtNum(t.tareWeight),
      fmtNum(t.netWeight),
      escapeCsvCell(t.unit),
      escapeCsvCell(t.autoTriggered ? 'Auto-estabilidad' : 'Manual'),
    ].join(',')
  );

  return '\uFEFF' + [header, ...rows].join('\r\n') + '\r\n';
}

export class LocalScaleStorage {
  readonly dataDir: string;
  readonly csvDir: string;
  readonly dbPath: string;

  constructor(baseDir: string) {
    this.dataDir = path.resolve(baseDir, 'data');
    this.csvDir = path.resolve(this.dataDir, 'csv');
    this.dbPath = path.resolve(this.dataDir, 'pesolink-db.json');
    this.ensureDirs();
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.csvDir, { recursive: true });
  }

  load(): PersistedDatabase {
    this.ensureDirs();
    if (!fs.existsSync(this.dbPath)) {
      return {
        version: 1,
        nextFolio: 1,
        tickets: [],
        captures: [],
      };
    }

    try {
      const raw = fs.readFileSync(this.dbPath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
      const tickets = Array.isArray(parsed.tickets) ? parsed.tickets : [];
      const captures = Array.isArray(parsed.captures) ? parsed.captures : [];
      const maxExistingFolio = tickets.reduce((max, t) => Math.max(max, Number(t.folio) || 0), 0);
      const nextFolio = Math.max(Number(parsed.nextFolio) || 1, maxExistingFolio + 1);

      return {
        version: 1,
        nextFolio,
        tickets,
        captures,
        config: parsed.config && typeof parsed.config === 'object' ? parsed.config : undefined,
      };
    } catch (err) {
      console.error('[Storage] Base de datos local dañada, creando respaldo:', err);
      try {
        fs.copyFileSync(this.dbPath, `${this.dbPath}.bak-${Date.now()}`);
      } catch {
        // Ignore backup failure
      }
      return {
        version: 1,
        nextFolio: 1,
        tickets: [],
        captures: [],
      };
    }
  }

  save(db: PersistedDatabase, decimals: number, affectedDateKeys?: string[]): void {
    this.ensureDirs();
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.dbPath);

    if (affectedDateKeys && affectedDateKeys.length > 0) {
      const uniqueDates = Array.from(new Set(affectedDateKeys));
      for (const dateKey of uniqueDates) {
        this.syncDailyCsv(dateKey, db.tickets, decimals);
      }
    }
  }

  syncDailyCsv(dateKey: string, allTickets: WeighTicket[], decimals: number): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
    this.ensureDirs();
    const dayTickets = allTickets
      .filter((t) => getLocalDateKey(t.exitTimestamp ?? t.entryTimestamp) === dateKey || getLocalDateKey(t.entryTimestamp) === dateKey)
      .sort((a, b) => a.folio - b.folio);

    const fileName = `tickets-${dateKey}.csv`;
    const filePath = path.resolve(this.csvDir, fileName);
    if (!filePath.startsWith(this.csvDir + path.sep)) return;

    if (dayTickets.length === 0) {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      return;
    }

    const csvContent = buildTicketsCsv(dayTickets, decimals);
    const tmpCsv = `${filePath}.tmp`;
    fs.writeFileSync(tmpCsv, csvContent, 'utf-8');
    fs.renameSync(tmpCsv, filePath);
  }

  listAvailableCsvDates(tickets: WeighTicket[]): string[] {
    const dates = new Set<string>();
    for (const t of tickets) {
      dates.add(getLocalDateKey(t.entryTimestamp));
      if (t.exitTimestamp) dates.add(getLocalDateKey(t.exitTimestamp));
    }
    try {
      for (const entry of fs.readdirSync(this.csvDir)) {
        const m = /^tickets-(\d{4}-\d{2}-\d{2})\.csv$/.exec(entry);
        if (m) dates.add(m[1]);
      }
    } catch {
      // Ignore read errors
    }
    return Array.from(dates).sort((a, b) => b.localeCompare(a));
  }

  getInfo(
    nextFolio: number,
    tickets: WeighTicket[],
    dbMeta: { engine: 'mysql' | 'local-json'; label: string; discrepancyToleranceKg: number }
  ): StorageInfo {
    const today = getLocalDateKey();
    return {
      dbEngine: dbMeta.engine,
      dbLabel: dbMeta.label,
      dbFile: path.join('data', 'pesolink-db.json'),
      csvDir: path.join('data', 'csv'),
      todayCsvFile: path.join('data', 'csv', `tickets-${today}.csv`),
      availableCsvDates: this.listAvailableCsvDates(tickets),
      nextFolio,
      totalTickets: tickets.length,
      openTicketsCount: tickets.filter((t) => t.status === 'open').length,
      discrepancyToleranceKg: dbMeta.discrepancyToleranceKg,
    };
  }
}
