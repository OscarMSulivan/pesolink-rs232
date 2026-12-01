import React, { useMemo, useState } from 'react';
import { Pause, Play, Send, Trash2 } from 'lucide-react';
import type { ConnectionStatus, SerialLogEntry } from '../shared/scaleProtocol';

interface SerialConsoleProps {
  logs: SerialLogEntry[];
  status: ConnectionStatus;
  rxBytes: number;
  txBytes: number;
  framesOk: number;
  framesInvalid: number;
  onSendRawCommand: (command: string, format: 'ascii' | 'hex', appendCrlf: boolean) => Promise<void>;
  onClearLogs: () => Promise<void>;
}

export const SerialConsole: React.FC<SerialConsoleProps> = ({
  logs,
  status,
  rxBytes,
  txBytes,
  framesOk,
  framesInvalid,
  onSendRawCommand,
  onClearLogs,
}) => {
  const [command, setCommand] = useState('');
  const [format, setFormat] = useState<'ascii' | 'hex'>('ascii');
  const [appendCrlf, setAppendCrlf] = useState(true);
  const [paused, setPaused] = useState(false);
  const [filterDir, setFilterDir] = useState<'all' | 'rx' | 'tx' | 'sys'>('all');
  const [showHex, setShowHex] = useState(true);

  const visibleLogs = useMemo(() => {
    const base = paused ? logs.slice(0, 80) : logs;
    if (filterDir === 'all') return base;
    return base.filter((l) => l.direction === filterDir);
  }, [logs, paused, filterDir]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim()) return;
    await onSendRawCommand(command, format, appendCrlf);
    setCommand('');
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Monitor de Tramas RS232 (ASCII / HEX)</h2>
          <p className="text-xs font-mono text-slate-500 mt-0.5 tabular-nums">
            RX: {rxBytes} B · TX: {txBytes} B · Válidas: {framesOk} · Sin coincidencia: {framesInvalid}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'rx', 'tx', 'sys'] as const).map((dir) => (
              <button
                key={dir}
                type="button"
                onClick={() => setFilterDir(dir)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors uppercase cursor-pointer ${
                  filterDir === dir ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {dir === 'all' ? 'Todo' : dir}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowHex((v) => !v)}
            className={`h-8 px-2.5 text-xs font-mono font-medium rounded-lg border transition-colors cursor-pointer ${
              showHex ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'
            }`}
          >
            HEX
          </button>

          <button
            type="button"
            onClick={() => setPaused((v) => !v)}
            className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors cursor-pointer"
          >
            {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            {paused ? 'Reanudar' : 'Pausar'}
          </button>

          <button
            type="button"
            onClick={onClearLogs}
            className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg transition-colors cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            Limpiar
          </button>
        </div>
      </div>

      {/* Console Log Stream */}
      <div className="bg-[#0B0E17] text-slate-200 font-mono text-xs h-[360px] overflow-y-auto divide-y divide-slate-800/60">
        {visibleLogs.length === 0 ? (
          <div className="h-full flex items-center justify-center text-slate-500">
            No hay tramas seriales registradas todavía.
          </div>
        ) : (
          visibleLogs.map((entry) => (
            <div key={entry.id} className="px-4 py-2 flex flex-col sm:flex-row sm:items-baseline gap-2 sm:gap-4 hover:bg-slate-900/60">
              <span className="text-slate-500 tabular-nums shrink-0">
                {new Date(entry.timestamp).toLocaleTimeString('es-ES', { hour12: false })}
              </span>
              <span
                className={`font-semibold uppercase w-8 shrink-0 ${
                  entry.direction === 'rx'
                    ? 'text-cyan-400'
                    : entry.direction === 'tx'
                      ? 'text-amber-400'
                      : 'text-slate-400'
                }`}
              >
                {entry.direction}
              </span>
              <span className="text-slate-100 break-all flex-1">{entry.ascii}</span>
              {showHex && entry.hex && (
                <span className="text-slate-500 text-[11px] break-all sm:max-w-[300px]">{entry.hex}</span>
              )}
              {entry.note && <span className="text-emerald-400/90 text-[11px] shrink-0">{entry.note}</span>}
            </div>
          ))
        )}
      </div>

      {/* Raw Command Transmitter */}
      <form onSubmit={handleSend} className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-2">
        <select
          value={format}
          onChange={(e) => setFormat(e.target.value as 'ascii' | 'hex')}
          className="h-9 px-2.5 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-800"
        >
          <option value="ascii">ASCII</option>
          <option value="hex">HEX</option>
        </select>

        <input
          type="text"
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          placeholder={format === 'ascii' ? 'Enviar comando RS232 (ej. P, SI, T, Z)...' : 'Bytes HEX (ej. 02 50 03)'}
          className="flex-1 min-w-[200px] h-9 px-3 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900"
        />

        {format === 'ascii' && (
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 px-2 cursor-pointer">
            <input
              type="checkbox"
              checked={appendCrlf}
              onChange={(e) => setAppendCrlf(e.target.checked)}
              className="accent-cyan-700"
            />
            + CR+LF
          </label>
        )}

        <button
          type="submit"
          disabled={status !== 'connected' || !command.trim()}
          className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
        >
          <Send className="w-3.5 h-3.5" />
          Enviar
        </button>
      </form>
    </section>
  );
};
