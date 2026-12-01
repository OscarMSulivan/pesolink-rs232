export type ConnectionMode = 'tcp-client' | 'tcp-server' | 'udp' | 'relay-bridge';

export type ProtocolPreset = 'auto' | 'cas' | 'toledo' | 'ohaus' | 'ricelake' | 'dini' | 'custom';

export type FrameDelimiter = 'crlf' | 'lf' | 'cr' | 'etx' | 'none';

export type ScaleUnit = 'kg' | 'g' | 'lb' | 'oz' | 't' | 'pcs';

export type ScaleStability = 'stable' | 'unstable' | 'overload' | 'unknown';

export type ScaleMode = 'gross' | 'net' | 'tare' | 'unknown';

export type ConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'listening'
  | 'waiting-bridge'
  | 'error';

export interface ScaleConfig {
  mode: ConnectionMode;
  host: string;
  port: number;
  baudRate: number;
  dataBits: 7 | 8;
  parity: 'none' | 'even' | 'odd';
  stopBits: 1 | 2;
  protocol: ProtocolPreset;
  delimiter: FrameDelimiter;
  customRegex: string;
  pollEnabled: boolean;
  pollCommand: string;
  pollIntervalMs: number;
  defaultUnit: ScaleUnit;
  decimals: number;
  autoCaptureStable: boolean;
  autoCaptureMinWeight: number;
  autoEntryOnStable: boolean;
  stableDwellMs: number;
  zeroResetThreshold: number;
}

export type TicketStatus = 'open' | 'completed';

export type TicketOperation = 'descarga' | 'carga' | 'sin-cambio' | 'pendiente';

export interface WeighTicket {
  id: string;
  folio: number;
  folioLabel: string;
  reference: string;
  note: string;
  unit: ScaleUnit;
  status: TicketStatus;
  entryTimestamp: number;
  entryWeight: number;
  entryStability: ScaleStability;
  entryRawAscii: string;
  exitTimestamp: number | null;
  exitWeight: number | null;
  exitStability: ScaleStability | null;
  exitRawAscii: string | null;
  grossWeight: number | null;
  tareWeight: number | null;
  netWeight: number | null;
  operation: TicketOperation;
  autoTriggered: boolean;
}

export interface StabilityTrackerState {
  stableSince: number | null;
  stableForMs: number;
  dwellTargetMs: number;
  isConfirmedStable: boolean;
  waitingForZero: boolean;
}

export interface StorageInfo {
  dbEngine: 'mysql' | 'local-json';
  dbLabel: string;
  dbFile: string;
  csvDir: string;
  todayCsvFile: string;
  availableCsvDates: string[];
  nextFolio: number;
  totalTickets: number;
  openTicketsCount: number;
  discrepancyToleranceKg: number;
}

export type ParcialEstado = 'abierto' | 'completado';

export type ParcialAlerta = 'OK' | 'DISCREPANCIA' | 'PESO_INESTABLE' | 'BASCULA_OFFLINE';

export interface ParcialRecord {
  id: number;
  idLabel: string;
  parcialFolio: string;
  estado: ParcialEstado;
  unidad: ScaleUnit;
  pesoInicialMp: number;
  pesoInicialBascula: number | null;
  diferenciaInicial: number | null;
  estabilidadInicial: ScaleStability | 'offline';
  tramaInicialRaw: string | null;
  fechaEntrada: number;
  pesoFinalMp: number | null;
  pesoFinalBascula: number | null;
  diferenciaFinal: number | null;
  estabilidadFinal: ScaleStability | 'offline' | null;
  tramaFinalRaw: string | null;
  fechaSalida: number | null;
  netoMp: number | null;
  netoBascula: number | null;
  diferenciaNeta: number | null;
  alerta: ParcialAlerta;
}

export interface ScaleReading {
  id: string;
  timestamp: number;
  weight: number;
  rawWeight: number;
  unit: ScaleUnit;
  stability: ScaleStability;
  weightMode: ScaleMode;
  rawAscii: string;
  rawHex: string;
  parsedBy: string;
  isValid: boolean;
}

export interface CaptureRecord {
  id: string;
  timestamp: number;
  grossWeight: number;
  tareOffset: number;
  netWeight: number;
  unit: ScaleUnit;
  stability: ScaleStability;
  note: string;
  rawAscii: string;
}

export interface SerialLogEntry {
  id: string;
  timestamp: number;
  direction: 'rx' | 'tx' | 'sys';
  ascii: string;
  hex: string;
  note?: string;
}

