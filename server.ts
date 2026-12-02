import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  bytesToHex,
  DEFAULT_SCALE_CONFIG,
  formatFolio,
  formatReadableAscii,
  parseScaleFrame,
  stringToHex,
} from './src/shared/scaleProtocol.ts';
import type {
  CaptureRecord,
  ConnectionMode,
  ConnectionStats,
  ConnectionStatus,
  FrameDelimiter,
  ParcialAlerta,
  ParcialEstado,
  ParcialRecord,
  ProtocolPreset,
  ScaleConfig,
  ScaleReading,
  ScaleUnit,
  SerialLogEntry,
  ServerStateSnapshot,
  StabilityTrackerState,
  WeighTicket,
} from './src/shared/scaleProtocol.ts';
import { buildParcialesCsv, ParcialesRepository } from './serverParcialesDb.ts';
import { buildTicketsCsv, getLocalDateKey, LocalScaleStorage } from './serverStorage.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number.parseInt(process.env.PORT || '3000', 10) || 3000;

const ALLOWED_MODES: readonly ConnectionMode[] = ['tcp-client', 'tcp-server', 'udp', 'relay-bridge'];
const ALLOWED_PROTOCOLS: readonly ProtocolPreset[] = [
  'auto',
  'cas',
  'toledo',
  'ohaus',
  'ricelake',
  'dini',
  'custom',
];
const ALLOWED_DELIMITERS: readonly FrameDelimiter[] = ['crlf', 'lf', 'cr', 'etx', 'none'];
const ALLOWED_UNITS: readonly ScaleUnit[] = ['kg', 'g', 'lb', 'oz', 't', 'pcs'];

function isValidHost(host: string): boolean {
  if (!host || host.length > 253) return false;
  const trimmed = host.trim().toLowerCase();
  // Block cloud metadata and unspecified addresses
  if (
    trimmed === '0.0.0.0' ||
    trimmed === '::' ||
    trimmed === 'metadata.google.internal' ||
    trimmed === 'metadata' ||
    trimmed.startsWith('169.254.')
  ) {
    return false;
  }
  const ipv4Regex =
    /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
  const hostnameRegex = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;
  return ipv4Regex.test(trimmed) || hostnameRegex.test(trimmed);
}

