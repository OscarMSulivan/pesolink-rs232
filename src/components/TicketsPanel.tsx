import React, { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Check, Download, Pencil, Search, Trash2, X } from 'lucide-react';
import type { ScaleReading, StorageInfo, WeighTicket } from '../shared/scaleProtocol';

interface TicketsPanelProps {
  tickets: WeighTicket[];
  latestReading: ScaleReading | null;
  storageInfo: StorageInfo;
  decimals: number;
  compactCompletedLimit?: number;
  onCompleteExit: (ticketId: string) => Promise<void>;
  onUpdateTicket: (ticketId: string, reference: string, note: string) => Promise<void>;
  onDeleteTicket: (ticketId: string) => Promise<void>;
}

function getLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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

export const TicketsPanel: React.FC<TicketsPanelProps> = ({
  tickets,
  latestReading,
  storageInfo,
  decimals,
  compactCompletedLimit,
  onCompleteExit,
  onUpdateTicket,
  onDeleteTicket,
}) => {
  const [query, setQuery] = useState('');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editRef, setEditRef] = useState('');
  const [editNote, setEditNote] = useState('');

  const todayKey = getLocalDateKey(Date.now());

  const openTickets = useMemo(() => tickets.filter((t) => t.status === 'open'), [tickets]);

  const completedTickets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tickets
      .filter((t) => t.status === 'completed')
      .filter((t) => {
        if (selectedDate) {
          const entryDate = getLocalDateKey(t.entryTimestamp);
          const exitDate = t.exitTimestamp ? getLocalDateKey(t.exitTimestamp) : '';
          if (entryDate !== selectedDate && exitDate !== selectedDate) return false;
        }
        if (!q) return true;
        return (
          t.folioLabel.toLowerCase().includes(q) ||
          t.reference.toLowerCase().includes(q) ||
          t.note.toLowerCase().includes(q) ||
          (t.netWeight !== null && t.netWeight.toFixed(decimals).includes(q))
        );
      });
  }, [tickets, query, selectedDate, decimals]);

  const visibleCompleted = compactCompletedLimit
    ? completedTickets.slice(0, compactCompletedLimit)
    : completedTickets;

  const todayStats = useMemo(() => {
    const todayDone = tickets.filter(
      (t) =>
        t.status === 'completed' &&
        (getLocalDateKey(t.exitTimestamp ?? t.entryTimestamp) === todayKey)
    );
    const totalNet = todayDone.reduce((acc, t) => acc + (t.netWeight ?? 0), 0);
    return {
      count: todayDone.length,
      totalNet,
      unit: todayDone[0]?.unit ?? latestReading?.unit ?? 'kg',
    };
  }, [tickets, todayKey, latestReading]);

  const filteredNetTotal = useMemo(
    () => completedTickets.reduce((acc, t) => acc + (t.netWeight ?? 0), 0),
    [completedTickets]
  );

  const handleExit = async (ticketId: string) => {
    setBusyId(ticketId);
    try {
      await onCompleteExit(ticketId);
    } finally {
      setBusyId(null);
    }
  };

  const startEdit = (t: WeighTicket) => {
    setEditingId(t.id);
    setEditRef(t.reference);
    setEditNote(t.note);
  };

  const saveEdit = async (ticketId: string) => {
    setBusyId(ticketId);
    try {
      await onUpdateTicket(ticketId, editRef, editNote);
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const csvDownloadUrl = selectedDate
    ? `/api/tickets.csv?date=${encodeURIComponent(selectedDate)}`
    : '/api/tickets.csv';

  return (
    <div className="space-y-6">
      {/* Section A: En Patio / Pendientes de Salida */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              En Patio — Pendientes de Salida ({openTickets.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Unidades con peso de Entrada registrado esperando su segundo pesaje para calcular el Neto
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            Próximo folio: #{String(storageInfo.nextFolio).padStart(4, '0')}
          </span>
        </div>

        {openTickets.length === 0 ? (
          <div className="py-8 px-6 text-center text-xs text-slate-500">
            <p className="font-medium text-slate-700">No hay unidades pendientes de salida</p>
            <p className="mt-1">
              Registra una <strong className="font-medium text-slate-800">Entrada</strong> desde el panel superior cuando la unidad suba a la báscula.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {openTickets.map((t) => {
              const liveWeight = latestReading?.weight ?? null;
              const estNet = liveWeight !== null ? Math.abs(t.entryWeight - liveWeight) : null;
              const estDir =
                liveWeight === null
                  ? null
                  : t.entryWeight > liveWeight
                    ? 'Descarga'
                    : liveWeight > t.entryWeight
                      ? 'Carga'
                      : 'Sin cambio';
              const isEditing = editingId === t.id;

              return (
                <div
                  key={t.id}
                  className="px-5 py-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="flex items-start gap-4 min-w-0 flex-1">
                    <div className="font-mono font-bold text-sm text-cyan-800 tabular-nums pt-0.5 shrink-0">
                      {t.folioLabel}
                    </div>

                    {isEditing ? (
                      <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                        <input
                          type="text"
                          value={editRef}
                          onChange={(e) => setEditRef(e.target.value)}
                          placeholder="Placa / Tarima"
                          maxLength={64}
                          className="h-8 px-2.5 text-xs bg-slate-50 border border-slate-300 rounded-md w-40"
                        />
                        <input
                          type="text"
                          value={editNote}
                          onChange={(e) => setEditNote(e.target.value)}
                          placeholder="Producto / Nota"
                          maxLength={140}
                          className="h-8 px-2.5 text-xs bg-slate-50 border border-slate-300 rounded-md flex-1 min-w-[140px]"
                        />
                        <button
                          type="button"
                          disabled={busyId === t.id}
                          onClick={() => saveEdit(t.id)}
                          className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-medium text-white bg-slate-900 rounded-md cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Guardar
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="h-8 px-2 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold text-slate-900 truncate">{t.reference}</span>
                          {t.note && (
                            <>
                              <span className="text-slate-300" aria-hidden="true">·</span>
                              <span className="text-slate-600 truncate">{t.note}</span>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => startEdit(t)}
                            title="Editar placa o nota"
                            className="text-slate-400 hover:text-slate-700 p-0.5 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500 tabular-nums">
                          <span>Entrada {fmtTime(t.entryTimestamp)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-800 font-medium">
                            Peso 1: {t.entryWeight.toFixed(decimals)} {t.unit}
                          </span>
                          {estNet !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-cyan-700">
                                Neto estimado: {estNet.toFixed(decimals)} {t.unit} ({estDir})
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={!latestReading || busyId === t.id}
                      onClick={() => handleExit(t.id)}
                      className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-cyan-700 hover:bg-cyan-800 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Registrar Salida
                      {latestReading && (
                        <span className="font-mono tabular-nums opacity-90">
                          ({latestReading.weight.toFixed(decimals)} {latestReading.unit})
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={busyId === t.id}
                      onClick={() => onDeleteTicket(t.id)}
                      title="Cancelar y eliminar ticket abierto"
                      className="h-9 w-9 inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                      aria-label="Eliminar ticket"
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

      {/* Section B: Tickets Completados (Persisted DB + Daily CSV) */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Tickets Completados (Base Local + CSV Diario)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Hoy: <strong className="font-semibold text-slate-800">{todayStats.count}</strong> completados · Neto hoy:{' '}
              <strong className="font-semibold text-slate-800">
                {todayStats.totalNet.toFixed(decimals)} {todayStats.unit}
              </strong>{' '}
              · Archivo: <span className="font-mono text-slate-600">{storageInfo.todayCsvFile}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar folio, placa o nota..."
                className="h-9 pl-8 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-lg w-48 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
              />
            </div>

            <select
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="h-9 px-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="">Todas las fechas</option>
              {storageInfo.availableCsvDates.map((d) => (
                <option key={d} value={d}>
                  {d === todayKey ? `${d} (Hoy)` : d}
                </option>
              ))}
            </select>

            <a
              href={csvDownloadUrl}
              download
              className={`h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                tickets.length === 0
                  ? 'pointer-events-none opacity-40 border-slate-200 text-slate-400 bg-slate-50'
                  : 'border-slate-200 text-slate-700 bg-white hover:bg-slate-50'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              {selectedDate ? `CSV ${selectedDate}` : 'CSV Completo'}
            </a>
          </div>
        </div>

        {visibleCompleted.length === 0 ? (
          <div className="py-10 px-6 text-center text-xs text-slate-500">
            <p className="font-medium text-slate-700">Aún no hay tickets completados en este filtro</p>
            <p className="mt-1">
              Cuando registres la <strong className="font-medium text-slate-800">Salida</strong> de una unidad en patio, su Bruto, Tara y Neto se guardarán automáticamente aquí y en el archivo CSV diario.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Folio</th>
                    <th className="py-2.5 px-4">Fecha / Horario</th>
                    <th className="py-2.5 px-4">Placa / Ref.</th>
                    <th className="py-2.5 px-4">Tipo</th>
                    <th className="py-2.5 px-4 text-right">Entrada</th>
                    <th className="py-2.5 px-4 text-right">Salida</th>
                    <th className="py-2.5 px-4 text-right">Bruto</th>
                    <th className="py-2.5 px-4 text-right">Tara</th>
                    <th className="py-2.5 px-4 text-right">Neto</th>
                    <th className="py-2.5 px-4 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {visibleCompleted.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/80 transition-colors h-10">
                      <td className="py-2 px-4 font-mono font-semibold text-cyan-800 tabular-nums whitespace-nowrap">
                        {t.folioLabel}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap text-[11px]">
                        <div>{getLocalDateKey(t.exitTimestamp ?? t.entryTimestamp)}</div>
                        <div>
                          {fmtTime(t.entryTimestamp)} → {fmtTime(t.exitTimestamp)}
                        </div>
                      </td>
                      <td className="py-2 px-4 max-w-[200px]">
                        <div className="font-medium text-slate-900 truncate">{t.reference}</div>
                        {t.note && <div className="text-[11px] text-slate-500 truncate">{t.note}</div>}
                      </td>
                      <td className="py-2 px-4 whitespace-nowrap">
                        {t.operation === 'descarga' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                            Descarga
                          </span>
                        ) : t.operation === 'carga' ? (
                          <span className="inline-flex items-center gap-1 text-cyan-700 font-medium">
                            <ArrowUpRight className="w-3.5 h-3.5" />
                            Carga
                          </span>
                        ) : (
                          <span className="text-slate-500">Sin cambio</span>
                        )}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                        {t.entryWeight.toFixed(decimals)}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                        {t.exitWeight !== null ? t.exitWeight.toFixed(decimals) : '-'}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                        {t.grossWeight !== null ? t.grossWeight.toFixed(decimals) : '-'}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-right text-slate-500 whitespace-nowrap">
                        {t.tareWeight !== null ? t.tareWeight.toFixed(decimals) : '-'}
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-right font-bold text-slate-900 whitespace-nowrap">
                        {t.netWeight !== null ? `${t.netWeight.toFixed(decimals)} ${t.unit}` : '-'}
                      </td>
                      <td className="py-2 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onDeleteTicket(t.id)}
                          className="text-slate-400 hover:text-rose-600 p-1 rounded transition-colors cursor-pointer"
                          aria-label="Eliminar ticket"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
              <span>
                Mostrando {visibleCompleted.length} de {completedTickets.length} tickets completados
              </span>
              <span>
                Neto acumulado en vista:{' '}
                <strong className="text-slate-900">
                  {filteredNetTotal.toFixed(decimals)} {completedTickets[0]?.unit ?? 'kg'}
                </strong>
              </span>
            </div>
          </>
        )}
      </section>
    </div>
  );
};
