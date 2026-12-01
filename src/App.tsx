/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ConnectionSidebar } from './components/ConnectionSidebar';
import { ParcialesAuditPanel } from './components/ParcialesAuditPanel';
import { SerialConsole } from './components/SerialConsole';
import { TicketsPanel } from './components/TicketsPanel';
import { WaveshareGuide } from './components/WaveshareGuide';
import { WeightReadoutDisplay } from './components/WeightReadoutDisplay';
import { WeightTelemetryChart } from './components/WeightTelemetryChart';
import { DEFAULT_SCALE_CONFIG } from './shared/scaleProtocol';
import type {
  CaptureRecord,
  ParcialRecord,
  ScaleConfig,
  ScaleReading,
  SerialLogEntry,
  ServerStateSnapshot,
  StabilityTrackerState,
  StorageInfo,
  WeighTicket,
} from './shared/scaleProtocol';

type ActiveTab = 'live' | 'parciales' | 'tickets' | 'console' | 'guide';

const INITIAL_STATE: ServerStateSnapshot = {
  status: 'disconnected',
  statusMessage: 'Desconectado. Configura la IP y puerto de tu Waveshare para iniciar.',
  errorMessage: null,
  config: DEFAULT_SCALE_CONFIG,
  localTareOffset: 0,
  latestReading: null,
  stabilityTracker: {
    stableSince: null,
    stableForMs: 0,
    dwellTargetMs: DEFAULT_SCALE_CONFIG.stableDwellMs,
    isConfirmedStable: false,
    waitingForZero: false,
  },
  history: [],
  tickets: [],
  parciales: [],
  captures: [],
  logs: [],
  stats: {
    rxBytes: 0,
    txBytes: 0,
    framesOk: 0,
    framesInvalid: 0,
    framesPerSec: 0,
    connectedSince: null,
    bridgeClientIp: null,
  },
  storageInfo: {
    dbEngine: 'local-json',
    dbLabel: 'Local JSON',
    dbFile: 'data/pesolink-db.json',
    csvDir: 'data/csv',
    todayCsvFile: 'data/csv/tickets.csv',
    availableCsvDates: [],
    nextFolio: 1,
    totalTickets: 0,
    openTicketsCount: 0,
    discrepancyToleranceKg: 20,
  },
  relaySession: {
    sessionId: '',
    bridgeToken: '',
    bridgeConnected: false,
  },
};

