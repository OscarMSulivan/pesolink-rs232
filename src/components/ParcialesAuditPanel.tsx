import React, { useMemo, useState } from 'react';
import { Download, Play, Search, Trash2 } from 'lucide-react';
import type { ParcialRecord, ScaleReading, StorageInfo } from '../shared/scaleProtocol';

interface ParcialesAuditPanelProps {
  parciales: ParcialRecord[];
  latestReading: ScaleReading | null;
  storageInfo: StorageInfo;
  decimals: number;
  onTriggerEntry: (parcialFolio: string, pesoInicial: number) => Promise<void>;
  onTriggerExit: (parcialFolio: string, pesoFinal: number) => Promise<void>;
  onDeleteParcial: (id: number) => Promise<void>;
}

function fmtTime(ts: number | null): string {
  if (!ts) return '--:--:--';
  return new Date(ts).toLocaleTimeString('es-ES', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function fmtDate(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtSigned(val: number | null, decimals: number, unit: string): string {
  if (val === null) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)} ${unit}`;
}

export const ParcialesAuditPanel: React.FC<ParcialesAuditPanelProps> = ({
  parciales,
  latestReading,
  storageInfo,
  decimals,
  onTriggerEntry,
  onTriggerExit,
  onDeleteParcial,
}) => {
  const [testFolio, setTestFolio] = useState('');
  const [testPesoInicial, setTestPesoInicial] = useState('');
  const [exitInputs, setExitInputs] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const [filterAlert, setFilterAlert] = useState<'all' | 'DISCREPANCIA' | 'BASCULA_OFFLINE'>('all');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const openParciales = useMemo(() => parciales.filter((p) => p.estado === 'abierto'), [parciales]);

  const completedParciales = useMemo(() => {
    const q = query.trim().toLowerCase();
    return parciales
      .filter((p) => p.estado === 'completado')
      .filter((p) => {
        if (filterAlert !== 'all' && p.alerta !== filterAlert) return false;
        if (!q) return true;
        return p.parcialFolio.toLowerCase().includes(q) || p.idLabel.toLowerCase().includes(q);
      });
  }, [parciales, query, filterAlert]);

  const summary = useMemo(() => {
    const completed = parciales.filter((p) => p.estado === 'completado');
    const discrepancies = parciales.filter((p) => p.alerta === 'DISCREPANCIA').length;
    const totalNetScale = completed.reduce((acc, p) => acc + (p.netoBascula ?? 0), 0);
    return { completedCount: completed.length, discrepancies, totalNetScale };
  }, [parciales]);

  const handleTestEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const folio = testFolio.trim();
    const peso = Number(testPesoInicial);
    if (!folio || !Number.isFinite(peso) || peso < 0) return;
    setBusyKey('entry');
    try {
      await onTriggerEntry(folio, peso);
      setTestFolio('');
      setTestPesoInicial('');
    } finally {
      setBusyKey(null);
    }
  };

  const handleExit = async (parcialFolio: string) => {
    const raw = exitInputs[parcialFolio];
    const peso = raw !== undefined && raw.trim() !== '' ? Number(raw) : (latestReading?.weight ?? 0);
    if (!Number.isFinite(peso) || peso < 0) return;
    setBusyKey(parcialFolio);
    try {
      await onTriggerExit(parcialFolio, peso);
      setExitInputs((prev) => {
        const next = { ...prev };
        delete next[parcialFolio];
        return next;
      });
    } finally {
      setBusyKey(null);
    }
  };

  const renderAlerta = (alerta: ParcialRecord['alerta']) => {
    switch (alerta) {
      case 'OK':
        return <span className="text-emerald-700 font-medium">● OK</span>;
      case 'DISCREPANCIA':
        return <span className="text-rose-700 font-semibold">▲ Discrepancia</span>;
      case 'PESO_INESTABLE':
        return <span className="text-amber-700 font-medium">▲ Inestable</span>;
      case 'BASCULA_OFFLINE':
        return <span className="text-rose-700 font-medium">✖ Sin báscula</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Integration Simulator */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Conciliación de Parciales — Sistema MP vs. Báscula Real
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono">
              BD: {storageInfo.dbLabel} · Tolerancia: ±{storageInfo.discrepancyToleranceKg} kg · Abiertos:{' '}
              {openParciales.length} · Completados: {summary.completedCount} · Discrepancias: {summary.discrepancies}
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500">
            API PHP: <code className="text-slate-700">/api/v1/parciales/*</code>
          </span>
        </div>

        {/* Manual Trigger Tester (simulates PHP calling POST /api/v1/parciales/entrada) */}
        <form onSubmit={handleTestEntry} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            type="text"
            value={testFolio}
            onChange={(e) => setTestFolio(e.target.value)}
            placeholder="Folio Parcial MP (ej. PAR-2026-001)"
            maxLength={64}
            required
            className="sm:w-64 h-9 px-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
          />
          <input
            type="number"
            step="any"
            min={0}
            value={testPesoInicial}
            onChange={(e) => setTestPesoInicial(e.target.value)}
            placeholder="Peso inicial capturado en MP (kg)"
            required
            className="flex-1 min-w-0 h-9 px-3 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
          />
          <button
            type="submit"
            disabled={busyKey !== null}
            className="h-9 px-4 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Probar Entrada MP
          </button>
        </form>
      </section>

      {/* Section A: Open Parciales waiting for Exit from MP */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Parciales Abiertos — Esperando Peso Final ({openParciales.length})
          </h3>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            Báscula ahora: {latestReading ? `${latestReading.weight.toFixed(decimals)} ${latestReading.unit}` : 'Sin lectura'}
          </span>
        </div>

        {openParciales.length === 0 ? (
          <div className="py-8 px-6 text-center text-xs text-slate-500">
            No hay parciales abiertos esperando peso de salida. Cuando tu sistema PHP detone{' '}
            <code className="font-mono text-slate-700">POST /api/v1/parciales/entrada</code> aparecerán aquí en tiempo real.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {openParciales.map((p) => {
              const liveWeight = latestReading?.weight ?? null;
              const estNetScale =
                liveWeight !== null && p.pesoInicialBascula !== null
                  ? Math.abs(p.pesoInicialBascula - liveWeight)
                  : null;

              return (
                <div
                  key={p.id}
                  className="px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 hover:bg-slate-50/70"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-cyan-800">{p.idLabel}</span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="font-mono font-semibold text-slate-900">MP: {p.parcialFolio}</span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="font-mono text-slate-500">{fmtTime(p.fechaEntrada)}</span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      {renderAlerta(p.alerta)}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-slate-600">
                      <span>
                        Inicial MP: <strong className="text-slate-900">{p.pesoInicialMp.toFixed(decimals)} {p.unidad}</strong>
                      </span>
                      <span>
                        Inicial Báscula:{' '}
                        <strong className="text-slate-900">
                          {p.pesoInicialBascula !== null ? `${p.pesoInicialBascula.toFixed(decimals)} ${p.unidad}` : 'OFFLINE'}
                        </strong>
                      </span>
                      <span
                        className={
                          p.diferenciaInicial !== null && Math.abs(p.diferenciaInicial) > storageInfo.discrepancyToleranceKg
                            ? 'text-rose-700 font-semibold'
                            : 'text-slate-500'
                        }
                      >
                        Dif. Inicial: {fmtSigned(p.diferenciaInicial, decimals, p.unidad)}
                      </span>
                      {estNetScale !== null && (
                        <span className="text-cyan-700">
                          Neto báscula en vivo: {estNetScale.toFixed(decimals)} {p.unidad}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="number"
                      step="any"
                      min={0}
                      value={exitInputs[p.parcialFolio] ?? ''}
                      onChange={(e) => setExitInputs((prev) => ({ ...prev, [p.parcialFolio]: e.target.value }))}
                      placeholder={latestReading ? `Peso final MP (${latestReading.weight})` : 'Peso final MP'}
                      className="w-40 h-9 px-2.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={busyKey === p.parcialFolio}
                      onClick={() => handleExit(p.parcialFolio)}
                      className="h-9 px-3.5 text-xs font-semibold text-white bg-cyan-700 hover:bg-cyan-800 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Probar Salida MP
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteParcial(p.id)}
                      className="h-9 w-9 inline-flex items-center justify-center text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                      aria-label="Eliminar parcial"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section B: Completed Parciales Audit Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Historial de Parciales Auditados</h3>
            <p className="text-xs font-mono text-slate-500 mt-0.5 tabular-nums">
              {completedParciales.length} registros · Neto báscula acumulado: {summary.totalNetScale.toFixed(decimals)} kg
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar folio MP o ID..."
                className="h-9 pl-8 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-lg w-44"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  { id: 'DISCREPANCIA', label: 'Discrepancias' },
                  { id: 'BASCULA_OFFLINE', label: 'Sin báscula' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterAlert(f.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    filterAlert === f.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <a
              href="/api/parciales.csv"
              download
              className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              CSV Auditoría
            </a>
          </div>
        </div>

        {completedParciales.length === 0 ? (
          <div className="py-10 px-6 text-center text-xs text-slate-500">
            Aún no hay parciales completados en este filtro.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">ID</th>
                  <th className="py-2.5 px-4">Folio MP</th>
                  <th className="py-2.5 px-4">Fecha / Horario</th>
                  <th className="py-2.5 px-4 text-right">Inicial (MP / Básc.)</th>
                  <th className="py-2.5 px-4 text-right">Final (MP / Básc.)</th>
                  <th className="py-2.5 px-4 text-right">Neto MP</th>
                  <th className="py-2.5 px-4 text-right">Neto Báscula</th>
                  <th className="py-2.5 px-4 text-right">Diferencia</th>
                  <th className="py-2.5 px-4">Estado</th>
                  <th className="py-2.5 px-4 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {completedParciales.map((p) => {
                  const hasBigDiff =
                    p.diferenciaNeta !== null && Math.abs(p.diferenciaNeta) > storageInfo.discrepancyToleranceKg;

                  return (
                    <tr key={p.id} className="hover:bg-slate-50/80 transition-colors h-11">
                      <td className="py-2 px-4 font-mono font-semibold text-cyan-800 tabular-nums whitespace-nowrap">
                        {p.idLabel}
                      </td>
                      <td className="py-2 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {p.parcialFolio}
                      </td>
                      <td className="py-2 px-4 font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                        <div>{fmtDate(p.fechaSalida ?? p.fechaEntrada)}</div>
                        <div>
                          {fmtTime(p.fechaEntrada)} → {fmtTime(p.fechaSalida)}
                        </div>
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                        {p.pesoInicialMp.toFixed(decimals)} /{' '}
                        {p.pesoInicialBascula !== null ? p.pesoInicialBascula.toFixed(decimals) : 'OFF'}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                        {p.pesoFinalMp !== null ? p.pesoFinalMp.toFixed(decimals) : '—'} /{' '}
                        {p.pesoFinalBascula !== null ? p.pesoFinalBascula.toFixed(decimals) : 'OFF'}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-right text-slate-700 whitespace-nowrap">
                        {p.netoMp !== null ? `${p.netoMp.toFixed(decimals)} ${p.unidad}` : '—'}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-right font-semibold text-slate-900 whitespace-nowrap">
                        {p.netoBascula !== null ? `${p.netoBascula.toFixed(decimals)} ${p.unidad}` : 'OFFLINE'}
                      </td>
                      <td
                        className={`py-2 px-4 font-mono tabular-nums text-right font-semibold whitespace-nowrap ${
                          hasBigDiff ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {fmtSigned(p.diferenciaNeta, decimals, p.unidad)}
                      </td>
                      <td className="py-2 px-4 whitespace-nowrap">{renderAlerta(p.alerta)}</td>
                      <td className="py-2 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onDeleteParcial(p.id)}
                          className="text-slate-400 hover:text-rose-600 p-1 rounded cursor-pointer"
                          aria-label="Eliminar registro"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