function sanitizeConfig(input: Partial<ScaleConfig>, current: ScaleConfig): { config?: ScaleConfig; error?: string } {
  const mode = input.mode ?? current.mode;
  if (!ALLOWED_MODES.includes(mode)) {
    return { error: 'Modo de conexión no válido.' };
  }

  const host = (input.host ?? current.host).trim();
  if (mode !== 'tcp-server' && !isValidHost(host)) {
    return { error: 'Dirección IP o nombre de host inválido o restringido.' };
  }

  const port = Number(input.port ?? current.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { error: 'El puerto TCP/UDP debe estar entre 1 y 65535.' };
  }
  if ((mode === 'tcp-server' || mode === 'udp') && (port < 1024 || port === PORT)) {
    return { error: `Para modo servidor/UDP usa un puerto entre 1024 y 65535 distinto de ${PORT}.` };
  }

  const protocol = input.protocol ?? current.protocol;
  if (!ALLOWED_PROTOCOLS.includes(protocol)) {
    return { error: 'Protocolo de báscula no válido.' };
  }

  const delimiter = input.delimiter ?? current.delimiter;
  if (!ALLOWED_DELIMITERS.includes(delimiter)) {
    return { error: 'Delimitador de trama no válido.' };
  }

  const customRegex = typeof input.customRegex === 'string' ? input.customRegex : current.customRegex;
  if (customRegex.length > 200) {
    return { error: 'La expresión regular personalizada excede el límite de 200 caracteres.' };
  }
  if (protocol === 'custom') {
    try {
      new RegExp(customRegex, 'i');
    } catch {
      return { error: 'La expresión regular personalizada tiene errores de sintaxis.' };
    }
  }

  const defaultUnit = input.defaultUnit ?? current.defaultUnit;
  if (!ALLOWED_UNITS.includes(defaultUnit)) {
    return { error: 'Unidad por defecto no válida.' };
  }

  const baudRate = Number(input.baudRate ?? current.baudRate);
  const dataBits = input.dataBits === 7 ? 7 : 8;
  const parity = input.parity === 'even' || input.parity === 'odd' ? input.parity : 'none';
  const stopBits = input.stopBits === 2 ? 2 : 1;
  const decimals = Math.min(4, Math.max(0, Number(input.decimals ?? current.decimals) || 0));
  const pollIntervalMs = Math.min(60000, Math.max(100, Number(input.pollIntervalMs ?? current.pollIntervalMs) || 500));
  const pollCommand = (typeof input.pollCommand === 'string' ? input.pollCommand : current.pollCommand).slice(0, 64);
  const autoCaptureMinWeight = Math.max(0, Number(input.autoCaptureMinWeight ?? current.autoCaptureMinWeight) || 0);
  const stableDwellMs = Math.min(15000, Math.max(300, Number(input.stableDwellMs ?? current.stableDwellMs) || 2000));
  const zeroResetThreshold = Math.max(0, Number(input.zeroResetThreshold ?? current.zeroResetThreshold) || 0);

  return {
    config: {
      mode,
      host,
      port,
      baudRate: Number.isFinite(baudRate) && baudRate > 0 ? baudRate : 9600,
      dataBits,
      parity,
      stopBits,
      protocol,
      delimiter,
      customRegex,
      pollEnabled: Boolean(input.pollEnabled ?? current.pollEnabled),
      pollCommand,
      pollIntervalMs,
      defaultUnit,
      decimals,
      autoCaptureStable: Boolean(input.autoCaptureStable ?? current.autoCaptureStable),
      autoCaptureMinWeight,
      autoEntryOnStable: Boolean(input.autoEntryOnStable ?? current.autoEntryOnStable),
      stableDwellMs,
      zeroResetThreshold,
    },
  };
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ============================================================================
// Persistent Storage & Server Authoritative State
// ============================================================================
const storage = new LocalScaleStorage(__dirname);
const persisted = storage.load();
const parcialesRepo = new ParcialesRepository(__dirname);

const relaySessionId = (process.env.BRIDGE_SESSION_ID || '').trim() || crypto.randomBytes(6).toString('hex');
const relayBridgeToken = (process.env.BRIDGE_TOKEN || '').trim() || crypto.randomBytes(16).toString('hex');
const configuredApiKey = (process.env.PESOLINK_API_KEY || '').trim();
const apiKeySecret = configuredApiKey || crypto.randomBytes(24).toString('hex');
const discrepancyToleranceKg = Math.max(0, Number(process.env.DISCREPANCY_TOLERANCE_KG ?? 20) || 20);

let status: ConnectionStatus = 'disconnected';
let statusMessage = 'Desconectado. Configura la IP y puerto de tu Waveshare para iniciar.';
let errorMessage: string | null = null;
const envConfigOverrides: Partial<ScaleConfig> = {};
if (process.env.CONNECTION_MODE && ALLOWED_MODES.includes(process.env.CONNECTION_MODE as ConnectionMode)) {
  envConfigOverrides.mode = process.env.CONNECTION_MODE as ConnectionMode;
}
if (process.env.WAVESHARE_HOST && isValidHost(process.env.WAVESHARE_HOST)) {
  envConfigOverrides.host = process.env.WAVESHARE_HOST.trim();
}
if (process.env.WAVESHARE_PORT) {
  const envPort = Number(process.env.WAVESHARE_PORT);
  if (Number.isInteger(envPort) && envPort >= 1 && envPort <= 65535) {
    envConfigOverrides.port = envPort;
  }
}
const mergedInitial = { ...DEFAULT_SCALE_CONFIG, ...(persisted.config || {}), ...envConfigOverrides };
const initialSanitized = sanitizeConfig(mergedInitial, DEFAULT_SCALE_CONFIG).config;
let config: ScaleConfig = initialSanitized ?? { ...DEFAULT_SCALE_CONFIG };
let localTareOffset = 0;
let latestReading: ScaleReading | null = null;
let history: ScaleReading[] = [];
let nextFolio = persisted.nextFolio;
let tickets: WeighTicket[] = persisted.tickets;
let parcialesCache: ParcialRecord[] = [];
let captures: CaptureRecord[] = persisted.captures;
let logs: SerialLogEntry[] = [];
let stats: ConnectionStats = {
  rxBytes: 0,
  txBytes: 0,
  framesOk: 0,
  framesInvalid: 0,
  framesPerSec: 0,
  connectedSince: null,
  bridgeClientIp: null,
};

let stableAnchorWeight: number | null = null;
let stabilityTracker: StabilityTrackerState = {
  stableSince: null,
  stableForMs: 0,
  dwellTargetMs: config.stableDwellMs,
  isConfirmedStable: false,
  waitingForZero: false,
};

let tcpClientSocket: net.Socket | null = null;
let tcpServer: net.Server | null = null;
let tcpServerActivePeer: net.Socket | null = null;
let udpSocket: dgram.Socket | null = null;
let bridgeSocket: WebSocket | null = null;
let pollTimer: NodeJS.Timeout | null = null;
let rxBuffer = Buffer.alloc(0);
let frameTimestamps: number[] = [];
let lastAutoCaptureAt = 0;
let wasStableBelowThreshold = true;

const viewerSockets = new Set<WebSocket>();

function broadcast(event: string, payload: unknown): void {
  const message = JSON.stringify({ event, payload });
  for (const client of viewerSockets) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

function getStorageInfo() {
  const dbMeta = parcialesRepo.getEngine();
  return storage.getInfo(nextFolio, tickets, {
    engine: dbMeta.engine,
    label: dbMeta.label,
    discrepancyToleranceKg,
  });
}

function persistAll(affectedDateKeys?: string[]): void {
  storage.save(
    {
      version: 1,
      nextFolio,
      tickets,
      captures,
      config,
    },
    config.decimals,
    affectedDateKeys
  );
  broadcast('storage:info', getStorageInfo());
}

function getSnapshot(): ServerStateSnapshot {
  return {
    status,
    statusMessage,
    errorMessage,
    config,
    localTareOffset,
    latestReading,
    stabilityTracker,
    history,
    tickets,
    parciales: parcialesCache,
    captures,
    logs,
    stats,
    storageInfo: getStorageInfo(),
    relaySession: {
      sessionId: relaySessionId,
      bridgeToken: relayBridgeToken,
      bridgeConnected: bridgeSocket !== null && bridgeSocket.readyState === WebSocket.OPEN,
    },
  };
}

function getFreshScaleReading(maxAgeMs = 15000): {
  weight: number | null;
  stability: ScaleReading['stability'] | 'offline';
  rawAscii: string | null;
  unit: ScaleUnit;
  ageMs: number | null;
  online: boolean;
} {
  if (!latestReading) {
    return {
      weight: null,
      stability: 'offline',
      rawAscii: null,
      unit: config.defaultUnit,
      ageMs: null,
      online: false,
    };
  }
  const ageMs = Date.now() - latestReading.timestamp;
  if (ageMs > maxAgeMs) {
    return {
      weight: null,
      stability: 'offline',
      rawAscii: latestReading.rawAscii,
      unit: latestReading.unit,
      ageMs,
      online: false,
    };
  }
  return {
    weight: latestReading.weight,
    stability: latestReading.stability,
    rawAscii: latestReading.rawAscii,
    unit: latestReading.unit,
    ageMs,
    online: true,
  };
}

function createEntryTicket(referenceInput: string, noteInput: string, autoTriggered: boolean): WeighTicket {
  if (!latestReading) {
    throw new Error('Aún no hay una lectura válida de la báscula.');
  }
  const folio = nextFolio;
  nextFolio += 1;
  const folioLabel = formatFolio(folio);
  const now = Date.now();

  const ticket: WeighTicket = {
    id: crypto.randomUUID(),
    folio,
    folioLabel,
    reference: referenceInput.trim().slice(0, 64) || `Unidad ${folioLabel}`,
    note: noteInput.trim().slice(0, 140),
    unit: latestReading.unit,
    status: 'open',
    entryTimestamp: now,
    entryWeight: latestReading.weight,
    entryStability: latestReading.stability,
    entryRawAscii: latestReading.rawAscii,
    exitTimestamp: null,
    exitWeight: null,
    exitStability: null,
    exitRawAscii: null,
    grossWeight: null,
    tareWeight: null,
    netWeight: null,
    operation: 'pendiente',
    autoTriggered,
  };

  tickets = [ticket, ...tickets].slice(0, 5000);
  persistAll([getLocalDateKey(now)]);
  broadcast('ticket:created', ticket);
  appendLog(
    'sys',
    `Ticket ${folioLabel} ENTRADA: ${ticket.entryWeight.toFixed(config.decimals)} ${ticket.unit} (${ticket.reference})`,
    '',
    autoTriggered ? 'Auto-Entrada' : 'Entrada'
  );
  return ticket;
}

function completeExitTicket(ticketId: string, noteOverride?: string): WeighTicket {
  if (!latestReading) {
    throw new Error('Aún no hay una lectura válida de la báscula.');
  }
  const idx = tickets.findIndex((t) => t.id === ticketId);
  if (idx === -1) {
    throw new Error('No se encontró el ticket seleccionado.');
  }
  const existing = tickets[idx];
  if (existing.status !== 'open') {
    throw new Error('Este ticket ya fue completado anteriormente.');
  }

  const now = Date.now();
  const exitWeight = latestReading.weight;
  const grossWeight = Math.max(existing.entryWeight, exitWeight);
  const tareWeight = Math.min(existing.entryWeight, exitWeight);
  const netWeight = Number(Math.abs(existing.entryWeight - exitWeight).toFixed(config.decimals));
  const operation =
    existing.entryWeight > exitWeight ? 'descarga' : exitWeight > existing.entryWeight ? 'carga' : 'sin-cambio';

  const updated: WeighTicket = {
    ...existing,
    note: typeof noteOverride === 'string' && noteOverride.trim() ? noteOverride.trim().slice(0, 140) : existing.note,
    status: 'completed',
    exitTimestamp: now,
    exitWeight,
    exitStability: latestReading.stability,
    exitRawAscii: latestReading.rawAscii,
    grossWeight,
    tareWeight,
    netWeight,
    operation,
  };

  tickets = tickets.map((t, i) => (i === idx ? updated : t));
  persistAll([getLocalDateKey(existing.entryTimestamp), getLocalDateKey(now)]);
  broadcast('ticket:updated', updated);
  appendLog(
    'sys',
    `Ticket ${updated.folioLabel} SALIDA: ${exitWeight.toFixed(config.decimals)} ${updated.unit} | NETO: ${netWeight.toFixed(config.decimals)} ${updated.unit}`,
    '',
    'Completado'
  );
  return updated;
}

function appendLog(direction: 'rx' | 'tx' | 'sys', ascii: string, hex: string, note?: string): void {
  const entry: SerialLogEntry = {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    direction,
    ascii,
    hex,
    note,
  };
  logs = [entry, ...logs].slice(0, 120);
  broadcast('serial:log', entry);
}

function emitStatus(): void {
  broadcast('connection:status', {
    status,
    statusMessage,
    errorMessage,
    stats,
    bridgeConnected: bridgeSocket !== null && bridgeSocket.readyState === WebSocket.OPEN,
  });
}

function handleIncomingRawFrame(rawBuf: Buffer): void {
  const now = Date.now();
  const rawAscii = rawBuf.toString('ascii');
  const rawHex = bytesToHex(rawBuf);

  const parsed = parseScaleFrame(rawAscii, {
    protocol: config.protocol,
    customRegex: config.customRegex,
    defaultUnit: config.defaultUnit,
  });

  if (parsed.isValid) {
    stats.framesOk += 1;
    frameTimestamps = frameTimestamps.filter((ts) => now - ts <= 1000);
    frameTimestamps.push(now);
    stats.framesPerSec = frameTimestamps.length;

    const netWeight = Number((parsed.weight - localTareOffset).toFixed(config.decimals));
    const reading: ScaleReading = {
      id: crypto.randomUUID(),
      timestamp: now,
      weight: netWeight,
      rawWeight: parsed.weight,
      unit: parsed.unit,
      stability: parsed.stability,
      weightMode: localTareOffset !== 0 ? 'net' : parsed.weightMode,
      rawAscii: formatReadableAscii(rawAscii),
      rawHex,
      parsedBy: parsed.parsedBy,
      isValid: true,
    };

    latestReading = reading;
    history = [...history, reading].slice(-120);

    // Track continuous stability dwell time
    if (reading.weight <= config.zeroResetThreshold) {
      stabilityTracker.waitingForZero = false;
    }

    if (reading.stability === 'stable' && reading.weight >= config.autoCaptureMinWeight) {
      if (stableAnchorWeight === null || Math.abs(reading.weight - stableAnchorWeight) > 0.001) {
        stableAnchorWeight = reading.weight;
        stabilityTracker.stableSince = now;
      }
      const stableForMs = stabilityTracker.stableSince ? now - stabilityTracker.stableSince : 0;
      stabilityTracker = {
        stableSince: stabilityTracker.stableSince,
        stableForMs,
        dwellTargetMs: config.stableDwellMs,
        isConfirmedStable: stableForMs >= config.stableDwellMs,
        waitingForZero: stabilityTracker.waitingForZero,
      };
    } else {
      stableAnchorWeight = null;
      stabilityTracker = {
        stableSince: null,
        stableForMs: 0,
        dwellTargetMs: config.stableDwellMs,
        isConfirmedStable: false,
        waitingForZero: stabilityTracker.waitingForZero,
      };
    }

    broadcast('scale:reading', { reading, stats, stabilityTracker });

    // Optional Automatic Entry Ticket once weight stays continuously stable for dwellTargetMs
    if (config.autoEntryOnStable && stabilityTracker.isConfirmedStable && !stabilityTracker.waitingForZero) {
      stabilityTracker.waitingForZero = true;
      createEntryTicket('', 'Entrada automática por estabilidad', true);
    }

    // Optional simple Auto-Capture when weight settles above threshold
    if (config.autoCaptureStable) {
      if (reading.weight < config.autoCaptureMinWeight) {
        wasStableBelowThreshold = true;
      } else if (
        stabilityTracker.isConfirmedStable &&
        wasStableBelowThreshold &&
        now - lastAutoCaptureAt > 2500
      ) {
        wasStableBelowThreshold = false;
        lastAutoCaptureAt = now;
        const record: CaptureRecord = {
          id: crypto.randomUUID(),
          timestamp: now,
          grossWeight: reading.rawWeight,
          tareOffset: localTareOffset,
          netWeight: reading.weight,
          unit: reading.unit,
          stability: reading.stability,
          note: 'Auto-captura estable',
          rawAscii: reading.rawAscii,
        };
        captures = [record, ...captures].slice(0, 500);
        persistAll();
        broadcast('scale:capture', record);
      }
    }
  } else {
    stats.framesInvalid += 1;
  }

  appendLog('rx', formatReadableAscii(rawAscii), rawHex, parsed.isValid ? `${parsed.weight} ${parsed.unit}` : 'Sin coincidencia');
}

function processIncomingBytes(chunk: Buffer): void {
  stats.rxBytes += chunk.length;
  rxBuffer = Buffer.concat([rxBuffer, chunk]);

  // Prevent unbounded buffer if noise arrives without delimiter
  if (rxBuffer.length > 8192) {
    rxBuffer = rxBuffer.subarray(-2048);
  }

  if (config.delimiter === 'none') {
    const out = rxBuffer;
    rxBuffer = Buffer.alloc(0);
    if (out.length > 0) handleIncomingRawFrame(out);
    return;
  }

  const delimiterBytes =
    config.delimiter === 'crlf'
      ? Buffer.from('\r\n')
      : config.delimiter === 'lf'
        ? Buffer.from('\n')
        : config.delimiter === 'cr'
          ? Buffer.from('\r')
          : Buffer.from([0x03]); // ETX

  let idx = rxBuffer.indexOf(delimiterBytes);
  while (idx !== -1) {
    const frame = rxBuffer.subarray(0, idx);
    rxBuffer = rxBuffer.subarray(idx + delimiterBytes.length);
    if (frame.length > 0) {
      handleIncomingRawFrame(frame);
    }
    idx = rxBuffer.indexOf(delimiterBytes);
  }
}

function sendRawBytes(payload: Buffer, note?: string): boolean {
  let sent = false;
  if (config.mode === 'tcp-client' && tcpClientSocket && !tcpClientSocket.destroyed) {
    tcpClientSocket.write(payload);
    sent = true;
  } else if (config.mode === 'tcp-server' && tcpServerActivePeer && !tcpServerActivePeer.destroyed) {
    tcpServerActivePeer.write(payload);
    sent = true;
  } else if (config.mode === 'udp' && udpSocket) {
    udpSocket.send(payload, config.port, config.host);
    sent = true;
  } else if (config.mode === 'relay-bridge' && bridgeSocket && bridgeSocket.readyState === WebSocket.OPEN) {
    bridgeSocket.send(JSON.stringify({ event: 'bridge:tx', payloadBase64: payload.toString('base64') }));
    sent = true;
  }

  if (sent) {
    stats.txBytes += payload.length;
    appendLog('tx', formatReadableAscii(payload.toString('ascii')), bytesToHex(payload), note);
    broadcast('connection:stats', stats);
  }
  return sent;
}

function stopPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startPolling(): void {
  stopPolling();
  if (!config.pollEnabled || !config.pollCommand) return;
  if (status !== 'connected') return;

  pollTimer = setInterval(() => {
    if (status !== 'connected') return;
    const cmdStr = config.pollCommand.replace(/\\r/g, '\r').replace(/\\n/g, '\n');
    const finalCmd = /[\r\n]$/.test(cmdStr) ? cmdStr : `${cmdStr}\r\n`;
    sendRawBytes(Buffer.from(finalCmd, 'ascii'), 'Sondeo automático');
  }, config.pollIntervalMs);
}

function closeActiveTransports(silent = false): void {
  stopPolling();
  rxBuffer = Buffer.alloc(0);

  if (tcpClientSocket) {
    tcpClientSocket.removeAllListeners();
    tcpClientSocket.destroy();
    tcpClientSocket = null;
  }
  if (tcpServerActivePeer) {
    tcpServerActivePeer.removeAllListeners();
    tcpServerActivePeer.destroy();
    tcpServerActivePeer = null;
  }
  if (tcpServer) {
    tcpServer.removeAllListeners();
    tcpServer.close();
    tcpServer = null;
  }
  if (udpSocket) {
    udpSocket.removeAllListeners();
    udpSocket.close();
    udpSocket = null;
  }
  if (bridgeSocket) {
    bridgeSocket.removeAllListeners();
    bridgeSocket.close();
    bridgeSocket = null;
  }

  stats.framesPerSec = 0;
  stats.connectedSince = null;
  stats.bridgeClientIp = null;

  if (!silent) {
    status = 'disconnected';
    statusMessage = 'Desconectado.';
    errorMessage = null;
    emitStatus();
  }
}

function formatNetworkError(err: NodeJS.ErrnoException, targetHost: string, targetPort: number): string {
  const code = err.code || '';
  if (code === 'ECONNREFUSED') {
    return `Conexión rechazada por ${targetHost}:${targetPort}. Verifica que el Waveshare esté en modo "TCP Server" y escuchando en el puerto ${targetPort}.`;
  }
  if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return `No se pudo alcanzar ${targetHost}:${targetPort} desde el servidor actual (${code}). Si accedes a esta app desde la nube, usa el modo "Puente Remoto LAN" para conectar tu red interna.`;
  }
  return `Error de red (${code || 'TCP'}): ${err.message}`;
}

function startTransport(): void {
  closeActiveTransports(true);
  errorMessage = null;
  stats.rxBytes = 0;
  stats.txBytes = 0;
  stats.framesOk = 0;
  stats.framesInvalid = 0;
  stats.framesPerSec = 0;

  if (config.mode === 'tcp-client') {
    status = 'connecting';
    statusMessage = `Conectando a Waveshare en ${config.host}:${config.port}...`;
    emitStatus();
    appendLog('sys', `Conectando TCP Client -> ${config.host}:${config.port}`, '', 'Inicio de enlace');

    const socket = net.createConnection({ host: config.host, port: config.port });
    tcpClientSocket = socket;
    socket.setTimeout(8000);

    socket.on('connect', () => {
      socket.setTimeout(0);
      socket.setKeepAlive(true, 5000);
      status = 'connected';
      statusMessage = `Conectado a Waveshare (${config.host}:${config.port})`;
      errorMessage = null;
      stats.connectedSince = Date.now();
      appendLog('sys', `Conexión TCP establecida con ${config.host}:${config.port}`, '', 'En línea');
      emitStatus();
      startPolling();
    });

    socket.on('data', (chunk: Buffer) => {
      processIncomingBytes(chunk);
    });

    socket.on('timeout', () => {
      const msg = `Tiempo de espera agotado al conectar con ${config.host}:${config.port}. Si el Waveshare está en tu red local y esta app corre en la nube, usa el modo "Puente Remoto LAN".`;
      status = 'error';
      statusMessage = 'Sin respuesta del Waveshare';
      errorMessage = msg;
      appendLog('sys', msg, '', 'Timeout');
      socket.destroy();
      emitStatus();
    });

    socket.on('error', (err: NodeJS.ErrnoException) => {
      const msg = formatNetworkError(err, config.host, config.port);
      status = 'error';
      statusMessage = 'Error de conexión TCP';
      errorMessage = msg;
      appendLog('sys', msg, '', 'Error');
      emitStatus();
    });

    socket.on('close', () => {
      stopPolling();
      if (status === 'connected') {
        status = 'disconnected';
        statusMessage = 'El servidor Waveshare cerró la conexión.';
        stats.connectedSince = null;
        appendLog('sys', 'Conexión TCP cerrada por el dispositivo remoto.', '', 'Cierre');
        emitStatus();
      }
    });
    return;
  }

  if (config.mode === 'tcp-server') {
    status = 'listening';
    statusMessage = `Escuchando conexiones del Waveshare en puerto TCP ${config.port}...`;
    emitStatus();

    const srv = net.createServer((peer) => {
      if (tcpServerActivePeer && !tcpServerActivePeer.destroyed) {
        tcpServerActivePeer.destroy();
      }
      tcpServerActivePeer = peer;
      status = 'connected';
      stats.connectedSince = Date.now();
      stats.bridgeClientIp = peer.remoteAddress || null;
      statusMessage = `Waveshare conectado desde ${peer.remoteAddress || 'LAN'}`;
      errorMessage = null;
      appendLog('sys', `Waveshare conectado desde ${peer.remoteAddress}`, '', 'TCP Server');
      emitStatus();
      startPolling();

      peer.on('data', (chunk: Buffer) => {
        processIncomingBytes(chunk);
      });

      peer.on('close', () => {
        stopPolling();
        if (tcpServer === srv) {
          status = 'listening';
          statusMessage = `Esperando reconexión del Waveshare en puerto ${config.port}...`;
          stats.connectedSince = null;
          emitStatus();
        }
      });

      peer.on('error', (err) => {
        appendLog('sys', `Error en socket entrante: ${err.message}`, '', 'Error');
      });
    });

    tcpServer = srv;
    srv.on('error', (err: NodeJS.ErrnoException) => {
      status = 'error';
      statusMessage = 'No se pudo abrir el puerto TCP';
      errorMessage = `Error al escuchar en puerto ${config.port}: ${err.message}`;
      emitStatus();
    });

    srv.listen(config.port, '0.0.0.0', () => {
      appendLog('sys', `Servidor TCP escuchando en 0.0.0.0:${config.port}`, '', 'Escuchando');
    });
    return;
  }

  if (config.mode === 'udp') {
    const sock = dgram.createSocket('udp4');
    udpSocket = sock;
    sock.on('message', (msg, rinfo) => {
      if (status !== 'connected') {
        status = 'connected';
        stats.connectedSince = Date.now();
        statusMessage = `Recibiendo paquetes UDP desde ${rinfo.address}:${rinfo.port}`;
        emitStatus();
        startPolling();
      }
      processIncomingBytes(msg);
    });
    sock.on('error', (err) => {
      status = 'error';
      statusMessage = 'Error en socket UDP';
      errorMessage = err.message;
      emitStatus();
    });
    sock.bind(config.port, '0.0.0.0', () => {
      status = 'listening';
      statusMessage = `Escuchando UDP en puerto ${config.port} (destino ${config.host}:${config.port})`;
      appendLog('sys', `Socket UDP activo en puerto ${config.port}`, '', 'UDP');
      emitStatus();
    });
    return;
  }

  if (config.mode === 'relay-bridge') {
    status = 'waiting-bridge';
    statusMessage = 'Esperando agente local Puente LAN (bridge-waveshare.mjs)...';
    appendLog('sys', `Sesión Puente LAN lista (${relaySessionId}). Ejecuta el script en tu red local.`, '', 'Relay');
    emitStatus();
  }
}

// ============================================================================
// Express App & API Routes
// ============================================================================
async function bootstrap(): Promise<void> {
  await parcialesRepo.init();
  parcialesCache = await parcialesRepo.list({ limit: 300 });

  if (!configuredApiKey) {
    console.warn('[Seguridad] PESOLINK_API_KEY no esta definido en .env; define uno fijo antes de desplegar en VPS.');
  }

  const app = express();
  app.use(express.json({ limit: '64kb' }));

  const requireApiKey: express.RequestHandler = (req, res, next) => {
    const headerKey =
      (typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '') ||
      (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : '');
    if (!headerKey || !safeTimingEqual(headerKey, apiKeySecret)) {
      res.status(401).json({ ok: false, error: 'No autorizado. Envia una cabecera X-API-Key valida.' });
      return;
    }
    next();
  };

  app.get('/api/state', (_req, res) => {
    res.json(getSnapshot());
  });

  app.get('/api/network-info', (_req, res) => {
    const nets = os.networkInterfaces();
    const addresses: { name: string; address: string; subnetPrefix: string }[] = [];
    for (const [name, list] of Object.entries(nets)) {
      for (const iface of list || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          const parts = iface.address.split('.');
          addresses.push({
            name,
            address: iface.address,
            subnetPrefix: parts.slice(0, 3).join('.'),
          });
        }
      }
    }
    res.json({ addresses });
  });

  app.post('/api/probe-host', async (req, res) => {
    const host = typeof req.body?.host === 'string' ? req.body.host.trim() : config.host;
    if (!isValidHost(host)) {
      res.status(400).json({ error: 'Dirección IP inválida.' });
      return;
    }
    const customPort = Number(req.body?.port) || config.port;
    const candidatePorts = Array.from(
      new Set([customPort, 8899, 4196, 20108, 10001, 5000, 23, 80].filter((p) => p >= 1 && p <= 65535))
    );

    const probePort = (port: number): Promise<{ port: number; open: boolean; latencyMs: number }> =>
      new Promise((resolve) => {
        const start = Date.now();
        const sock = new net.Socket();
        let settled = false;
        const finish = (open: boolean) => {
          if (settled) return;
          settled = true;
          sock.destroy();
          resolve({ port, open, latencyMs: Date.now() - start });
        };
        sock.setTimeout(500);
        sock.once('connect', () => finish(true));
        sock.once('timeout', () => finish(false));
        sock.once('error', () => finish(false));
        sock.connect(port, host);
      });

    const results = await Promise.all(candidatePorts.map((p) => probePort(p)));
    const openPorts = results.filter((r) => r.open);
    res.json({ host, openPorts, allTested: candidatePorts });
  });

  app.post('/api/scan-subnet', async (req, res) => {
    const prefixRaw = typeof req.body?.subnetPrefix === 'string' ? req.body.subnetPrefix.trim() : '';
    const prefixMatch = /^(\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(prefixRaw);
    if (!prefixMatch) {
      res.status(400).json({ error: 'Prefijo de subred inválido (usa formato como 10.10.20 o 192.168.1).' });
      return;
    }
    const prefix = prefixMatch[1];
    const targetPort = Number(req.body?.port) || config.port;
    const portsToScan = Array.from(new Set([targetPort, 8899, 4196, 20108].filter((p) => p >= 1 && p <= 65535)));

    const probe = (ip: string, port: number): Promise<{ host: string; port: number } | null> =>
      new Promise((resolve) => {
        const sock = new net.Socket();
        let done = false;
        const finish = (ok: boolean) => {
          if (done) return;
          done = true;
          sock.destroy();
          resolve(ok ? { host: ip, port } : null);
        };
        sock.setTimeout(260);
        sock.once('connect', () => finish(true));
        sock.once('timeout', () => finish(false));
        sock.once('error', () => finish(false));
        sock.connect(port, ip);
      });

    const tasks: { ip: string; port: number }[] = [];
    for (let i = 1; i <= 254; i++) {
      const ip = `${prefix}.${i}`;
      for (const p of portsToScan) {
        tasks.push({ ip, port: p });
      }
    }

    const found: { host: string; port: number }[] = [];
    const batchSize = 90;
    for (let i = 0; i < tasks.length; i += batchSize) {
      const slice = tasks.slice(i, i + batchSize);
      const batchRes = await Promise.all(slice.map((t) => probe(t.ip, t.port)));
      for (const item of batchRes) {
        if (item) found.push(item);
      }
    }

    res.json({ subnetPrefix: prefix, portsScanned: portsToScan, found });
  });

  app.post('/api/connect', (req, res) => {
    const { config: nextCfg, error } = sanitizeConfig(req.body || {}, config);
    if (error || !nextCfg) {
      res.status(400).json({ error: error || 'Configuración inválida.' });
      return;
    }
    config = nextCfg;
    persistAll();
    startTransport();
    res.json({ ok: true, state: getSnapshot() });
  });

  app.post('/api/disconnect', (_req, res) => {
    closeActiveTransports(false);
    appendLog('sys', 'Desconectado manualmente por el operador.', '', 'Desconexión');
    res.json({ ok: true, state: getSnapshot() });
  });

  app.post('/api/config', (req, res) => {
    const { config: nextCfg, error } = sanitizeConfig(req.body || {}, config);
    if (error || !nextCfg) {
      res.status(400).json({ error: error || 'Configuración inválida.' });
      return;
    }
    const modeChanged = nextCfg.mode !== config.mode || nextCfg.host !== config.host || nextCfg.port !== config.port;
    config = nextCfg;
    stabilityTracker.dwellTargetMs = config.stableDwellMs;
    persistAll();
    if (status === 'connected' && !modeChanged) {
      startPolling();
    }
    broadcast('connection:config', config);
    res.json({ ok: true, config });
  });

  app.post('/api/command', (req, res) => {
    const rawCmd = typeof req.body?.command === 'string' ? req.body.command : '';
    const format = req.body?.format === 'hex' ? 'hex' : 'ascii';
    const appendCrlf = req.body?.appendCrlf !== false;

    if (!rawCmd || rawCmd.length > 128) {
      res.status(400).json({ error: 'Comando vacío o demasiado largo.' });
      return;
    }

    let payload: Buffer;
    if (format === 'hex') {
      const cleanedHex = rawCmd.replace(/[^0-9a-fA-F]/g, '');
      if (cleanedHex.length === 0 || cleanedHex.length % 2 !== 0) {
        res.status(400).json({ error: 'Formato HEX inválido. Usa pares hexadecimales como: 02 50 03' });
        return;
      }
      payload = Buffer.from(cleanedHex, 'hex');
    } else {
      const expanded = rawCmd.replace(/\\r/g, '\r').replace(/\\n/g, '\n');
      const finalStr = appendCrlf && !/[\r\n]$/.test(expanded) ? `${expanded}\r\n` : expanded;
      payload = Buffer.from(finalStr, 'ascii');
    }

    const ok = sendRawBytes(payload, 'Comando operador');
    if (!ok) {
      res.status(409).json({ error: 'No hay una conexión activa con el Waveshare para enviar el comando.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/tare-local', (req, res) => {
    if (req.body?.reset === true) {
      localTareOffset = 0;
    } else if (latestReading) {
      localTareOffset = latestReading.rawWeight;
    }
    broadcast('scale:tare', { localTareOffset });
    appendLog('sys', `Tara local ajustada a ${localTareOffset.toFixed(config.decimals)} ${config.defaultUnit}`, '', 'Tara');
    res.json({ ok: true, localTareOffset });
  });

  app.post('/api/capture', (req, res) => {
    if (!latestReading) {
      res.status(409).json({ error: 'Aún no hay una lectura válida de la báscula para capturar.' });
      return;
    }
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 120) : '';
    const record: CaptureRecord = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      grossWeight: latestReading.rawWeight,
      tareOffset: localTareOffset,
      netWeight: latestReading.weight,
      unit: latestReading.unit,
      stability: latestReading.stability,
      note: note || 'Captura manual',
      rawAscii: latestReading.rawAscii,
    };
    captures = [record, ...captures].slice(0, 500);
    persistAll();
    broadcast('scale:capture', record);
    res.json({ ok: true, capture: record });
  });

  app.delete('/api/captures', (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    if (id) {
      captures = captures.filter((c) => c.id !== id);
    } else {
      captures = [];
    }
    persistAll();
    broadcast('scale:captures_sync', captures);
    res.json({ ok: true, captures });
  });

  // ============================================================================
  // Two-Step Entrada / Salida Weighing Tickets (Persisted JSON + Daily CSV)
  // ============================================================================
  app.post('/api/tickets/entry', (req, res) => {
    if (!latestReading) {
      res.status(409).json({ error: 'Aún no hay una lectura válida de la báscula para registrar la entrada.' });
      return;
    }
    const reference = typeof req.body?.reference === 'string' ? req.body.reference : '';
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    try {
      const ticket = createEntryTicket(reference, note, false);
      res.json({ ok: true, ticket, storageInfo: getStorageInfo() });
    } catch (err: any) {
      res.status(409).json({ error: err?.message || 'No se pudo registrar la entrada.' });
    }
  });

  app.post('/api/tickets/:id/exit', (req, res) => {
    if (!latestReading) {
      res.status(409).json({ error: 'Aún no hay una lectura válida de la báscula para registrar la salida.' });
      return;
    }
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    try {
      const ticket = completeExitTicket(req.params.id, note);
      res.json({ ok: true, ticket, storageInfo: getStorageInfo() });
    } catch (err: any) {
      res.status(409).json({ error: err?.message || 'No se pudo completar la salida.' });
    }
  });

  app.patch('/api/tickets/:id', (req, res) => {
    const idx = tickets.findIndex((t) => t.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Ticket no encontrado.' });
      return;
    }
    const existing = tickets[idx];
    const reference =
      typeof req.body?.reference === 'string' && req.body.reference.trim()
        ? req.body.reference.trim().slice(0, 64)
        : existing.reference;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 140) : existing.note;

    const updated: WeighTicket = { ...existing, reference, note };
    tickets = tickets.map((t, i) => (i === idx ? updated : t));
    const affectedDates = [getLocalDateKey(existing.entryTimestamp)];
    if (existing.exitTimestamp) affectedDates.push(getLocalDateKey(existing.exitTimestamp));
    persistAll(affectedDates);
    broadcast('ticket:updated', updated);
    res.json({ ok: true, ticket: updated });
  });

  app.delete('/api/tickets/:id', (req, res) => {
    const existing = tickets.find((t) => t.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Ticket no encontrado.' });
      return;
    }
    tickets = tickets.filter((t) => t.id !== req.params.id);
    const affectedDates = [getLocalDateKey(existing.entryTimestamp)];
    if (existing.exitTimestamp) affectedDates.push(getLocalDateKey(existing.exitTimestamp));
    persistAll(affectedDates);
    broadcast('tickets:sync', tickets);
    res.json({ ok: true, tickets, storageInfo: getStorageInfo() });
  });

  // ============================================================================
  // Integration API v1 (Protected by X-API-Key for PHP Materias Primas System)
  // + Dashboard UI Endpoints for Parciales Auditing
  // ============================================================================
  const handleParcialEntry = async (req: express.Request, res: express.Response): Promise<void> => {
    const rawFolio =
      typeof req.body?.parcial_folio === 'string'
        ? req.body.parcial_folio
        : typeof req.body?.folio === 'string'
          ? req.body.folio
          : '';
    const parcialFolio = rawFolio.trim().slice(0, 64);
    const rawPeso = req.body?.peso_inicial ?? req.body?.peso_inicial_mp;
    const pesoInicialMp = Number(rawPeso);

    if (!parcialFolio) {
      res.status(400).json({ ok: false, error: 'El campo "parcial_folio" es obligatorio.' });
      return;
    }
    if (!Number.isFinite(pesoInicialMp) || pesoInicialMp < 0) {
      res.status(400).json({ ok: false, error: 'El campo "peso_inicial" debe ser un número válido >= 0.' });
      return;
    }

    const scaleNow = getFreshScaleReading(15000);
    try {
      const { record, duplicate } = await parcialesRepo.createEntry({
        parcialFolio,
        pesoInicialMp,
        pesoInicialBascula: scaleNow.weight,
        estabilidadInicial: scaleNow.stability,
        tramaInicialRaw: scaleNow.rawAscii,
        unidad: scaleNow.unit,
        toleranceKg: discrepancyToleranceKg,
        decimals: config.decimals,
      });

      if (duplicate) {
        res.status(409).json({
          ok: false,
          duplicate: true,
          error: `El parcial "${parcialFolio}" ya fue registrado anteriormente.`,
          parcial: record,
        });
        return;
      }

      parcialesCache = [record, ...parcialesCache.filter((p) => p.id !== record.id)].slice(0, 300);
      broadcast('parcial:created', record);
      appendLog(
        'sys',
        `MP ENTRADA ${record.idLabel} (${record.parcialFolio}): MP=${record.pesoInicialMp} · Báscula=${record.pesoInicialBascula ?? 'OFFLINE'} · Dif=${record.diferenciaInicial ?? '-'}`,
        '',
        record.alerta
      );

      res.status(201).json({
        ok: true,
        parcial: record,
        bascula: {
          conectada: scaleNow.online,
          edad_lectura_ms: scaleNow.ageMs,
        },
      });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Error al registrar entrada de parcial.' });
    }
  };

  const handleParcialExit = async (req: express.Request, res: express.Response): Promise<void> => {
    const parcialFolio = decodeURIComponent(String(req.params.parcial_folio || '')).trim().slice(0, 64);
    const rawPeso = req.body?.peso_final ?? req.body?.peso_final_mp;
    const pesoFinalMp = Number(rawPeso);

    if (!parcialFolio) {
      res.status(400).json({ ok: false, error: 'Folio de parcial inválido.' });
      return;
    }
    if (!Number.isFinite(pesoFinalMp) || pesoFinalMp < 0) {
      res.status(400).json({ ok: false, error: 'El campo "peso_final" debe ser un número válido >= 0.' });
      return;
    }

    const scaleNow = getFreshScaleReading(15000);
    try {
      const updated = await parcialesRepo.completeExit({
        parcialFolio,
        pesoFinalMp,
        pesoFinalBascula: scaleNow.weight,
        estabilidadFinal: scaleNow.stability,
        tramaFinalRaw: scaleNow.rawAscii,
        toleranceKg: discrepancyToleranceKg,
        decimals: config.decimals,
      });

      parcialesCache = [updated, ...parcialesCache.filter((p) => p.id !== updated.id)].slice(0, 300);
      broadcast('parcial:updated', updated);
      appendLog(
        'sys',
        `MP SALIDA ${updated.idLabel} (${updated.parcialFolio}): Neto MP=${updated.netoMp} · Neto Báscula=${updated.netoBascula ?? 'OFFLINE'} · Dif=${updated.diferenciaNeta ?? '-'}`,
        '',
        updated.alerta
      );

      res.json({
        ok: true,
        parcial: updated,
        bascula: {
          conectada: scaleNow.online,
          edad_lectura_ms: scaleNow.ageMs,
        },
      });
    } catch (err: any) {
      const msg = err?.message || 'Error al registrar salida del parcial.';
      const code = /No existe/.test(msg) ? 404 : 409;
      res.status(code).json({ ok: false, error: msg });
    }
  };

  const handleListParciales = async (req: express.Request, res: express.Response): Promise<void> => {
    const estadoParam = typeof req.query.estado === 'string' ? req.query.estado.trim() : '';
    const fechaParam = typeof req.query.fecha === 'string' ? req.query.fecha.trim() : '';
    const alertaParam = typeof req.query.alerta === 'string' ? req.query.alerta.trim() : '';
    const limitParam = Number(req.query.limit) || 200;

    const estado: ParcialEstado | undefined =
      estadoParam === 'abierto' || estadoParam === 'completado' ? estadoParam : undefined;
    const alerta: ParcialAlerta | undefined =
      alertaParam === 'OK' ||
      alertaParam === 'DISCREPANCIA' ||
      alertaParam === 'PESO_INESTABLE' ||
      alertaParam === 'BASCULA_OFFLINE'
        ? alertaParam
        : undefined;
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(fechaParam) ? fechaParam : undefined;

    try {
      const records = await parcialesRepo.list({ estado, fecha, alerta, limit: limitParam });
      res.json({ ok: true, count: records.length, parciales: records });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Error al consultar parciales.' });
    }
  };

  const handleGetParcial = async (req: express.Request, res: express.Response): Promise<void> => {
    const key = decodeURIComponent(String(req.params.parcial_folio || '')).trim();
    try {
      const record = await parcialesRepo.getByFolioOrId(key);
      if (!record) {
        res.status(404).json({ ok: false, error: `Parcial "${key}" no encontrado.` });
        return;
      }
      res.json({ ok: true, parcial: record });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Error al consultar parcial.' });
    }
  };

  // Protected API v1 routes for PHP Materias Primas system
  app.post('/api/v1/parciales/entrada', requireApiKey, handleParcialEntry);
  app.post('/api/v1/parciales/:parcial_folio/salida', requireApiKey, handleParcialExit);
  app.get('/api/v1/parciales', requireApiKey, handleListParciales);
  app.get('/api/v1/parciales/:parcial_folio', requireApiKey, handleGetParcial);
  app.get('/api/v1/bascula/vivo', requireApiKey, (_req, res) => {
    const live = getFreshScaleReading(15000);
    res.json({
      ok: true,
      conectada: live.online && status === 'connected',
      estado_conexion: status,
      peso: live.weight,
      unidad: live.unit,
      estabilidad: live.stability,
      edad_lectura_ms: live.ageMs,
      timestamp: latestReading?.timestamp ?? null,
      modo: config.mode,
      trama_raw: live.rawAscii,
    });
  });

  // Dashboard UI endpoints for Parciales view & local testing
  app.post('/api/parciales/entrada', handleParcialEntry);
  app.post('/api/parciales/:parcial_folio/salida', handleParcialExit);
  app.get('/api/parciales', handleListParciales);
  app.delete('/api/parciales/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ ok: false, error: 'ID inválido.' });
      return;
    }
    try {
      const deleted = await parcialesRepo.deleteById(id, config.decimals);
      if (!deleted) {
        res.status(404).json({ ok: false, error: 'Parcial no encontrado.' });
        return;
      }
      parcialesCache = parcialesCache.filter((p) => p.id !== id);
      broadcast('parciales:sync', parcialesCache);
      res.json({ ok: true, parciales: parcialesCache });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Error al eliminar parcial.' });
    }
  });

  app.get('/api/parciales.csv', async (req, res) => {
    const dateParam = typeof req.query.fecha === 'string' ? req.query.fecha.trim() : '';
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : undefined;
    const records = await parcialesRepo.list({ fecha, limit: 2000 });
    const sorted = [...records].sort((a, b) => a.id - b.id);
    const csv = buildParcialesCsv(sorted, config.decimals);
    const fileName = fecha ? `parciales-${fecha}.csv` : 'parciales_auditoria_pesolink.csv';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(csv);
  });

  app.get('/api/tickets.csv', (req, res) => {
    const dateParam = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    let targetTickets = tickets;
    let fileName = 'tickets_todos_waveshare.csv';

    if (dateParam) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        res.status(400).json({ error: 'Formato de fecha inválido (usa YYYY-MM-DD).' });
        return;
      }
      targetTickets = tickets.filter(
        (t) => getLocalDateKey(t.entryTimestamp) === dateParam || (t.exitTimestamp !== null && getLocalDateKey(t.exitTimestamp) === dateParam)
      );
      fileName = `tickets-${dateParam}.csv`;
    }

    const sorted = [...targetTickets].sort((a, b) => a.folio - b.folio);
    const csv = buildTicketsCsv(sorted, config.decimals);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(csv);
  });

  app.delete('/api/logs', (_req, res) => {
    logs = [];
    broadcast('serial:logs_cleared', {});
    res.json({ ok: true });
  });

  app.post('/api/test-frame', (req, res) => {
    const rawFrame = typeof req.body?.frame === 'string' ? req.body.frame : '';
    if (!rawFrame || rawFrame.length > 256) {
      res.status(400).json({ error: 'Ingresa una trama ASCII válida (máx. 256 caracteres).' });
      return;
    }
    const buf = Buffer.from(rawFrame.replace(/\\r/g, '\r').replace(/\\n/g, '\n'), 'ascii');
    stats.rxBytes += buf.length;
    handleIncomingRawFrame(buf);
    res.json({ ok: true, latestReading });
  });

  app.get('/api/captures.csv', (_req, res) => {
    const escapeCsv = (val: string): string => {
      const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const header = ['ID', 'Fecha_Hora_ISO', 'Peso_Bruto', 'Tara_Local', 'Peso_Neto', 'Unidad', 'Estabilidad', 'Nota', 'Trama_RS232'].join(',');
    const rows = captures.map((c) =>
      [
        escapeCsv(c.id),
        escapeCsv(new Date(c.timestamp).toISOString()),
        c.grossWeight.toFixed(config.decimals),
        c.tareOffset.toFixed(config.decimals),
        c.netWeight.toFixed(config.decimals),
        escapeCsv(c.unit),
        escapeCsv(c.stability),
        escapeCsv(c.note),
        escapeCsv(c.rawAscii),
      ].join(',')
    );
    const csv = '\uFEFF' + [header, ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pesajes_waveshare.csv"');
    res.send(csv);
  });

  app.get('/api/bridge-script', (req, res) => {
    const hostParam = typeof req.query.host === 'string' && isValidHost(req.query.host) ? req.query.host.trim() : config.host;
    const portNum = Number(req.query.port);
    const portParam = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : config.port;

    const forwardedProto = req.headers['x-forwarded-proto'];
    const proto = forwardedProto === 'https' || req.protocol === 'https' ? 'wss' : 'ws';
    const reqHost = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
    const wsUrl = `${proto}://${reqHost}/ws?role=bridge&session=${relaySessionId}&token=${relayBridgeToken}`;

    const script = `#!/usr/bin/env node
/**
 * PesoLink RS232 — Agente Puente LAN para Waveshare Industrial Serial Server
 * Requisitos: Node.js >= 20 (o Node 18 con --experimental-websocket). Sin dependencias externas.
 * Uso: node bridge-waveshare.mjs
 */
import net from 'node:net';

if (typeof WebSocket === 'undefined') {
  console.error('[Error] Tu versión de Node.js (' + process.version + ') no incluye WebSocket nativo.');
  console.error('Actualiza a Node.js 20+ o ejecuta: node --experimental-websocket bridge-waveshare.mjs');
  process.exit(1);
}

const WAVESHARE_IP = process.env.WAVESHARE_IP || ${JSON.stringify(hostParam)};
const WAVESHARE_PORT = Number(process.env.WAVESHARE_PORT || ${portParam});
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
    console.log('[TCP] Conexión cerrada. Reintentando en 3s...');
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
    console.log(\`[WS] Enlace cerrado (código \${ev.code}). Reintentando en 3s...\`);
    setTimeout(connectWs, 3000);
  });

  ws.addEventListener('error', (err) => {
    console.error('[WS] Error de conexión:', err.message || err);
    console.error('Nota: Si el servidor de vista previa pide autenticación privada, ejecuta la app localmente con "npm run dev" en tu PC.');
  });
}

connectWs();
`;

    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="bridge-waveshare.mjs"');
    res.send(script);
  });

  // Vite Dev Middleware or Static Production Build
  const distDir = path.resolve(__dirname, 'dist');
  const isCompiledServer = path.extname(__filename) === '.js';
  const useStaticDist = process.env.NODE_ENV === 'production' || (isCompiledServer && fs.existsSync(distDir));
  if (!useStaticDist) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/') && !req.path.startsWith('/ws')) {
        res.sendFile(path.join(distDir, 'index.html'));
        return;
      }
      next();
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const role = url.searchParams.get('role') || 'viewer';
    if (role === 'bridge') {
      const session = url.searchParams.get('session') || '';
      const token = url.searchParams.get('token') || '';
      if (!safeTimingEqual(session, relaySessionId) || !safeTimingEqual(token, relayBridgeToken)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, role);
    });
  });

  wss.on('connection', (ws: WebSocket, request: http.IncomingMessage, role: string) => {
    if (role === 'bridge') {
      if (bridgeSocket && bridgeSocket.readyState === WebSocket.OPEN) {
        bridgeSocket.close();
      }
      bridgeSocket = ws;
      config.mode = 'relay-bridge';
      stats.bridgeClientIp =
        (request.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || request.socket.remoteAddress || 'LAN';
      status = 'connected';
      stats.connectedSince = Date.now();
      errorMessage = null;
      statusMessage = `Puente LAN conectado (${stats.bridgeClientIp})`;
      appendLog('sys', `Agente puente LAN conectado desde ${stats.bridgeClientIp}`, '', 'Bridge');
      emitStatus();
      startPolling();

      ws.on('message', (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          if (parsed.event === 'bridge:rx' && typeof parsed.payloadBase64 === 'string') {
            processIncomingBytes(Buffer.from(parsed.payloadBase64, 'base64'));
          } else if (parsed.event === 'bridge:tcp_status') {
            statusMessage = parsed.connected
              ? `Puente LAN activo -> Waveshare ${parsed.target}`
              : `Puente conectado, esperando TCP ${parsed.target}...`;
            errorMessage = null;
            emitStatus();
          } else if (parsed.event === 'bridge:tcp_error') {
            errorMessage = `Puente LAN reportó error TCP: ${parsed.message}`;
            emitStatus();
          }
        } catch {
          // Ignore malformed frame
        }
      });

      ws.on('close', () => {
        if (bridgeSocket === ws) {
          bridgeSocket = null;
          stopPolling();
          if (config.mode === 'relay-bridge') {
            status = 'waiting-bridge';
            statusMessage = 'Agente puente LAN desconectado. Esperando reconexión...';
            stats.connectedSince = null;
            emitStatus();
          }
        }
      });
      return;
    }

    // Viewer browser client
    viewerSockets.add(ws);
    ws.send(JSON.stringify({ event: 'state:init', payload: getSnapshot() }));

    ws.on('close', () => {
      viewerSockets.delete(ws);
    });
  });

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n[PesoLink] El puerto ${PORT} ya está en uso. Es posible que PesoLink ya esté ejecutándose.`);
      console.error(`           Abre http://localhost:${PORT} en tu navegador o define otro puerto (ej. set PORT=3001).\n`);
      process.exit(1);
    }
    console.error('[PesoLink] Error al iniciar servidor HTTP:', err);
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    const nets = os.networkInterfaces();
    const lanIps: string[] = [];
    for (const list of Object.values(nets)) {
      for (const iface of list || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          lanIps.push(iface.address);
        }
      }
    }
    console.log(`\n========================================================`);
    console.log(`  PesoLink RS232 — Monitor de Bascula Waveshare`);
    console.log(`========================================================`);
    console.log(`  Abrir en esta PC:    http://localhost:${PORT}`);
    for (const ip of lanIps) {
      console.log(`  Abrir en red LAN:    http://${ip}:${PORT}`);
    }
    console.log(`  Waveshare destino:   ${config.host}:${config.port} (${config.protocol})`);
    console.log(`========================================================\n`);
    startTransport();
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