export default function App() {
  const [state, setState] = useState<ServerStateSnapshot>(INITIAL_STATE);
  const [activeTab, setActiveTab] = useState<ActiveTab>('live');
  const [toast, setToast] = useState<{ type: 'error' | 'ok'; text: string } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);

  const showToast = useCallback((type: 'error' | 'ok', text: string) => {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (res.ok) {
        const snapshot = (await res.json()) as ServerStateSnapshot;
        setState(snapshot);
      }
    } catch {
      // Initial poll failure handled by WebSocket reconnect
    }
  }, []);

  useEffect(() => {
    fetchSnapshot();

    let disposed = false;
    let attempt = 0;

    const connectWs = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws?role=viewer`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as { event: string; payload: any };
          switch (msg.event) {
            case 'state:init':
              setState(msg.payload as ServerStateSnapshot);
              break;
            case 'connection:status':
              setState((prev) => ({
                ...prev,
                status: msg.payload.status,
                statusMessage: msg.payload.statusMessage,
                errorMessage: msg.payload.errorMessage,
                stats: msg.payload.stats ?? prev.stats,
                relaySession: {
                  ...prev.relaySession,
                  bridgeConnected: Boolean(msg.payload.bridgeConnected),
                },
              }));
              break;
            case 'connection:config':
              setState((prev) => ({ ...prev, config: msg.payload as ScaleConfig }));
              break;
            case 'connection:stats':
              setState((prev) => ({ ...prev, stats: msg.payload }));
              break;
            case 'scale:reading': {
              const { reading, stats, stabilityTracker } = msg.payload as {
                reading: ScaleReading;
                stats: ServerStateSnapshot['stats'];
                stabilityTracker?: StabilityTrackerState;
              };
              setState((prev) => ({
                ...prev,
                latestReading: reading,
                stabilityTracker: stabilityTracker ?? prev.stabilityTracker,
                history: [...prev.history, reading].slice(-120),
                stats,
              }));
              break;
            }
            case 'scale:tare':
              setState((prev) => ({
                ...prev,
                localTareOffset: Number(msg.payload.localTareOffset) || 0,
              }));
              break;
            case 'ticket:created': {
              const ticket = msg.payload as WeighTicket;
              setState((prev) => {
                if (prev.tickets.some((t) => t.id === ticket.id)) return prev;
                return {
                  ...prev,
                  tickets: [ticket, ...prev.tickets],
                };
              });
              break;
            }
            case 'ticket:updated': {
              const updated = msg.payload as WeighTicket;
              setState((prev) => ({
                ...prev,
                tickets: prev.tickets.map((t) => (t.id === updated.id ? updated : t)),
              }));
              break;
            }
            case 'tickets:sync':
              setState((prev) => ({ ...prev, tickets: msg.payload as WeighTicket[] }));
              break;
            case 'parcial:created': {
              const rec = msg.payload as ParcialRecord;
              setState((prev) => {
                if (prev.parciales.some((p) => p.id === rec.id)) return prev;
                return { ...prev, parciales: [rec, ...prev.parciales] };
              });
              break;
            }
            case 'parcial:updated': {
              const rec = msg.payload as ParcialRecord;
              setState((prev) => ({
                ...prev,
                parciales: prev.parciales.map((p) => (p.id === rec.id ? rec : p)),
              }));
              break;
            }
            case 'parciales:sync':
              setState((prev) => ({ ...prev, parciales: msg.payload as ParcialRecord[] }));
              break;
            case 'storage:info':
              setState((prev) => ({ ...prev, storageInfo: msg.payload as StorageInfo }));
              break;
            case 'scale:capture': {
              const record = msg.payload as CaptureRecord;
              setState((prev) => {
                if (prev.captures.some((c) => c.id === record.id)) return prev;
                return {
                  ...prev,
                  captures: [record, ...prev.captures].slice(0, 500),
                };
              });
              break;
            }
            case 'scale:captures_sync':
              setState((prev) => ({ ...prev, captures: msg.payload as CaptureRecord[] }));
              break;
            case 'serial:log': {
              const entry = msg.payload as SerialLogEntry;
              setState((prev) => {
                if (prev.logs.some((l) => l.id === entry.id)) return prev;
                return {
                  ...prev,
                  logs: [entry, ...prev.logs].slice(0, 120),
                };
              });
              break;
            }
            case 'serial:logs_cleared':
              setState((prev) => ({ ...prev, logs: [] }));
              break;
            default:
              break;
          }
        } catch {
          // Ignore invalid JSON message
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        const delay = Math.min(5000, 600 * Math.pow(1.5, attempt));
        attempt += 1;
        reconnectTimerRef.current = window.setTimeout(connectWs, delay);
      };
    };

    connectWs();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [fetchSnapshot]);

  const apiRequest = useCallback(
    async (method: 'POST' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<any> => {
      const res = await fetch(url, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error || 'No se pudo completar la operación.';
        showToast('error', msg);
        throw new Error(msg);
      }
      return data;
    },
    [showToast]
  );

  const handleConnect = async (cfg: ScaleConfig) => {
    const data = await apiRequest('POST', '/api/connect', cfg);
    if (data.state) setState(data.state);
  };

  const handleDisconnect = async () => {
    const data = await apiRequest('POST', '/api/disconnect');
    if (data.state) setState(data.state);
  };

  const handleUpdateConfig = async (cfg: ScaleConfig) => {
    await apiRequest('POST', '/api/config', cfg);
  };

  const handleSendCommand = async (command: string, format: 'ascii' | 'hex' = 'ascii', appendCrlf = true) => {
    await apiRequest('POST', '/api/command', { command, format, appendCrlf });
    showToast('ok', `Comando enviado: ${command}`);
  };

  const handleLocalTare = async (reset: boolean) => {
    await apiRequest('POST', '/api/tare-local', { reset });
    showToast('ok', reset ? 'Tara local restablecida.' : 'Tara local aplicada.');
  };

  const handleCreateEntry = async (reference: string, note: string) => {
    const data = await apiRequest('POST', '/api/tickets/entry', { reference, note });
    const t = data.ticket as WeighTicket;
    showToast('ok', `Entrada registrada: ${t.folioLabel} (${t.entryWeight.toFixed(state.config.decimals)} ${t.unit})`);
  };

  const handleCompleteExit = async (ticketId: string) => {
    const data = await apiRequest('POST', `/api/tickets/${encodeURIComponent(ticketId)}/exit`);
    const t = data.ticket as WeighTicket;
    showToast(
      'ok',
      `Ticket ${t.folioLabel} completado · Neto: ${(t.netWeight ?? 0).toFixed(state.config.decimals)} ${t.unit} (guardado en CSV)`
    );
  };

  const handleUpdateTicket = async (ticketId: string, reference: string, note: string) => {
    await apiRequest('PATCH', `/api/tickets/${encodeURIComponent(ticketId)}`, { reference, note });
    showToast('ok', 'Datos del ticket actualizados.');
  };

  const handleDeleteTicket = async (ticketId: string) => {
    await apiRequest('DELETE', `/api/tickets/${encodeURIComponent(ticketId)}`);
    showToast('ok', 'Ticket eliminado.');
  };

  const handleTriggerParcialEntry = async (parcialFolio: string, pesoInicial: number) => {
    const data = await apiRequest('POST', '/api/parciales/entrada', {
      parcial_folio: parcialFolio,
      peso_inicial: pesoInicial,
    });
    const rec = data.parcial as ParcialRecord;
    showToast(
      'ok',
      `Parcial ${rec.parcialFolio} (${rec.idLabel}) registrado · Báscula: ${rec.pesoInicialBascula ?? 'OFFLINE'}`
    );
  };

  const handleTriggerParcialExit = async (parcialFolio: string, pesoFinal: number) => {
    const data = await apiRequest('POST', `/api/parciales/${encodeURIComponent(parcialFolio)}/salida`, {
      peso_final: pesoFinal,
    });
    const rec = data.parcial as ParcialRecord;
    showToast(
      'ok',
      `Parcial ${rec.parcialFolio} cerrado · Dif. neta: ${rec.diferenciaNeta ?? 'N/A'} ${rec.unidad} (${rec.alerta})`
    );
  };

  const handleDeleteParcial = async (id: number) => {
    await apiRequest('DELETE', `/api/parciales/${id}`);
    showToast('ok', 'Parcial eliminado.');
  };

  const handleClearLogs = async () => {
    await fetch('/api/logs', { method: 'DELETE' });
    setState((prev) => ({ ...prev, logs: [] }));
  };

  const handleTestFrame = async (frame: string) => {
    await apiRequest('POST', '/api/test-frame', { frame });
    showToast('ok', 'Trama RS232 procesada.');
  };

  const isActive =
    state.status === 'connected' ||
    state.status === 'connecting' ||
    state.status === 'listening' ||
    state.status === 'waiting-bridge';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Navigation Bar (Strict 3-Zone Contract) */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('live');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            PesoLink RS232
          </a>

          {/* Zone 2: Clean single-line text nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            {(
              [
                { id: 'live', label: 'Monitor en Vivo' },
                { id: 'parciales', label: `Parciales MP (${state.parciales.length})` },
                { id: 'tickets', label: `Tickets (${state.tickets.length})` },
                { id: 'console', label: 'Consola Serial' },
                { id: 'guide', label: 'Guía Waveshare' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tab.id
                    ? 'border-cyan-700 text-slate-900'
                    : 'border-transparent hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => (isActive ? handleDisconnect() : handleConnect(state.config))}
              className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-200'
                  : 'bg-cyan-700 text-white hover:bg-cyan-800'
              }`}
            >
              {isActive ? 'Desconectar' : 'Conectar Servidor'}
            </button>
          </div>
        </div>

        {/* Mobile Tab Strip */}
        <div className="md:hidden border-t border-slate-100 px-4 flex items-center gap-4 overflow-x-auto text-xs font-medium text-slate-600">
          {(
            [
              { id: 'live', label: 'Monitor' },
              { id: 'parciales', label: `Parciales (${state.parciales.length})` },
              { id: 'tickets', label: `Tickets (${state.tickets.length})` },
              { id: 'console', label: 'Consola' },
              { id: 'guide', label: 'Guía' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`py-2.5 border-b-2 whitespace-nowrap shrink-0 ${
                activeTab === tab.id ? 'border-cyan-700 text-slate-900' : 'border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      {/* Inline Toast Feedback */}
      {toast && (
        <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 pt-4">
          <div
            className={`px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between ${
              toast.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-current opacity-60 hover:opacity-100 ml-4 cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 flex flex-col lg:flex-row items-start gap-6">
        <ConnectionSidebar
          config={state.config}
          status={state.status}
          relaySession={state.relaySession}
          onConnect={handleConnect}
          onDisconnect={handleDisconnect}
          onUpdateConfig={handleUpdateConfig}
          onTestFrame={handleTestFrame}
        />

        <div className="flex-1 min-w-0 w-full space-y-6">
          {activeTab === 'live' && (
            <>
              <WeightReadoutDisplay
                status={state.status}
                statusMessage={state.statusMessage}
                errorMessage={state.errorMessage}
                latestReading={state.latestReading}
                stabilityTracker={state.stabilityTracker}
                nextFolio={state.storageInfo.nextFolio}
                localTareOffset={state.localTareOffset}
                config={state.config}
                framesPerSec={state.stats.framesPerSec}
                onCreateEntry={handleCreateEntry}
                onLocalTare={handleLocalTare}
                onSendCommand={(cmd) => handleSendCommand(cmd, 'ascii', true)}
              />

              <TicketsPanel
                tickets={state.tickets}
                latestReading={state.latestReading}
                storageInfo={state.storageInfo}
                decimals={state.config.decimals}
                compactCompletedLimit={8}
                onCompleteExit={handleCompleteExit}
                onUpdateTicket={handleUpdateTicket}
                onDeleteTicket={handleDeleteTicket}
              />

              <WeightTelemetryChart
                history={state.history}
                decimals={state.config.decimals}
                defaultUnit={state.config.defaultUnit}
              />
            </>
          )}

          {activeTab === 'parciales' && (
            <ParcialesAuditPanel
              parciales={state.parciales}
              latestReading={state.latestReading}
              storageInfo={state.storageInfo}
              decimals={state.config.decimals}
              onTriggerEntry={handleTriggerParcialEntry}
              onTriggerExit={handleTriggerParcialExit}
              onDeleteParcial={handleDeleteParcial}
            />
          )}

          {activeTab === 'tickets' && (
            <TicketsPanel
              tickets={state.tickets}
              latestReading={state.latestReading}
              storageInfo={state.storageInfo}
              decimals={state.config.decimals}
              onCompleteExit={handleCompleteExit}
              onUpdateTicket={handleUpdateTicket}
              onDeleteTicket={handleDeleteTicket}
            />
          )}

          {activeTab === 'console' && (
            <SerialConsole
              logs={state.logs}
              status={state.status}
              rxBytes={state.stats.rxBytes}
              txBytes={state.stats.txBytes}
              framesOk={state.stats.framesOk}
              framesInvalid={state.stats.framesInvalid}
              onSendRawCommand={handleSendCommand}
              onClearLogs={handleClearLogs}
            />
          )}

          {activeTab === 'guide' && <WaveshareGuide />}
        </div>
      </main>
    </div>
  );
}