export interface ConnectionStats {
  rxBytes: number;
  txBytes: number;
  framesOk: number;
  framesInvalid: number;
  framesPerSec: number;
  connectedSince: number | null;
  bridgeClientIp: string | null;
}

export interface RelaySessionInfo {
  sessionId: string;
  bridgeToken: string;
  bridgeConnected: boolean;
}

export interface ServerStateSnapshot {
  status: ConnectionStatus;
  statusMessage: string;
  errorMessage: string | null;
  config: ScaleConfig;
  localTareOffset: number;
  latestReading: ScaleReading | null;
  stabilityTracker: StabilityTrackerState;
  history: ScaleReading[];
  tickets: WeighTicket[];
  parciales: ParcialRecord[];
  captures: CaptureRecord[];
  logs: SerialLogEntry[];
  stats: ConnectionStats;
  storageInfo: StorageInfo;
  relaySession: RelaySessionInfo;
}

export const DEFAULT_SCALE_CONFIG: ScaleConfig = {
  mode: 'tcp-client',
  host: '10.10.61.43',
  port: 4196,
  baudRate: 9600,
  dataBits: 8,
  parity: 'none',
  stopBits: 1,
  protocol: 'ricelake',
  delimiter: 'crlf',
  customRegex: '(?<weight>[+-]?\\s*\\d+(?:\\.\\d+)?)\\s*(?<unit>kg|g|lb|oz|t|pcs)?',
  pollEnabled: false,
  pollCommand: 'P',
  pollIntervalMs: 500,
  defaultUnit: 'kg',
  decimals: 0,
  autoCaptureStable: false,
  autoCaptureMinWeight: 10,
  autoEntryOnStable: false,
  stableDwellMs: 2000,
  zeroResetThreshold: 5,
};

export function formatFolio(folio: number): string {
  return `#${String(folio).padStart(4, '0')}`;
}

export interface ParsedFrameResult {
  weight: number;
  unit: ScaleUnit;
  stability: ScaleStability;
  weightMode: ScaleMode;
  parsedBy: string;
  isValid: boolean;
}

export function bytesToHex(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    parts.push(bytes[i].toString(16).padStart(2, '0').toUpperCase());
  }
  return parts.join(' ');
}

export function stringToHex(text: string): string {
  const encoder = new TextEncoder();
  return bytesToHex(encoder.encode(text));
}

export function formatReadableAscii(raw: string): string {
  return raw
    .replace(/\x02/g, '<STX>')
    .replace(/\x03/g, '<ETX>')
    .replace(/\r/g, '<CR>')
    .replace(/\n/g, '<LF>')
    .replace(/[\x00-\x1F\x7F]/g, (ch) => `<0x${ch.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()}>`);
}

function normalizeUnit(token: string | undefined, fallback: ScaleUnit): ScaleUnit {
  if (!token) return fallback;
  const clean = token.trim().toLowerCase();
  if (clean === 'kg' || clean === 'kgs') return 'kg';
  if (clean === 'g' || clean === 'gr' || clean === 'gm') return 'g';
  if (clean === 'lb' || clean === 'lbs') return 'lb';
  if (clean === 'oz') return 'oz';
  if (clean === 't' || clean === 'ton') return 't';
  if (clean === 'pcs' || clean === 'pc') return 'pcs';
  return fallback;
}

function detectModeFromTokens(upper: string): ScaleMode {
  if (/\b(NT|NET)\b/.test(upper) || /\sN\s*$/.test(upper)) return 'net';
  if (/\b(TR|TARE|T)\b/.test(upper) && !/\bST\b/.test(upper)) return 'tare';
  if (/\b(GS|GR|GROSS)\b/.test(upper) || /\sG\s*$/.test(upper)) return 'gross';
  return 'unknown';
}

