import React, { useState } from 'react';
import { LogIn, RotateCcw, Send, Scale } from 'lucide-react';
import type { ConnectionStatus, ScaleConfig, ScaleReading, StabilityTrackerState } from '../shared/scaleProtocol';

interface WeightReadoutDisplayProps {
  status: ConnectionStatus;
  statusMessage: string;
  errorMessage: string | null;
  latestReading: ScaleReading | null;
  stabilityTracker: StabilityTrackerState;
  nextFolio: number;
  localTareOffset: number;
  config: ScaleConfig;
  framesPerSec: number;
  onCreateEntry: (reference: string, note: string) => Promise<void>;
  onLocalTare: (reset: boolean) => Promise<void>;
  onSendCommand: (command: string) => Promise<void>;
}

export const WeightReadoutDisplay: React.FC<WeightReadoutDisplayProps> = ({
  status,
  statusMessage,
  errorMessage,
  latestReading,
  stabilityTracker,
  nextFolio,
  localTareOffset,
  config,
  framesPerSec,
  onCreateEntry,
  onLocalTare,
  onSendCommand,
}) => {
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const isConnected = status === 'connected';
  const weightText = latestReading
    ? latestReading.weight.toFixed(config.decimals)
    : (0).toFixed(config.decimals);
  const unitText = latestReading?.unit ?? config.defaultUnit;
  const nextFolioLabel = `#${String(nextFolio).padStart(4, '0')}`;

  const dwellPct =
    stabilityTracker.dwellTargetMs > 0
      ? Math.min(100, Math.round((stabilityTracker.stableForMs / stabilityTracker.dwellTargetMs) * 100))
      : 0;

  const stabilityMeta = (() => {
    if (!latestReading) {
      return { glyph: '○', label: 'Sin lectura', colorClass: 'text-slate-400' };
    }
    switch (latestReading.stability) {
      case 'stable':
        return { glyph: '●', label: 'Estable', colorClass: 'text-emerald-400' };
      case 'unstable':
        return { glyph: '▲', label: 'En movimiento', colorClass: 'text-amber-400' };
      case 'overload':
        return { glyph: '✖', label: 'Sobrecarga', colorClass: 'text-rose-400' };
      default:
        return { glyph: '◆', label: 'Lectura activa', colorClass: 'text-cyan-400' };
    }
  })();

  const readoutColor = (() => {
    if (!latestReading) return 'text-slate-500';
    if (latestReading.stability === 'overload') return 'text-rose-400';
    if (latestReading.stability === 'unstable') return 'text-amber-300';
    return 'text-slate-50';
  })();

  const handleEntrySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('entry');
    try {
      await onCreateEntry(reference, note);
      setReference('');
      setNote('');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCommand = async (cmd: string, key: string) => {
    setBusyAction(key);
    try {
      await onSendCommand(cmd);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      {/* Main Precision Instrument Housing */}
      <div className="bg-[#0B0E17] px-6 py-6 sm:px-8 sm:py-7 text-slate-100">
        {/* Top Metadata Strip (Unboxed text with middot separators) */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-slate-400 pb-4 border-b border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`font-medium ${stabilityMeta.colorClass}`}>
              {stabilityMeta.glyph} {stabilityMeta.label}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {localTareOffset !== 0
                ? 'Peso Neto (Tara local)'
                : latestReading?.weightMode === 'net'
                  ? 'Peso Neto'
                  : 'Peso Bruto'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Protocolo: {latestReading?.parsedBy ?? config.protocol}</span>
          </div>
          <div className="flex items-center gap-2 tabular-nums">
            <span>{framesPerSec} lecturas/s</span>
            <span aria-hidden="true">·</span>
            <span>
              {latestReading
                ? new Date(latestReading.timestamp).toLocaleTimeString('es-ES', {
                    hour12: false,
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })
                : '--:--:--'}
            </span>
          </div>
        </div>

        {/* Dominant Digital Weight Readout */}
        <div className="py-6 sm:py-8 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-4">
          <div className="flex items-baseline gap-3 min-w-0">
            <span
              className={`font-mono font-bold tabular-nums tracking-tight leading-none text-5xl sm:text-7xl lg:text-[5.25rem] transition-colors duration-150 ${readoutColor}`}
            >
              {weightText}
            </span>
            <span className="font-mono text-2xl sm:text-3xl font-medium text-cyan-400 uppercase shrink-0">
              {unitText}
            </span>
          </div>

          {/* Right secondary breakdown */}
          <div className="grid grid-cols-2 sm:text-right gap-x-6 gap-y-2 text-xs font-mono tabular-nums border-t sm:border-t-0 pt-4 sm:pt-0 border-slate-800/80 shrink-0">
            <div>
              <div className="text-slate-500">Bruto</div>
              <div className="text-slate-200 font-medium text-sm">
                {latestReading ? latestReading.rawWeight.toFixed(config.decimals) : (0).toFixed(config.decimals)} {unitText}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Tara Local</div>
              <div className="text-slate-200 font-medium text-sm">
                {localTareOffset.toFixed(config.decimals)} {unitText}
              </div>
            </div>
          </div>
        </div>

        {/* Stability Dwell Confirmation Strip */}
        <div className="pb-3">
          <div className="flex items-center justify-between text-[11px] font-mono mb-1.5">
            <span className={stabilityTracker.isConfirmedStable ? 'text-emerald-400 font-medium' : 'text-slate-400'}>
              {stabilityTracker.waitingForZero
                ? '● Entrada automática registrada · Esperando retorno a cero para rearmar'
                : stabilityTracker.isConfirmedStable
                  ? `● Peso estable confirmado (${(stabilityTracker.dwellTargetMs / 1000).toFixed(1)}s) — Listo para registrar`
                  : stabilityTracker.stableForMs > 0
                    ? `Confirmando estabilidad: ${(stabilityTracker.stableForMs / 1000).toFixed(1)}s / ${(stabilityTracker.dwellTargetMs / 1000).toFixed(1)}s`
                    : `Esperando carga estable ≥ ${config.autoCaptureMinWeight} ${unitText}`}
            </span>
            <span className="text-slate-500 tabular-nums">{dwellPct}%</span>
          </div>
          <div className="h-1 w-full bg-slate-800 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-150 ${
                stabilityTracker.isConfirmedStable ? 'bg-emerald-400' : 'bg-cyan-400'
              }`}
              style={{ width: `${dwellPct}%` }}
            />
          </div>
        </div>

        {/* Bottom Raw RS232 Frame Preview */}
        <div className="pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
          <div className="flex items-center gap-2 text-slate-400 min-w-0 truncate">
            <span className="text-slate-500 shrink-0">Trama RS232:</span>
            <span className="text-slate-300 truncate">
              {latestReading ? latestReading.rawAscii : 'Esperando datos desde el puerto serie...'}
            </span>
          </div>
          <div className="text-slate-400 shrink-0">
            {status === 'connected' && <span className="text-emerald-400">● En línea</span>}
            {status === 'connecting' && <span className="text-amber-400">▲ Conectando</span>}
            {status === 'listening' && <span className="text-cyan-400">● Escuchando</span>}
            {status === 'waiting-bridge' && <span className="text-amber-400">▲ Esperando Puente LAN</span>}
            {status === 'error' && <span className="text-rose-400">✖ Error de enlace</span>}
            {status === 'disconnected' && <span className="text-slate-500">○ Desconectado</span>}
          </div>
        </div>
      </div>

      {/* Inline Diagnostic Message or Error */}
      {(errorMessage || statusMessage) && (
        <div
          className={`px-6 py-3 text-xs border-b border-slate-200 flex items-center justify-between gap-4 ${
            errorMessage ? 'bg-rose-50 text-rose-800' : 'bg-slate-50 text-slate-600'
          }`}
        >
          <span>{errorMessage || statusMessage}</span>
          <span className="font-mono text-slate-400 shrink-0 hidden sm:inline">
            {config.mode === 'tcp-server' ? `Puerto ${config.port}` : `${config.host}:${config.port}`}
          </span>
        </div>
      )}

      {/* Operator Action Bar: Step 1 Entrada + Quick Scale Commands */}
      <div className="px-6 py-4 bg-white space-y-3">
        <form onSubmit={handleEntrySubmit} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="Placa / Tarima / Unidad (opcional)"
            maxLength={64}
            className="sm:w-52 h-10 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
          />
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Producto, cliente o nota (opcional)..."
            maxLength={140}
            className="flex-1 min-w-0 h-10 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
          />
          <button
            type="submit"
            disabled={!latestReading || busyAction !== null}
            className="h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            Registrar Entrada ({nextFolioLabel})
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
          <button
            type="button"
            disabled={!latestReading && localTareOffset === 0}
            onClick={() => onLocalTare(localTareOffset !== 0)}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {localTareOffset !== 0 ? (
              <>
                <RotateCcw className="w-3.5 h-3.5" />
                Quitar Tara Local
              </>
            ) : (
              <>
                <Scale className="w-3.5 h-3.5" />
                Tara Local
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!isConnected || busyAction !== null}
            onClick={() => handleCommand('T', 'tare')}
            title="Enviar comando RS232 'T' (Tara) a la báscula"
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5 text-slate-500" />
            RS232 Tara (T)
          </button>

          <button
            type="button"
            disabled={!isConnected || busyAction !== null}
            onClick={() => handleCommand('Z', 'zero')}
            title="Enviar comando RS232 'Z' (Cero) a la báscula"
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5 text-slate-500" />
            RS232 Cero (Z)
          </button>

          <button
            type="button"
            disabled={!isConnected || busyAction !== null}
            onClick={() => handleCommand(config.pollCommand || 'P', 'poll')}
            title="Solicitar lectura puntual a la báscula"
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-cyan-700 border border-cyan-200 bg-cyan-50 hover:bg-cyan-100 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Leer ({config.pollCommand || 'P'})
          </button>
        </div>
      </div>
    </section>
  );
};
