import React, { useMemo, useState } from 'react';
import { Download, Search, Trash2 } from 'lucide-react';
import type { CaptureRecord } from '../shared/scaleProtocol';

interface CapturesTableProps {
  captures: CaptureRecord[];
  decimals: number;
  onDeleteCapture: (id?: string) => Promise<void>;
}

export const CapturesTable: React.FC<CapturesTableProps> = ({
  captures,
  decimals,
  onDeleteCapture,
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return captures;
    return captures.filter(
      (c) =>
        c.note.toLowerCase().includes(q) ||
        c.rawAscii.toLowerCase().includes(q) ||
        c.netWeight.toFixed(decimals).includes(q)
    );
  }, [captures, query, decimals]);

  const totalNet = useMemo(
    () => filtered.reduce((acc, item) => acc + item.netWeight, 0),
    [filtered]
  );

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Historial de Pesajes Capturados</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {filtered.length} registros · Acumulado neto: {totalNet.toFixed(decimals)}{' '}
            {filtered[0]?.unit ?? 'kg'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar nota o peso..."
              className="h-9 pl-8 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-lg w-48 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
            />
          </div>

          <a
            href="/api/captures.csv"
            download="pesajes_waveshare.csv"
            className={`h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              captures.length === 0
                ? 'pointer-events-none opacity-40 border-slate-200 text-slate-400 bg-slate-50'
                : 'border-slate-200 text-slate-700 bg-white hover:bg-slate-50'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            Exportar CSV
          </a>

          {captures.length > 0 && (
            <button
              type="button"
              onClick={() => onDeleteCapture(undefined)}
              className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Limpiar
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-12 px-6 text-center text-xs text-slate-500">
          <p className="font-medium text-slate-700">No hay pesajes registrados todavía</p>
          <p className="mt-1">
            Usa el botón <strong className="font-medium">Capturar Pesaje</strong> o activa la auto-captura cuando la báscula estabilice.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Hora</th>
                <th className="py-2.5 px-4">Nota / Lote</th>
                <th className="py-2.5 px-4 text-right">Bruto</th>
                <th className="py-2.5 px-4 text-right">Tara</th>
                <th className="py-2.5 px-4 text-right">Neto</th>
                <th className="py-2.5 px-4">Estado</th>
                <th className="py-2.5 px-4">Trama</th>
                <th className="py-2.5 px-4 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/80 transition-colors h-10">
                  <td className="py-2 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {new Date(item.timestamp).toLocaleTimeString('es-ES', { hour12: false })}
                  </td>
                  <td className="py-2 px-4 text-slate-800 font-medium max-w-[200px] truncate">{item.note}</td>
                  <td className="py-2 px-4 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                    {item.grossWeight.toFixed(decimals)} {item.unit}
                  </td>
                  <td className="py-2 px-4 font-mono tabular-nums text-right text-slate-500 whitespace-nowrap">
                    {item.tareOffset.toFixed(decimals)}
                  </td>
                  <td className="py-2 px-4 font-mono tabular-nums text-right font-semibold text-slate-900 whitespace-nowrap">
                    {item.netWeight.toFixed(decimals)} {item.unit}
                  </td>
                  <td className="py-2 px-4 whitespace-nowrap">
                    <span
                      className={`font-medium ${
                        item.stability === 'stable'
                          ? 'text-emerald-700'
                          : item.stability === 'overload'
                            ? 'text-rose-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {item.stability === 'stable'
                        ? '● Estable'
                        : item.stability === 'overload'
                          ? '✖ Sobrecarga'
                          : '▲ Movimiento'}
                    </span>
                  </td>
                  <td className="py-2 px-4 font-mono text-[11px] text-slate-500 max-w-[200px] truncate">
                    {item.rawAscii}
                  </td>
                  <td className="py-2 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => onDeleteCapture(item.id)}
                      className="text-slate-400 hover:text-rose-600 p-1 rounded transition-colors cursor-pointer"
                      aria-label="Eliminar registro"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