export function parseScaleFrame(
  rawFrame: string,
  options: Pick<ScaleConfig, 'protocol' | 'customRegex' | 'defaultUnit'>
): ParsedFrameResult {
  const cleaned = rawFrame.replace(/[\x00-\x1F\x7F]/g, ' ').trim();
  const upper = cleaned.toUpperCase();

  if (!cleaned) {
    return {
      weight: 0,
      unit: options.defaultUnit,
      stability: 'unknown',
      weightMode: 'unknown',
      parsedBy: 'empty',
      isValid: false,
    };
  }

  // Custom Regex mode
  if (options.protocol === 'custom') {
    if (!options.customRegex || options.customRegex.length > 200) {
      return {
        weight: 0,
        unit: options.defaultUnit,
        stability: 'unknown',
        weightMode: 'unknown',
        parsedBy: 'custom-invalid',
        isValid: false,
      };
    }
    try {
      const regex = new RegExp(options.customRegex, 'i');
      const match = regex.exec(cleaned);
      if (match) {
        const rawNum = (match.groups?.weight ?? match[1] ?? '').replace(/\s+/g, '');
        const value = Number.parseFloat(rawNum);
        if (Number.isFinite(value)) {
          const unit = normalizeUnit(match.groups?.unit ?? match[2], options.defaultUnit);
          const statusToken = (match.groups?.status ?? '').toUpperCase();
          let stability: ScaleStability = 'unknown';
          if (/^(ST|S|OK)$/.test(statusToken)) stability = 'stable';
          else if (/^(US|D|M|\?)$/.test(statusToken)) stability = 'unstable';
          else if (/^(OL|OVER)$/.test(statusToken)) stability = 'overload';
          return {
            weight: value,
            unit,
            stability,
            weightMode: detectModeFromTokens(upper),
            parsedBy: 'custom-regex',
            isValid: true,
          };
        }
      }
    } catch {
      return {
        weight: 0,
        unit: options.defaultUnit,
        stability: 'unknown',
        weightMode: 'unknown',
        parsedBy: 'custom-error',
        isValid: false,
      };
    }
    return {
      weight: 0,
      unit: options.defaultUnit,
      stability: 'unknown',
      weightMode: 'unknown',
      parsedBy: 'custom-nomatch',
      isValid: false,
    };
  }

  // CAS / Yaohua / Dini Argeo style: "ST,GS,+  12.450 kg" or "US,NT,-   0.500 kg" or "1,ST,GS,+12.450,kg"
  if (options.protocol === 'auto' || options.protocol === 'cas' || options.protocol === 'dini') {
    const casMatch = /^(?:\d+,)?(ST|US|OL),(GS|NT|TR|GR|NET)?,?\s*([+-])?\s*(\d+(?:\.\d+)?)\s*,?\s*(kg|g|lb|oz|t|pcs)?/i.exec(
      cleaned
    );
    if (casMatch) {
      const stFlag = casMatch[1].toUpperCase();
      const modeFlag = (casMatch[2] || '').toUpperCase();
      const sign = casMatch[3] === '-' ? -1 : 1;
      const num = Number.parseFloat(casMatch[4]);
      if (Number.isFinite(num)) {
        return {
          weight: sign * num,
          unit: normalizeUnit(casMatch[5], options.defaultUnit),
          stability: stFlag === 'ST' ? 'stable' : stFlag === 'OL' ? 'overload' : 'unstable',
          weightMode: modeFlag === 'NT' || modeFlag === 'NET' ? 'net' : modeFlag === 'TR' ? 'tare' : 'gross',
          parsedBy: options.protocol === 'dini' ? 'dini' : 'cas',
          isValid: true,
        };
      }
    }
  }

  // Mettler Toledo MT-SICS: "S S     12.450 kg" or "S D     12.450 kg" or "S +" / "S -"
  if (options.protocol === 'auto' || options.protocol === 'toledo') {
    if (/^S\s+[+-]\s*$/i.test(cleaned)) {
      return {
        weight: 0,
        unit: options.defaultUnit,
        stability: 'overload',
        weightMode: 'unknown',
        parsedBy: 'toledo-overload',
        isValid: true,
      };
    }
    const mtMatch = /^S\s+([SD])\s+([+-]?\s*\d+(?:\.\d+)?)\s*(kg|g|lb|oz|t|pcs)?/i.exec(cleaned);
    if (mtMatch) {
      const num = Number.parseFloat(mtMatch[2].replace(/\s+/g, ''));
      if (Number.isFinite(num)) {
        return {
          weight: num,
          unit: normalizeUnit(mtMatch[3], options.defaultUnit),
          stability: mtMatch[1].toUpperCase() === 'S' ? 'stable' : 'unstable',
          weightMode: 'net',
          parsedBy: 'toledo-sics',
          isValid: true,
        };
      }
    }
  }

  // Rice Lake IQ plus 710 Consolidated Continuous Format:
  // <STX><POL><WWWWWWW><UNIT:L|K|G|O|T><G/N:G|N|T><STAT: |M|O|I><CR><LF>
  // Example: "\x02     100KG \r\n" -> Weight=100, Unit=K (kg), Mode=G (gross), Status=' ' (stable)
  if (options.protocol === 'auto' || options.protocol === 'ricelake') {
    const iq710Match = /^([+-]?)\s*(\d+(?:\.\d+)?)\s*([KLGOT])\s*([GNT])\s*([MOI])?$/i.exec(cleaned);
    if (iq710Match) {
      const sign = iq710Match[1] === '-' ? -1 : 1;
      const num = Number.parseFloat(iq710Match[2]);
      if (Number.isFinite(num)) {
        const uChar = iq710Match[3].toUpperCase();
        const modeChar = iq710Match[4].toUpperCase();
        const statChar = (iq710Match[5] || '').toUpperCase();
        const unitMap: Record<string, ScaleUnit> = {
          K: 'kg',
          L: 'lb',
          G: 'g',
          O: 'oz',
          T: 't',
        };
        return {
          weight: sign * num,
          unit: unitMap[uChar] ?? options.defaultUnit,
          stability: statChar === 'M' || statChar === 'I' ? 'unstable' : statChar === 'O' ? 'overload' : 'stable',
          weightMode: modeChar === 'N' ? 'net' : modeChar === 'T' ? 'tare' : 'gross',
          parsedBy: 'ricelake-iq710',
          isValid: true,
        };
      }
    }

    const rlMatch = /^([+-]?\s*\d+(?:\.\d+)?)\s*(kg|g|lb|oz|t|pcs)?\s*(G|GR|GROSS|N|NT|NET|M|OL)?$/i.exec(cleaned);
    if (rlMatch) {
      const num = Number.parseFloat(rlMatch[1].replace(/\s+/g, ''));
      if (Number.isFinite(num)) {
        const flag = (rlMatch[3] || '').toUpperCase();
        return {
          weight: num,
          unit: normalizeUnit(rlMatch[2], options.defaultUnit),
          stability: flag === 'M' ? 'unstable' : flag === 'OL' ? 'overload' : 'stable',
          weightMode: flag.startsWith('N') ? 'net' : flag.startsWith('G') ? 'gross' : 'unknown',
          parsedBy: 'ricelake',
          isValid: true,
        };
      }
    }
  }

  // Ohaus / Sartorius: "12.450 kg  G" or "12.450 kg ? G" or "G +  12.450 kg"
  if (options.protocol === 'auto' || options.protocol === 'ohaus') {
    const ohausMatch = /^(?:([GN])\s+)?([+-]?\s*\d+(?:\.\d+)?)\s*(kg|g|lb|oz|t|pcs)?\s*(\?)?\s*([GN]|NET|GROSS)?$/i.exec(
      cleaned
    );
    if (ohausMatch) {
      const num = Number.parseFloat(ohausMatch[2].replace(/\s+/g, ''));
      if (Number.isFinite(num)) {
        const unstableQ = ohausMatch[4] === '?';
        const modeLetter = (ohausMatch[1] || ohausMatch[5] || '').toUpperCase();
        return {
          weight: num,
          unit: normalizeUnit(ohausMatch[3], options.defaultUnit),
          stability: unstableQ ? 'unstable' : 'stable',
          weightMode: modeLetter.startsWith('N') ? 'net' : modeLetter.startsWith('G') ? 'gross' : 'unknown',
          parsedBy: 'ohaus',
          isValid: true,
        };
      }
    }
  }

  // Universal fallback parser for generic RS232 ASCII scales
  if (options.protocol === 'auto') {
    if (/\b(OVER|OVERLOAD|OL|ERR)\b/i.test(upper)) {
      return {
        weight: 0,
        unit: options.defaultUnit,
        stability: 'overload',
        weightMode: 'unknown',
        parsedBy: 'auto-overload',
        isValid: true,
      };
    }
    const genericMatch = /([+-]?\s*\d+(?:\.\d+)?)\s*(kg|kgs|g|gr|lb|lbs|oz|t|pcs)?/i.exec(cleaned);
    if (genericMatch) {
      const num = Number.parseFloat(genericMatch[1].replace(/\s+/g, ''));
      if (Number.isFinite(num)) {
        let stability: ScaleStability = 'unknown';
        if (/\b(ST|STABLE|OK)\b/.test(upper)) stability = 'stable';
        else if (/\b(US|UNSTABLE|DYN|MOTION)\b|\?/.test(upper)) stability = 'unstable';
        return {
          weight: num,
          unit: normalizeUnit(genericMatch[2], options.defaultUnit),
          stability,
          weightMode: detectModeFromTokens(upper),
          parsedBy: 'auto-generic',
          isValid: true,
        };
      }
    }
  }

  return {
    weight: 0,
    unit: options.defaultUnit,
    stability: 'unknown',
    weightMode: 'unknown',
    parsedBy: 'unparsed',
    isValid: false,
  };
}
