import React, { useEffect, useState } from 'react';
import { Download, Play, Plug, PlugZap, Radar, Search, Terminal, Wrench } from 'lucide-react';
import type {
  ConnectionMode,
  ConnectionStatus,
  FrameDelimiter,
  ProtocolPreset,
  RelaySessionInfo,
  ScaleConfig,
  ScaleUnit,
} from '../shared/scaleProtocol';

interface ConnectionSidebarProps {
  config: ScaleConfig;
  status: ConnectionStatus;
  relaySession: RelaySessionInfo;
  onConnect: (cfg: ScaleConfig) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onUpdateConfig: (cfg: ScaleConfig) => Promise<void>;
  onTestFrame: (frame: string) => Promise<void>;
}

const SAMPLE_FRAMES = [
  { label: 'Rice Lake IQ 710', value: '     100KG ' },
  { label: 'CAS / Yaohua', value: 'ST,GS,+  14.850 kg' },
  { label: 'Mettler Toledo', value: 'S S     25.400 kg' },
];

export const ConnectionSidebar: React.FC<ConnectionSidebarProps> = ({
  config,
  status,
  relaySession,
  onConnect,
  onDisconnect,
  onUpdateConfig,
  onTestFrame,
}) => {
  const [draft, setDraft] = useState<ScaleConfig>(config);
  const [sampleFrame, setSampleFrame] = useState('ST,GS,+  14.850 kg');
  const [submitting, setSubmitting] = useState(false);
  const [localNets, setLocalNets] = useState<{ name: string; address: string; subnetPrefix: string }[]>([]);
  const [subnetPrefix, setSubnetPrefix] = useState('10.10.20');
  const [probing, setProbing] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [probeMessage, setProbeMessage] = useState<string | null>(null);
  const [foundDevices, setFoundDevices] = useState<{ host: string; port: number }[]>([]);

  // Sync draft when server config updates externally
  useEffect(() => {
    setDraft(config);
  }, [config]);

  useEffect(() => {
    fetch('/api/network-info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.addresses?.length) {
          setLocalNets(data.addresses);
          setSubnetPrefix(data.addresses[0].subnetPrefix);
        }
      })
      .catch(() => {});
  }, []);

  const handleProbeHost = async () => {
    setProbing(true);
    setProbeMessage(null);
    try {
      const res = await fetch('/api/probe-host', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: draft.host, port: draft.port }),
      });
      const data = await res.json();
      if (!res.ok) {
        setProbeMessage(data.error || 'No se pudo verificar el host.');
        return;
      }
      if (data.openPorts?.length > 0) {
        const list = data.openPorts.map((p: { port: number }) => p.port).join(', ');
        setProbeMessage(`Respuesta en ${draft.host} -> Puertos abiertos: ${list}`);
      } else {
        setProbeMessage(
          `Sin respuesta en ${draft.host} (puertos probados: ${data.allTested?.join(', ')}). Verifica la IP del Waveshare.`
        );
      }
    } catch {
      setProbeMessage('Error al probar conexión con el host.');
    } finally {
      setProbing(false);
    }
  };

  const handleScanSubnet = async () => {
    setScanning(true);
    setProbeMessage(`Escaneando ${subnetPrefix}.1-254 en busca del Waveshare...`);
    setFoundDevices([]);
    try {
      const res = await fetch('/api/scan-subnet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subnetPrefix, port: draft.port }),
      });
      const data = await res.json();
      if (!res.ok) {
        setProbeMessage(data.error || 'No se pudo escanear la subred.');
        return;
      }
      setFoundDevices(data.found || []);
      if ((data.found || []).length === 0) {
        setProbeMessage(
          `No se detectaron puertos seriales abiertos (${data.portsScanned?.join(', ')}) en ${subnetPrefix}.x.`
        );
      } else {
        setProbeMessage(`Se encontraron ${data.found.length} puerto(s) activo(s) en ${subnetPrefix}.x:`);
      }
    } catch {
      setProbeMessage('Error durante el escaneo de red.');
    } finally {
      setScanning(false);
    }
  };

  const isActive = status === 'connected' || status === 'connecting' || status === 'listening' || status === 'waiting-bridge';

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onConnect(draft);
    } finally {
      setSubmitting(false);
    }
  };

  const handleApplyLiveParser = async (next: ScaleConfig) => {
    setDraft(next);
    await onUpdateConfig(next);
  };

  const handleDownloadBridgeScript = () => {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const wsUrl = `${proto}://${window.location.host}/ws?role=bridge&session=${encodeURIComponent(
      relaySession.sessionId
    )}&token=${encodeURIComponent(relaySession.bridgeToken)}`;

    const scriptContent = `#!/usr/bin/env node
/**
 * PesoLink RS232 — Agente Puente LAN para Waveshare Industrial Serial Server
 * Requisitos: Node.js >= 20 (o Node 18 con --experimental-websocket). Sin dependencias externas.
 * Uso: node bridge-waveshare.mjs
 */
import net from 'node:net';

if (typeof WebSocket === 'undefined') {
  console.error('[Error] Tu version de Node.js (' + process.version + ') no incluye WebSocket nativo.');
  console.error('Actualiza a Node.js 20+ o ejecuta: node --experimental-websocket bridge-waveshare.mjs');
  process.exit(1);
}

const WAVESHARE_IP = process.env.WAVESHARE_IP || ${JSON.stringify(draft.host.trim())};
const WAVESHARE_PORT = Number(process.env.WAVESHARE_PORT || ${Number(draft.port) || 4196});
const CLOUD_WS_URL = process.env.CLOUD_WS_URL || ${JSON.stringify(wsUrl)};

let tcpSocket = null;
let ws = null;
let reconnectTimer = null;

function connectTcp() {
  if (tcpSocket) tcpSocket.destroy();
  console.log(\`[TCP] Conectando a Waveshare en \${WAVESHARE_IP}:\${WAVESHARE_PORT}...\`);
  tcpSocket = net.createConnection({ host: WAVESHARE_IP, port: WAVESHARE_PORT });

  tcpSocket.on('connect', () => {
    console.log('[TCP] Conectado al Waveshare RS232-to-RJ45.');
    tcpSocket.setKeepAlive(true, 5000);
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ event: 'bridge:tcp_status', connected: true, target: \`\${WAVESHARE_IP}:\${WAVESHARE_PORT}\` }));
    }
  });

  tcpSocket.on('data', (chunk) => {
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ event: 'bridge:rx', payloadBase64: chunk.toString('base64') }));
    }
  });

  tcpSocket.on('error', (err) => {
    console.error('[TCP] Error:', err.message);
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ event: 'bridge:tcp_error', message: err.message }));
    }
  });

  tcpSocket.on('close', () => {
    console.log('[TCP] Conexion cerrada. Reintentando en 3s...');
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ event: 'bridge:tcp_status', connected: false, target: \`\${WAVESHARE_IP}:\${WAVESHARE_PORT}\` }));
    }
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectTcp, 3000);
  });
}

function connectWs() {
  console.log('[WS] Conectando al visor PesoLink...');
  ws = new WebSocket(CLOUD_WS_URL);

  ws.addEventListener('open', () => {
    console.log('[WS] Puente autenticado correctamente.');
    connectTcp();
  });

  ws.addEventListener('message', (event) => {
    try {
      const msg = JSON.parse(String(event.data));
      if (msg.event === 'bridge:tx' && msg.payloadBase64 && tcpSocket && !tcpSocket.destroyed) {
        tcpSocket.write(Buffer.from(msg.payloadBase64, 'base64'));
      }
    } catch {}
  });

  ws.addEventListener('close', (ev) => {
    console.log(\`[WS] Enlace cerrado (codigo \${ev.code}). Reintentando en 3s...\`);
    setTimeout(connectWs, 3000);
  });

  ws.addEventListener('error', (err) => {
    console.error('[WS] Error de conexion:', err.message || err);
  });
}

connectWs();
`;

    const blob = new Blob([scriptContent], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bridge-waveshare.mjs';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <aside className="w-full lg:w-[340px] shrink-0 space-y-4">
      {/* Network & Waveshare Mode Panel */}
      <form onSubmit={handleConnectSubmit} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Enlace Waveshare RJ45</h2>
          <span className="text-xs font-mono text-slate-500">RS232 · Ethernet</span>
        </div>

        {/* Mode Selector */}
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1.5">Modo de Conexión</label>
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'tcp-client', label: 'TCP Client' },
                { id: 'relay-bridge', label: 'Puente LAN' },
                { id: 'tcp-server', label: 'TCP Server' },
                { id: 'udp', label: 'UDP' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setDraft({ ...draft, mode: m.id as ConnectionMode })}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  draft.mode === m.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
            {draft.mode === 'tcp-client' &&
              'Estándar: El Waveshare está en "TCP Server" en tu LAN y esta app se conecta a su IP.'}
            {draft.mode === 'relay-bridge' &&
              'Ideal si abres esta web desde la nube y tu Waveshare está en una IP interna (192.168.x.x).'}
            {draft.mode === 'tcp-server' &&
              'El Waveshare está en "TCP Client" y apunta hacia la IP de este servidor.'}
            {draft.mode === 'udp' && 'Comunicación UDP bidireccional por datagramas.'}
          </p>
        </div>

        {/* IP & Port Inputs */}
        <div className="grid grid-cols-3 gap-2.5">
          {draft.mode !== 'tcp-server' && (
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">IP del Waveshare</label>
              <input
                type="text"
                value={draft.host}
                onChange={(e) => setDraft({ ...draft, host: e.target.value })}
                placeholder="192.168.1.200"
                className="w-full h-9 px-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
                required
              />
            </div>
          )}
          <div className={draft.mode === 'tcp-server' ? 'col-span-3' : 'col-span-1'}>
            <label className="block text-xs font-medium text-slate-600 mb-1">Puerto</label>
            <input
              type="number"
              min={1}
              max={65535}
              value={draft.port}
              onChange={(e) => setDraft({ ...draft, port: Number(e.target.value) })}
              className="w-full h-9 px-3 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
              required
            />
          </div>
        </div>

        {/* Local Network Discovery & Host Diagnostic */}
        {draft.mode !== 'tcp-server' && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-600">
              <span className="font-medium text-slate-700">Diagnóstico de Red Local</span>
              {localNets[0] && (
                <span className="font-mono text-slate-500">Tu PC: {localNets[0].address}</span>
              )}
            </div>

            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={probing || scanning}
                onClick={handleProbeHost}
                className="flex-1 h-8 px-2.5 inline-flex items-center justify-center gap-1.5 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                <Search className="w-3 h-3 text-cyan-700" />
                {probing ? 'Probando...' : 'Probar IP'}
              </button>

              <input
                type="text"
                value={subnetPrefix}
                onChange={(e) => setSubnetPrefix(e.target.value)}
                placeholder="10.10.20"
                title="Prefijo de subred (ej. 10.10.20 o 192.168.1)"
                className="w-20 h-8 px-2 text-[11px] font-mono bg-white border border-slate-200 rounded-md text-slate-800"
              />

              <button
                type="button"
                disabled={scanning || probing}
                onClick={handleScanSubnet}
                className="h-8 px-2.5 inline-flex items-center justify-center gap-1 text-[11px] font-medium text-cyan-800 bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 rounded-md transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Radar className="w-3 h-3" />
                {scanning ? 'Buscando...' : 'Buscar LAN'}
              </button>
            </div>

            {probeMessage && (
              <p className="text-[11px] text-slate-600 font-mono leading-snug">{probeMessage}</p>
            )}

            {foundDevices.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-1">
                {foundDevices.map((dev) => (
                  <button
                    key={`${dev.host}:${dev.port}`}
                    type="button"
                    onClick={() => setDraft({ ...draft, host: dev.host, port: dev.port })}
                    className="px-2 py-1 text-[11px] font-mono bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 rounded transition-colors cursor-pointer"
                  >
                    Usar {dev.host}:{dev.port}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Relay Bridge Helper Box */}
        {draft.mode === 'relay-bridge' && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-cyan-700" />
                Agente Puente LAN
              </span>
              <span className="font-mono text-[11px] text-slate-500">
                {relaySession.bridgeConnected ? '● Conectado' : '○ Esperando'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              1. Descarga el script preconfigurado y ejecútalo en cualquier PC dentro de la red del Waveshare (requiere Node.js 20+):
            </p>
            <div className="bg-slate-900 text-slate-100 rounded-md px-2.5 py-2 font-mono text-[11px] overflow-x-auto">
              node bridge-waveshare.mjs
            </div>
            <button
              type="button"
              disabled={!relaySession.sessionId || !relaySession.bridgeToken}
              onClick={handleDownloadBridgeScript}
              className="w-full h-9 inline-flex items-center justify-center gap-2 text-xs font-medium text-cyan-800 bg-cyan-50 hover:bg-cyan-100 disabled:opacity-40 border border-cyan-200 rounded-lg transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Descargar bridge-waveshare.mjs
            </button>
          </div>
        )}

        {/* Connect / Disconnect CTA */}
        <div className="pt-1 flex gap-2">
          <button
            type="submit"
            disabled={submitting}
            className="flex-1 h-10 inline-flex items-center justify-center gap-2 text-xs font-semibold text-white bg-cyan-700 hover:bg-cyan-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <PlugZap className="w-4 h-4" />
            {isActive ? 'Reconectar' : draft.mode === 'relay-bridge' ? 'Activar Puente' : 'Conectar Waveshare'}
          </button>
          {isActive && (
            <button
              type="button"
              onClick={onDisconnect}
              className="h-10 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plug className="w-3.5 h-3.5" />
              Cerrar
            </button>
          )}
        </div>
      </form>

      {/* Protocol & Framing Settings */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3.5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Decodificador RS232</h2>
          <span className="text-xs font-mono text-slate-400">
            {draft.baudRate} {draft.dataBits}
            {draft.parity[0].toUpperCase()}
            {draft.stopBits}
          </span>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Protocolo de Báscula</label>
          <select
            value={draft.protocol}
            onChange={(e) => handleApplyLiveParser({ ...draft, protocol: e.target.value as ProtocolPreset })}
            className="w-full h-9 px-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
          >
            <option value="auto">Auto-Detector Universal</option>
            <option value="cas">CAS / Yaohua / Torrey (ST,GS,+...)</option>
            <option value="toledo">Mettler Toledo (MT-SICS)</option>
            <option value="ohaus">Ohaus / Sartorius</option>
            <option value="ricelake">Rice Lake / Avery Weigh-Tronix</option>
            <option value="dini">Dini Argeo</option>
            <option value="custom">Regex Personalizada</option>
          </select>
        </div>

        {draft.protocol === 'custom' && (
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Expresión Regular (grupo <code className="font-mono">weight</code>)
            </label>
            <input
              type="text"
              value={draft.customRegex}
              onChange={(e) => setDraft({ ...draft, customRegex: e.target.value })}
              onBlur={() => handleApplyLiveParser(draft)}
              className="w-full h-9 px-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
            />
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Fin Trama</label>
            <select
              value={draft.delimiter}
              onChange={(e) => handleApplyLiveParser({ ...draft, delimiter: e.target.value as FrameDelimiter })}
              className="w-full h-9 px-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
            >
              <option value="crlf">CR+LF</option>
              <option value="lf">LF (\n)</option>
              <option value="cr">CR (\r)</option>
              <option value="etx">ETX (03)</option>
              <option value="none">Inmediato</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Unidad</label>
            <select
              value={draft.defaultUnit}
              onChange={(e) => handleApplyLiveParser({ ...draft, defaultUnit: e.target.value as ScaleUnit })}
              className="w-full h-9 px-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
            >
              <option value="kg">kg</option>
              <option value="g">g</option>
              <option value="lb">lb</option>
              <option value="oz">oz</option>
              <option value="t">t</option>
              <option value="pcs">pcs</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Decimales</label>
            <select
              value={draft.decimals}
              onChange={(e) => handleApplyLiveParser({ ...draft, decimals: Number(e.target.value) })}
              className="w-full h-9 px-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900"
            >
              <option value={0}>0</option>
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
            </select>
          </div>
        </div>

        {/* Auto-Polling for Ask/Command Scales */}
        <div className="pt-2 border-t border-slate-100 space-y-2.5">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-xs font-medium text-slate-700">Sondeo Automático (Modo Pregunta)</span>
            <input
              type="checkbox"
              checked={draft.pollEnabled}
              onChange={(e) => handleApplyLiveParser({ ...draft, pollEnabled: e.target.checked })}
              className="w-4 h-4 accent-cyan-700 rounded cursor-pointer"
            />
          </label>
          {draft.pollEnabled && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Comando (ej. P, SI, W)</label>
                <input
                  type="text"
                  value={draft.pollCommand}
                  onChange={(e) => setDraft({ ...draft, pollCommand: e.target.value })}
                  onBlur={() => handleApplyLiveParser(draft)}
                  className="w-full h-8 px-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Intervalo (ms)</label>
                <input
                  type="number"
                  min={100}
                  max={60000}
                  step={100}
                  value={draft.pollIntervalMs}
                  onChange={(e) => setDraft({ ...draft, pollIntervalMs: Number(e.target.value) })}
                  onBlur={() => handleApplyLiveParser(draft)}
                  className="w-full h-8 px-2.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md"
                />
              </div>
            </div>
          )}

          <label className="flex items-center justify-between gap-2 cursor-pointer pt-1">
            <span className="text-xs font-medium text-slate-700">Auto-Entrada al Estabilizar</span>
            <input
              type="checkbox"
              checked={draft.autoEntryOnStable}
              onChange={(e) => handleApplyLiveParser({ ...draft, autoEntryOnStable: e.target.checked })}
              className="w-4 h-4 accent-cyan-700 rounded cursor-pointer"
            />
          </label>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Crea un ticket de Entrada automáticamente cuando el peso supera el mínimo y permanece estable el tiempo configurado; no repite hasta volver a cero.
          </p>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Estable (s)</label>
              <input
                type="number"
                min={0.5}
                max={15}
                step={0.5}
                value={Number((draft.stableDwellMs / 1000).toFixed(1))}
                onChange={(e) =>
                  setDraft({ ...draft, stableDwellMs: Math.round(Math.max(0.5, Number(e.target.value) || 2) * 1000) })
                }
                onBlur={() => handleApplyLiveParser(draft)}
                className="w-full h-8 px-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Mín. ({draft.defaultUnit})</label>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.autoCaptureMinWeight}
                onChange={(e) => setDraft({ ...draft, autoCaptureMinWeight: Number(e.target.value) })}
                onBlur={() => handleApplyLiveParser(draft)}
                className="w-full h-8 px-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Cero ({draft.defaultUnit})</label>
              <input
                type="number"
                min={0}
                step={1}
                value={draft.zeroResetThreshold}
                onChange={(e) => setDraft({ ...draft, zeroResetThreshold: Number(e.target.value) })}
                onBlur={() => handleApplyLiveParser(draft)}
                className="w-full h-8 px-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Diagnostic Frame Parser Tester */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
            <Wrench className="w-3.5 h-3.5 text-slate-500" />
            Probar Trama ASCII
          </h3>
          <span className="text-[11px] text-slate-400">Diagnóstico</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SAMPLE_FRAMES.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => setSampleFrame(s.value)}
              className="px-2 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors cursor-pointer"
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={sampleFrame}
            onChange={(e) => setSampleFrame(e.target.value)}
            className="flex-1 min-w-0 h-9 px-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
            placeholder="ST,GS,+  12.450 kg"
          />
          <button
            type="button"
            onClick={() => onTestFrame(sampleFrame)}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <Play className="w-3 h-3" />
            Probar
          </button>
        </div>
      </div>
    </aside>
  );
};
