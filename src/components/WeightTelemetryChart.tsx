import React, { useMemo, useState } from 'react';
import type { ScaleReading, ScaleUnit } from '../shared/scaleProtocol';

interface WeightTelemetryChartProps {
  history: ScaleReading[];
  decimals: number;
  defaultUnit: ScaleUnit;
}

export const WeightTelemetryChart: React.FC<WeightTelemetryChartProps> = ({
  history,
  decimals,
  defaultUnit,
}) => {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const unit = history[history.length - 1]?.unit ?? defaultUnit;

  const stats = useMemo(() => {
    if (history.length === 0) {
      return { min: 0, max: 0, avg: 0 };
    }
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const r of history) {
      if (r.weight < min) min = r.weight;
      if (r.weight > max) max = r.weight;
      sum += r.weight;
    }
    return {
      min,
      max,
      avg: sum / history.length,
    };
  }, [history]);

  const width = 760;
  const height = 210;
  const padLeft = 56;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const chartGeometry = useMemo(() => {
    if (history.length === 0) return null;
    const rawMin = Math.min(stats.min, 0);
    const rawMax = Math.max(stats.max, rawMin + 1);
    const span = rawMax - rawMin || 1;
    const minVal = rawMin - span * 0.08;
    const maxVal = rawMax + span * 0.12;
    const range = maxVal - minVal || 1;

    const points = history.map((reading, i) => {
      const x =
        history.length === 1
          ? padLeft + plotW / 2
          : padLeft + (i / (history.length - 1)) * plotW;
      const y = padTop + plotH - ((reading.weight - minVal) / range) * plotH;
      return { x, y, reading };
    });

    const linePath = points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const areaPath =
      points.length > 1
        ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
        : '';

    const zeroY = padTop + plotH - ((0 - minVal) / range) * plotH;
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const val = minVal + (1 - t) * range;
      const y = padTop + t * plotH;
      return { val, y };
    });

    return { points, linePath, areaPath, zeroY, yTicks };
  }, [history, stats.min, stats.max, plotW, plotH]);

  const hovered = hoverIndex !== null && chartGeometry ? chartGeometry.points[hoverIndex] : null;

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Curva de Estabilidad en Vivo</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Últimas {history.length} lecturas recibidas desde el puente RS232
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs font-mono tabular-nums">
          <div>
            <span className="text-slate-400 mr-1.5">Mín:</span>
            <span className="font-semibold text-slate-800">
              {stats.min.toFixed(decimals)} {unit}
            </span>
          </div>
          <div>
            <span className="text-slate-400 mr-1.5">Prom:</span>
            <span className="font-semibold text-slate-800">
              {stats.avg.toFixed(decimals)} {unit}
            </span>
          </div>
          <div>
            <span className="text-slate-400 mr-1.5">Máx:</span>
            <span className="font-semibold text-cyan-700">
              {stats.max.toFixed(decimals)} {unit}
            </span>
          </div>
        </div>
      </div>

      {history.length === 0 || !chartGeometry ? (
        <div className="h-[210px] flex flex-col items-center justify-center text-center text-slate-400 text-xs">
          <p className="font-medium text-slate-500">Sin serie temporal disponible</p>
          <p className="mt-1 max-w-md">
            Conecta el servidor Waveshare o prueba una trama ASCII para visualizar la curva de pesaje en tiempo real.
          </p>
        </div>
      ) : (
        <div className="relative mt-3">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-[210px] overflow-visible cursor-crosshair select-none"
            onMouseLeave={() => setHoverIndex(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * width;
              const clamped = Math.max(padLeft, Math.min(padLeft + plotW, relX));
              const ratio = (clamped - padLeft) / plotW;
              const idx = Math.round(ratio * (chartGeometry.points.length - 1));
              setHoverIndex(Math.max(0, Math.min(chartGeometry.points.length - 1, idx)));
            }}
          >
            <defs>
              <linearGradient id="weightAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0891b2" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#0891b2" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Y gridlines & labels */}
            {chartGeometry.yTicks.map((tick, i) => (
              <g key={i}>
                <line
                  x1={padLeft}
                  x2={width - padRight}
                  y1={tick.y}
                  y2={tick.y}
                  stroke="#e2e8f0"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={tick.y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono tabular-nums"
                >
                  {tick.val.toFixed(Math.min(decimals, 2))}
                </text>
              </g>
            ))}

            {/* Zero baseline */}
            {chartGeometry.zeroY >= padTop && chartGeometry.zeroY <= padTop + plotH && (
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={chartGeometry.zeroY}
                y2={chartGeometry.zeroY}
                stroke="#94a3b8"
                strokeDasharray="4 4"
                strokeWidth="1"
              />
            )}

            {/* Area & Line */}
            {chartGeometry.areaPath && <path d={chartGeometry.areaPath} fill="url(#weightAreaGrad)" />}
            <path
              d={chartGeometry.linePath}
              fill="none"
              stroke="#0891b2"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Latest point marker */}
            {chartGeometry.points.length > 0 && (
              <circle
                cx={chartGeometry.points[chartGeometry.points.length - 1].x}
                cy={chartGeometry.points[chartGeometry.points.length - 1].y}
                r="3.5"
                fill="#0891b2"
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            )}

            {/* Hover crosshair */}
            {hovered && (
              <g>
                <line
                  x1={hovered.x}
                  x2={hovered.x}
                  y1={padTop}
                  y2={padTop + plotH}
                  stroke="#0f172a"
                  strokeOpacity="0.25"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={hovered.x}
                  cy={hovered.y}
                  r="4.5"
                  fill="#0f172a"
                  stroke="#ffffff"
                  strokeWidth="2"
                />
              </g>
            )}
          </svg>

          {hovered && (
            <div className="mt-2 flex items-center justify-between text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 tabular-nums">
              <span>
                Lectura: <strong className="text-slate-900">{hovered.reading.weight.toFixed(decimals)} {hovered.reading.unit}</strong>
              </span>
              <span>
                {new Date(hovered.reading.timestamp).toLocaleTimeString('es-ES', {
                  hour12: false,
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}{' '}
                · {hovered.reading.stability === 'stable' ? 'Estable' : 'Movimiento'}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
