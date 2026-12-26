import qz from 'qz-tray';
import { downloadQzOverrideCert, getOrCreateQzIdentity } from './qzCert';
import {
  DEFAULT_LOCAL_BRIDGE_ORIGIN,
  DEFAULT_LOCAL_BRIDGE_PRINT_URL,
  LOCAL_BRIDGE_VERSION,
  downloadWindowsPrintBridge,
} from './localBridgeGenerator';

export {
  DEFAULT_LOCAL_BRIDGE_ORIGIN,
  DEFAULT_LOCAL_BRIDGE_PRINT_URL,
  LOCAL_BRIDGE_VERSION,
  downloadQzOverrideCert,
  downloadWindowsPrintBridge,
};

export const BRIDGE_STATUS_EVENT = 'stocklite:bridge-status';

/* ═══════════════════════════════════════════════════════════════════════
   IMPRESSION DIRECTE 80mm VERS IMPRIMANTES RESPECTIVES (QZ TRAY / BRIDGE)
   Supporte :
   - QZ Tray (impression silencieuse ESC/POS 80mm ou HTML 80mm vers chaque
     imprimante installée sur le poste : Bar, Cuisine, Pâtisserie, etc.)
   - Pont d'impression local HTTP (optionnel)
   - Mapping automatique ou manuel poste → imprimante système
   ═══════════════════════════════════════════════════════════════════════ */

export type DirectPrintFormat = 'escpos' | 'html';

export interface DirectPrintConfig {
  /** Preferred mode when QZ Tray or HTTP bridge is active */
  format: DirectPrintFormat;
  /** Optional local HTTP print bridge URL (e.g. http://localhost:9100/print) */
  bridgeUrl: string;
  /** Explicit station name -> OS printer name mapping */
  printerMap: Record<string, string>;
  /** Fallback OS printer for unassigned families */
  defaultPrinter: string;
}

const CONFIG_STORAGE_KEY = 'stocklite_direct_print_config_v1';
const BRIDGE_INSTALLED_STORAGE_KEY = 'stocklite_local_bridge_installed_v1';

export function wasLocalBridgeInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(BRIDGE_INSTALLED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markLocalBridgeInstalled(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BRIDGE_INSTALLED_STORAGE_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

/**
 * Deprecated custom URL protocol helper kept only for backward compatibility.
 * v2.0 uses a clean `.ps1` script without modifying the Windows registry.
 */
export function launchLocalPrintBridgeProtocol(): void {
  // No-op: v2.0 avoids registering custom URL protocols in HKCU to prevent antivirus alerts.
}

const DEFAULT_CONFIG: DirectPrintConfig = {
  format: 'escpos',
  bridgeUrl: '',
  printerMap: {},
  defaultPrinter: '',
};

let securityInitialized = false;
let rawConnectPromise: Promise<boolean> | null = null;

function ensureQzSecurity(): void {
  if (securityInitialized) return;
  securityInitialized = true;
  try {
    qz.security.setSignatureAlgorithm('SHA512');
    qz.security.setCertificatePromise((resolve: (value?: string) => void) => {
      getOrCreateQzIdentity()
        .then(identity => resolve(identity.certPem))
        .catch(() => {
          // Fallback to anonymous only if Web Crypto is unavailable
          resolve('');
        });
    });
    qz.security.setSignaturePromise(
      (toSign: string) =>
        (resolve: (value?: string) => void, reject: (value?: string) => void) => {
          getOrCreateQzIdentity()
            .then(identity => identity.signBase64(toSign))
            .then(sig => resolve(sig))
            .catch(err => reject(err instanceof Error ? err.message : String(err)));
        },
    );
  } catch {
    // ignore if already configured
  }
}

export function getDirectPrintConfig(): DirectPrintConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_CONFIG };
  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<DirectPrintConfig>;
    return {
      format: parsed.format === 'html' ? 'html' : 'escpos',
      bridgeUrl: typeof parsed.bridgeUrl === 'string' ? parsed.bridgeUrl.trim() : '',
      printerMap:
        parsed.printerMap && typeof parsed.printerMap === 'object' ? { ...parsed.printerMap } : {},
      defaultPrinter: typeof parsed.defaultPrinter === 'string' ? parsed.defaultPrinter.trim() : '',
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveDirectPrintConfig(next: DirectPrintConfig): DirectPrintConfig {
  const sanitized: DirectPrintConfig = {
    format: next.format === 'html' ? 'html' : 'escpos',
    bridgeUrl: next.bridgeUrl.trim(),
    printerMap: { ...next.printerMap },
    defaultPrinter: next.defaultPrinter.trim(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(sanitized));
    } catch {
      // ignore storage quota errors
    }
  }
  return sanitized;
}

export function isQzConnected(): boolean {
  try {
    return qz.websocket.isActive();
  } catch {
    return false;
  }
}

/**
 * Attempts a reliable, race-free connection to the local QZ Tray agent.
 * Reuses a single underlying `qz.websocket.connect` attempt so overlapping
 * calls never fail with "The current connection attempt has not returned yet".
 * Resolves to `true` if connected, `false` otherwise (never throws).
 */
const QZ_FAIL_CACHE_MS = 10_000;
const BRIDGE_FAIL_CACHE_MS = 10_000;
let qzLastFailAt = 0;
const bridgeLastFailByUrl = new Map<string, number>();

/** Clears cached negative probe results so the next check retries immediately. */
export function resetDirectPrintProbeCache(): void {
  qzLastFailAt = 0;
  bridgeLastFailByUrl.clear();
}

export async function connectQzTray(
  timeoutMs = 4000,
  options?: { force?: boolean },
): Promise<boolean> {
  if (isQzConnected()) {
    qzLastFailAt = 0;
    return true;
  }

  if (!options?.force && qzLastFailAt > 0 && Date.now() - qzLastFailAt < QZ_FAIL_CACHE_MS) {
    return false;
  }

  ensureQzSecurity();

  if (!rawConnectPromise) {
    rawConnectPromise = (async () => {
      try {
        await qz.websocket.connect({ retries: 1, delay: 0.5 });
        return isQzConnected();
      } catch {
        return isQzConnected();
      } finally {
        rawConnectPromise = null;
      }
    })();
  }

  try {
    const result = await Promise.race([
      rawConnectPromise,
      new Promise<boolean>(resolve =>
        window.setTimeout(() => resolve(isQzConnected()), timeoutMs),
      ),
    ]);
    const connected = result || isQzConnected();
    if (connected) {
      qzLastFailAt = 0;
    } else {
      qzLastFailAt = Date.now();
    }
    return connected;
  } catch {
    const connected = isQzConnected();
    if (!connected) qzLastFailAt = Date.now();
    return connected;
  }
}

export async function listOsPrinters(): Promise<string[]> {
  const ok = await connectQzTray();
  if (!ok) return [];
  try {
    const found = await qz.printers.find();
    if (Array.isArray(found)) {
      return found.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
    }
    if (typeof found === 'string' && found.trim().length > 0) {
      return [found];
    }
    return [];
  } catch {
    return [];
  }
}

export interface LocalBridgeProbeResult {
  ok: boolean;
  baseUrl: string;
  printUrl: string;
  printers: string[];
  defaultPrinter: string | null;
  version: string | null;
}

let inFlightEnsurePromise: Promise<LocalBridgeProbeResult> | null = null;
let autoWakeAttemptedInTab = false;

function emitBridgeStatus(result: LocalBridgeProbeResult): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent<LocalBridgeProbeResult>(BRIDGE_STATUS_EVENT, { detail: result }));
  } catch {
    // ignore event errors
  }
}

function resolveBridgeEndpoints(configuredUrl?: string): { baseUrl: string; printUrl: string } {
  const raw = (configuredUrl ?? '').trim();
  if (!raw) {
    return {
      baseUrl: DEFAULT_LOCAL_BRIDGE_ORIGIN,
      printUrl: DEFAULT_LOCAL_BRIDGE_PRINT_URL,
    };
  }
  try {
    const parsed = new URL(raw);
    const origin = parsed.origin;
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    const printUrl = cleanPath && cleanPath !== '/' ? `${origin}${cleanPath}` : `${origin}/print`;
    const baseUrl = cleanPath.endsWith('/print')
      ? `${origin}${cleanPath.slice(0, -'/print'.length)}`
      : origin;
    return { baseUrl, printUrl };
  } catch {
    return {
      baseUrl: DEFAULT_LOCAL_BRIDGE_ORIGIN,
      printUrl: DEFAULT_LOCAL_BRIDGE_PRINT_URL,
    };
  }
}

/**
 * Probes the StockLite Windows local print bridge (either the configured URL or
 * automatically `http://127.0.0.1:9100`) and retrieves the live Windows printers list.
 * Never throws; resolves to `{ ok: false, ... }` if the bridge is not running.
 */
export async function probeLocalBridge(
  configuredUrl?: string,
  timeoutMs = 1800,
  options?: { force?: boolean },
): Promise<LocalBridgeProbeResult> {
  const { baseUrl, printUrl } = resolveBridgeEndpoints(configuredUrl);
  const lastFail = bridgeLastFailByUrl.get(baseUrl) ?? 0;
  if (!options?.force && lastFail > 0 && Date.now() - lastFail < BRIDGE_FAIL_CACHE_MS) {
    return { ok: false, baseUrl, printUrl, printers: [], defaultPrinter: null, version: null };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/printers`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      bridgeLastFailByUrl.set(baseUrl, Date.now());
      return { ok: false, baseUrl, printUrl, printers: [], defaultPrinter: null, version: null };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      printers?: unknown;
      defaultPrinter?: unknown;
      version?: unknown;
    };
    const printers = Array.isArray(data?.printers)
      ? data.printers.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      : [];
    const defaultPrinter =
      typeof data?.defaultPrinter === 'string' && data.defaultPrinter.trim()
        ? data.defaultPrinter.trim()
        : null;
    const version =
      typeof data?.version === 'string' && data.version.trim() ? data.version.trim() : null;
    const ok = Boolean(data?.ok !== false);
    const result: LocalBridgeProbeResult = {
      ok,
      baseUrl,
      printUrl,
      printers,
      defaultPrinter,
      version,
    };
    if (ok) {
      bridgeLastFailByUrl.delete(baseUrl);
      markLocalBridgeInstalled();
      emitBridgeStatus(result);
    } else {
      bridgeLastFailByUrl.set(baseUrl, Date.now());
    }
    return result;
  } catch {
    bridgeLastFailByUrl.set(baseUrl, Date.now());
    return { ok: false, baseUrl, printUrl, printers: [], defaultPrinter: null, version: null };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Triggers `stocklite-print://start` and polls until the local Windows bridge
 * comes online (or `maxWaitMs` expires). Never throws.
 */
export async function wakeAndProbeLocalBridge(
  configuredUrl?: string,
  options?: { maxWaitMs?: number; intervalMs?: number },
): Promise<LocalBridgeProbeResult> {
  const targetUrl = configuredUrl ?? getDirectPrintConfig().bridgeUrl;
  const maxWaitMs = options?.maxWaitMs ?? 8000;
  const intervalMs = options?.intervalMs ?? 800;

  const initial = await probeLocalBridge(targetUrl, 1200, { force: true });
  if (initial.ok) return initial;

  launchLocalPrintBridgeProtocol();
  const deadline = Date.now() + maxWaitMs;
  let last = initial;

  while (Date.now() < deadline) {
    await new Promise(resolve => window.setTimeout(resolve, intervalMs));
    last = await probeLocalBridge(targetUrl, 1200, { force: true });
    if (last.ok) return last;
  }

  return last;
}

/**
 * Silently probes whether a local print bridge is already listening on
 * `http://127.0.0.1:9100` (or the configured URL) without triggering any
 * registry protocol handlers or browser popups.
 */
export async function ensureLocalBridgeRunning(): Promise<LocalBridgeProbeResult> {
  if (inFlightEnsurePromise) return inFlightEnsurePromise;

  inFlightEnsurePromise = (async () => {
    const cfg = getDirectPrintConfig();
    return probeLocalBridge(cfg.bridgeUrl, 1200);
  })().finally(() => {
    inFlightEnsurePromise = null;
  });

  return inFlightEnsurePromise;
}

export async function getOsDefaultPrinter(): Promise<string | null> {
  const ok = await connectQzTray();
  if (!ok) return null;
  try {
    const def = await qz.printers.getDefault();
    return typeof def === 'string' && def.trim() ? def : null;
  } catch {
    return null;
  }
}

function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const GENERIC_PRINTER_TOKENS = new Set([
  'imprimante',
  'printer',
  'poste',
  'ticket',
  'bon',
  'recu',
  '80mm',
  '58mm',
  'pos',
  'thermal',
  'thermique',
  'copy',
  'copie',
  'de',
  'du',
  'la',
  'le',
  'les',
  'des',
  'pour',
  'et',
]);

function extractDistinctiveTokens(value: string): string[] {
  return normalizeName(value)
    .split(' ')
    .filter(tok => tok.length >= 2 && !GENERIC_PRINTER_TOKENS.has(tok));
}

function findMappedPrinter(
  printerMap: Record<string, string>,
  stationKey: string,
  stationLabel: string,
): string | null {
  const direct = printerMap[stationKey] || printerMap[stationLabel];
  if (direct && direct.trim()) return direct.trim();

  const keyNorm = normalizeName(stationKey);
  const labelNorm = normalizeName(stationLabel);
  for (const [k, v] of Object.entries(printerMap)) {
    if (!v || !v.trim()) continue;
    const kNorm = normalizeName(k);
    if ((keyNorm && kNorm === keyNorm) || (labelNorm && kNorm === labelNorm)) {
      return v.trim();
    }
  }
  return null;
}

/**
 * Resolves the exact OS printer name to target for a given StockLite station
 * (e.g. "Bar", "Cuisine", "Pâtisserie", or "__default").
 */
export function resolveTargetOsPrinter(
  stationKey: string,
  stationLabel: string,
  osPrinters: string[],
  config: DirectPrintConfig,
  osDefaultPrinter: string | null = null,
): string | null {
  // 1. Explicit user mapping for this station
  if (stationKey === '__default') {
    if (config.defaultPrinter) {
      if (osPrinters.length === 0 || osPrinters.includes(config.defaultPrinter)) {
        return config.defaultPrinter;
      }
    }
    return osDefaultPrinter ?? osPrinters[0] ?? null;
  }

  const mapped = findMappedPrinter(config.printerMap, stationKey, stationLabel);
  if (mapped) {
    if (osPrinters.length === 0 || osPrinters.includes(mapped)) {
      return mapped;
    }
    // Case-insensitive fallback if OS printer name casing changed slightly
    const mappedNorm = normalizeName(mapped);
    const matchingOs = osPrinters.find(p => normalizeName(p) === mappedNorm);
    if (matchingOs) return matchingOs;
  }

  if (osPrinters.length === 0) return null;

  const targetNorm = normalizeName(stationLabel);
  if (!targetNorm) return config.defaultPrinter || osDefaultPrinter || null;

  // 2. Exact normalized match
  const exact = osPrinters.find(p => normalizeName(p) === targetNorm);
  if (exact) return exact;

  // 3. Whole-word or substring match (e.g. "Bar" -> "EPSON TM-T20III Bar")
  const containsTarget = osPrinters.find(p => {
    const pNorm = normalizeName(p);
    return pNorm.includes(targetNorm) || targetNorm.includes(pNorm);
  });
  if (containsTarget) return containsTarget;

  // 4. Distinctive word-token overlap (e.g. "Imprimante Cuisine" <-> "XP-80 Cuisine")
  const stationTokens = extractDistinctiveTokens(stationLabel);
  if (stationTokens.length > 0) {
    let bestPrinter: string | null = null;
    let bestScore = 0;
    for (const printer of osPrinters) {
      const printerNorm = normalizeName(printer);
      const printerTokens = extractDistinctiveTokens(printer);
      let score = 0;
      for (const st of stationTokens) {
        if (printerTokens.includes(st)) {
          score += 2;
        } else if (st.length >= 3 && printerNorm.includes(st)) {
          score += 1;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestPrinter = printer;
      }
    }
    if (bestPrinter) return bestPrinter;
  }

  return null;
}

/* ── 80mm ESC/POS encoder (48 columns, Code Page 858 French accents) ─── */

const CP858_MAP: Record<string, number> = {
  'Ç': 0x80,
  'ü': 0x81,
  'é': 0x82,
  'â': 0x83,
  'ä': 0x84,
  'à': 0x85,
  'ç': 0x87,
  'ê': 0x88,
  'ë': 0x89,
  'è': 0x8a,
  'ï': 0x8b,
  'î': 0x8c,
  'É': 0x90,
  'ô': 0x93,
  'ö': 0x94,
  'û': 0x96,
  'ù': 0x97,
  '€': 0xd5,
  '°': 0xf8,
};

function sanitizeForThermal(input: string): string {
  return input
    .replace(/[’‘`]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/·/g, '-')
    .replace(/…/g, '...')
    .replace(/Œ/g, 'OE')
    .replace(/œ/g, 'oe')
    .replace(/À|Â|Ä/g, 'A')
    .replace(/È|Ê|Ë/g, 'E')
    .replace(/Î|Ï/g, 'I')
    .replace(/Ô|Ö/g, 'O')
    .replace(/Ù|Û|Ü/g, 'U')
    .replace(/Ÿ/g, 'Y')
    .replace(/\u00A0/g, ' ');
}

function encodeCp858(text: string): number[] {
  const clean = sanitizeForThermal(text);
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
    } else if (ch === '\n') {
      bytes.push(0x0a);
    } else if (CP858_MAP[ch] !== undefined) {
      bytes.push(CP858_MAP[ch]);
    } else {
      // Fallback: strip diacritics to plain ASCII
      const stripped = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const fallback = stripped.charCodeAt(0);
      bytes.push(fallback >= 0x20 && fallback <= 0x7e ? fallback : 0x20);
    }
  }
  return bytes;
}

function bytesToBase64(bytes: number[]): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(i, i + chunkSize));
  }
  return btoa(binary);
}

function wrapLine(text: string, width: number): string[] {
  const words = sanitizeForThermal(text).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      if (word.length <= width) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += width) {
          lines.push(word.slice(i, i + width));
        }
      }
    } else if (current.length + 1 + word.length <= width) {
      current += ' ' + word;
    } else {
      lines.push(current);
      if (word.length <= width) {
        current = word;
      } else {
        current = '';
        for (let i = 0; i < word.length; i += width) {
          const part = word.slice(i, i + width);
          if (part.length === width) lines.push(part);
          else current = part;
        }
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

export interface EscPosTicketPayload {
  stationName: string;
  orderNumber: string;
  timestamp: string;
  customerName?: string | null;
  serverName?: string | null;
  isComplement: boolean;
  items: { quantity: number; description: string; familyName?: string | null }[];
  notes?: string | null;
  companyName?: string | null;
}

/**
 * Generates raw 80mm ESC/POS binary commands encoded in Base64 (48 columns,
 * CP858 French accents, bold double-height station banner & quantities, auto-cut).
 */
export function buildEscPos80mmTicketBase64(payload: EscPosTicketPayload): string {
  const COLS = 48;
  const out: number[] = [];
  const pushCmd = (...cmds: number[]) => out.push(...cmds);
  const pushText = (txt: string) => out.push(...encodeCp858(txt));
  const pushLine = (txt = '') => {
    pushText(txt);
    out.push(0x0a);
  };

  // ESC @ (Init) + ESC t 19 (PC858 codepage)
  pushCmd(0x1b, 0x40);
  pushCmd(0x1b, 0x74, 0x13);

  // Center align
  pushCmd(0x1b, 0x61, 0x01);

  // Station banner: reverse video + bold + double width/height
  pushCmd(0x1d, 0x42, 0x01); // GS B 1 (invert)
  pushCmd(0x1b, 0x45, 0x01); // ESC E 1 (bold)
  pushCmd(0x1d, 0x21, 0x11); // GS ! 0x11 (2x width, 2x height)
  pushLine(` ${payload.stationName.toUpperCase()} `);
  pushCmd(0x1d, 0x21, 0x00); // Normal size
  pushCmd(0x1d, 0x42, 0x00); // Invert OFF
  pushLine();

  // Complement badge if adding items to an already printed order
  if (payload.isComplement) {
    pushCmd(0x1b, 0x45, 0x01);
    pushLine('*** + COMPLEMENT DE COMMANDE (AJOUT) ***');
    pushCmd(0x1b, 0x45, 0x00);
  }

  // Title & Meta
  pushCmd(0x1b, 0x45, 0x01);
  pushLine('BON DE COMMANDE');
  pushCmd(0x1b, 0x45, 0x00);
  pushLine(`${payload.orderNumber}  -  ${payload.timestamp}`);

  if (payload.customerName) {
    pushCmd(0x1b, 0x45, 0x01);
    pushCmd(0x1d, 0x21, 0x01); // Double height
    pushLine(payload.customerName.toUpperCase());
    pushCmd(0x1d, 0x21, 0x00);
    pushCmd(0x1b, 0x45, 0x00);
  }
  if (payload.serverName) {
    pushLine(`Serveur / Comm. : ${payload.serverName}`);
  }

  // Left align for items
  pushCmd(0x1b, 0x61, 0x00);
  pushLine('='.repeat(COLS));
  pushCmd(0x1b, 0x45, 0x01);
  pushLine('QTE   ARTICLE');
  pushCmd(0x1b, 0x45, 0x00);
  pushLine('-'.repeat(COLS));

  let totalQty = 0;
  for (const item of payload.items) {
    totalQty += Number(item.quantity || 0);
    const qtyPrefix = `${item.quantity}x`.padEnd(6, ' ');
    const wrapped = wrapLine(item.description, COLS - 6);

    // Double height + bold for instant legibility in kitchen/bar
    pushCmd(0x1b, 0x45, 0x01);
    pushCmd(0x1d, 0x21, 0x01);
    pushLine(`${qtyPrefix}${wrapped[0] ?? ''}`);
    for (let i = 1; i < wrapped.length; i++) {
      pushLine(`${'      '}${wrapped[i]}`);
    }
    pushCmd(0x1d, 0x21, 0x00);
    pushCmd(0x1b, 0x45, 0x00);

    if (item.familyName) {
      pushLine(`      [${item.familyName}]`);
    }
  }

  pushLine('-'.repeat(COLS));

  // Summary row (left/right padded to 48 cols)
  const leftSummary = `Lignes : ${payload.items.length}`;
  const rightSummary = `Total qte : ${totalQty}`;
  const gap = Math.max(1, COLS - leftSummary.length - rightSummary.length);
  pushCmd(0x1b, 0x45, 0x01);
  pushLine(`${leftSummary}${' '.repeat(gap)}${rightSummary}`);
  pushCmd(0x1b, 0x45, 0x00);

  if (payload.notes?.trim()) {
    pushLine();
    pushCmd(0x1b, 0x45, 0x01);
    pushLine('NOTES :');
    pushCmd(0x1b, 0x45, 0x00);
    for (const ln of wrapLine(payload.notes.trim(), COLS)) {
      pushLine(ln);
    }
  }

  pushLine('='.repeat(COLS));
  if (payload.companyName) {
    pushCmd(0x1b, 0x61, 0x01);
    pushLine(payload.companyName);
  }

  // Feed 4 lines & partial cut (GS V 66 0)
  pushCmd(0x1b, 0x64, 0x04);
  pushCmd(0x1d, 0x56, 0x42, 0x00);

  return bytesToBase64(out);
}

/**
 * Sends a single 80mm ticket directly to a specific OS printer via QZ Tray.
 * In ESC/POS mode, automatically retries using QZ Tray 80mm HTML pixel mode
 * if the target Windows driver rejects RAW commands.
 */
export async function printViaQzTray(
  osPrinterName: string,
  options: {
    format: DirectPrintFormat;
    escposBase64: string;
    html: string;
    jobName: string;
  },
): Promise<void> {
  const connected = await connectQzTray(4000);
  if (!connected) {
    throw new Error('QZ Tray n’est pas démarré sur ce poste.');
  }

  const sendHtml80mm = async () => {
    const cfg = qz.configs.create(osPrinterName, {
      size: { width: 80, height: null },
      units: 'mm',
      margins: 0,
      scaleContent: true,
      colorType: 'blackwhite',
      jobName: options.jobName,
    });
    await qz.print(cfg, [
      {
        type: 'pixel',
        format: 'html',
        flavor: 'plain',
        data: options.html,
      },
    ]);
  };

  if (options.format === 'html') {
    await sendHtml80mm();
    return;
  }

  const rawCfg = qz.configs.create(osPrinterName, {
    jobName: options.jobName,
  });
  try {
    await qz.print(rawCfg, [
      {
        type: 'raw',
        format: 'command',
        flavor: 'base64',
        data: options.escposBase64,
      },
    ]);
  } catch (rawErr) {
    // If the user explicitly blocked the request in QZ Tray, do not retry
    const msg = rawErr instanceof Error ? rawErr.message : String(rawErr);
    if (/denied|blocked|rejected|cancel/i.test(msg) || !isQzConnected()) {
      throw rawErr;
    }
    // Some Windows GDI/XPS drivers reject RAW ESC/POS; fall back seamlessly to QZ Tray 80mm HTML
    await sendHtml80mm();
  }
}

/**
 * Validates and sends a single 80mm ticket to an optional local HTTP print bridge.
 */
export async function printViaLocalBridge(
  bridgeUrl: string,
  osPrinterName: string,
  options: {
    format: DirectPrintFormat;
    escposBase64: string;
    html: string;
    jobName: string;
  },
): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(bridgeUrl);
  } catch {
    throw new Error('Adresse du pont d’impression invalide.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Le pont d’impression doit utiliser http:// ou https://.');
  }

  const res = await fetch(parsed.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      printer: osPrinterName,
      format: '80mm',
      mode: options.format,
      jobName: options.jobName,
      escpos_base64: options.escposBase64,
      html: options.html,
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(detail ? `Pont local (${res.status}) : ${detail}` : `Erreur pont local (${res.status})`);
  }
}

/**
 * Prints a quick 80mm test slip directly to a chosen OS printer.
 */
export async function printTestTicket80mm(osPrinterName: string, config: DirectPrintConfig): Promise<void> {
  const nowStr = new Date().toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const escposBase64 = buildEscPos80mmTicketBase64({
    stationName: osPrinterName,
    orderNumber: 'TEST-80MM',
    timestamp: nowStr,
    customerName: 'Test imprimante 80mm',
    isComplement: false,
    items: [{ quantity: 1, description: 'Connexion directe OK (80mm)' }],
    companyName: 'StockLite',
  });
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><style>@page{size:80mm 120mm;margin:0}body{width:80mm;margin:0;padding:3mm;font-family:'Courier New',monospace;font-size:13px;color:#000;background:#fff;text-align:center}.box{border:2px solid #000;padding:6px;font-weight:900;font-size:16px;text-transform:uppercase}</style></head><body><div class="box">${osPrinterName.replace(/[<>&"]/g, '')}</div><p style="margin-top:8px;font-weight:700">TEST IMPRESSION DIRECTE 80MM</p><p>${nowStr}</p></body></html>`;

  const bridge = await probeLocalBridge(config.bridgeUrl, 1500, { force: true });
  if (bridge.ok || config.bridgeUrl) {
    await printViaLocalBridge(bridge.ok ? bridge.printUrl : config.bridgeUrl, osPrinterName, {
      format: config.format,
      escposBase64,
      html,
      jobName: `Test 80mm — ${osPrinterName}`,
    });
    return;
  }

  await printViaQzTray(osPrinterName, {
    format: config.format,
    escposBase64,
    html,
    jobName: `Test 80mm — ${osPrinterName}`,
  });
}

export interface EscPosCashReceiptPayload {
  companyName: string;
  companyAddress?: string | null;
  companyPhone?: string | null;
  companyEmail?: string | null;
  saleNumber: string;
  orderNumber?: string | null;
  dateStr: string;
  customerName?: string | null;
  commercialName?: string | null;
  statusBanner?: string | null;
  currency: string;
  items: {
    description: string;
    quantity: string;
    unitPrice: string;
    total: string;
  }[];
  subtotal: string;
  discount?: string | null;
  taxLabel?: string | null;
  taxAmount?: string | null;
  totalTtc: string;
  payments: { label: string; amount: string }[];
  totalPaid?: string | null;
  remaining?: string | null;
  change?: string | null;
  footer?: string | null;
}

/**
 * Generates raw 80mm ESC/POS binary commands (48 columns, CP858 French accents,
 * auto-cut) for a POS / Order Cash Receipt.
 */
export function buildEscPos80mmCashReceiptBase64(payload: EscPosCashReceiptPayload): string {
  const COLS = 48;
  const out: number[] = [];
  const pushCmd = (...cmds: number[]) => out.push(...cmds);
  const pushText = (txt: string) => out.push(...encodeCp858(txt));
  const pushLine = (txt = '') => {
    pushText(txt);
    out.push(0x0a);
  };
  const pushRow = (left: string, right: string) => {
    const cleanLeft = sanitizeForThermal(left);
    const cleanRight = sanitizeForThermal(right);
    const maxLeft = Math.max(8, COLS - cleanRight.length - 1);
    const leftLines = wrapLine(cleanLeft, maxLeft);
    for (let i = 0; i < leftLines.length - 1; i++) {
      pushLine(leftLines[i]);
    }
    const lastLeft = leftLines[leftLines.length - 1] ?? '';
    const gap = Math.max(1, COLS - lastLeft.length - cleanRight.length);
    pushLine(`${lastLeft}${' '.repeat(gap)}${cleanRight}`);
  };

  // Init + CP858
  pushCmd(0x1b, 0x40);
  pushCmd(0x1b, 0x74, 0x13);

  // Header (centered)
  pushCmd(0x1b, 0x61, 0x01);
  pushCmd(0x1b, 0x45, 0x01);
  pushCmd(0x1d, 0x21, 0x01);
  pushLine(payload.companyName.toUpperCase());
  pushCmd(0x1d, 0x21, 0x00);
  pushCmd(0x1b, 0x45, 0x00);

  if (payload.companyAddress) pushLine(payload.companyAddress);
  if (payload.companyPhone) pushLine(`Tel : ${payload.companyPhone}`);
  if (payload.companyEmail) pushLine(payload.companyEmail);

  pushCmd(0x1b, 0x61, 0x00);
  pushLine('='.repeat(COLS));

  // Title & meta (centered)
  pushCmd(0x1b, 0x61, 0x01);
  pushCmd(0x1b, 0x45, 0x01);
  pushLine('RECU DE CAISSE');
  pushCmd(0x1b, 0x45, 0x00);
  pushLine(payload.saleNumber);
  if (payload.orderNumber) pushLine(`Commande : ${payload.orderNumber}`);
  pushLine(payload.dateStr);
  if (payload.customerName) {
    pushCmd(0x1b, 0x45, 0x01);
    pushLine(`Client : ${payload.customerName}`);
    pushCmd(0x1b, 0x45, 0x00);
  }
  if (payload.commercialName) {
    pushLine(`Commercial : ${payload.commercialName}`);
  }
  if (payload.statusBanner) {
    pushCmd(0x1b, 0x45, 0x01);
    pushLine(`[ ${payload.statusBanner} ]`);
    pushCmd(0x1b, 0x45, 0x00);
  }

  // Items
  pushCmd(0x1b, 0x61, 0x00);
  pushLine('-'.repeat(COLS));
  pushCmd(0x1b, 0x45, 0x01);
  pushRow('ARTICLE', 'QTE x PU / TOTAL');
  pushCmd(0x1b, 0x45, 0x00);
  pushLine('-'.repeat(COLS));

  for (const item of payload.items) {
    for (const ln of wrapLine(item.description, COLS)) {
      pushLine(ln);
    }
    pushRow(`  ${item.quantity} x ${item.unitPrice}`, `${item.total} ${payload.currency}`);
  }

  pushLine('-'.repeat(COLS));

  // Totals
  pushRow('Sous-total HT', `${payload.subtotal} ${payload.currency}`);
  if (payload.discount) {
    pushRow('Remise', `- ${payload.discount} ${payload.currency}`);
  }
  if (payload.taxLabel && payload.taxAmount) {
    pushRow(payload.taxLabel, `${payload.taxAmount} ${payload.currency}`);
  }
  pushCmd(0x1b, 0x45, 0x01);
  pushCmd(0x1d, 0x21, 0x01);
  pushRow('TOTAL TTC', `${payload.totalTtc} ${payload.currency}`);
  pushCmd(0x1d, 0x21, 0x00);
  pushCmd(0x1b, 0x45, 0x00);

  pushLine('-'.repeat(COLS));

  // Payments
  if (payload.payments.length > 0) {
    pushCmd(0x1b, 0x45, 0x01);
    pushLine('REGLEMENT');
    pushCmd(0x1b, 0x45, 0x00);
    for (const p of payload.payments) {
      pushRow(p.label, `${p.amount} ${payload.currency}`);
    }
  }
  if (payload.totalPaid) {
    pushRow('Montant verse', `${payload.totalPaid} ${payload.currency}`);
  }
  if (payload.remaining) {
    pushCmd(0x1b, 0x45, 0x01);
    pushRow('Reste a payer', `${payload.remaining} ${payload.currency}`);
    pushCmd(0x1b, 0x45, 0x00);
  }
  if (payload.change) {
    pushCmd(0x1b, 0x45, 0x01);
    pushRow('Monnaie rendue', `${payload.change} ${payload.currency}`);
    pushCmd(0x1b, 0x45, 0x00);
  }

  pushLine('='.repeat(COLS));
  pushCmd(0x1b, 0x61, 0x01);
  pushLine(payload.footer || 'Merci pour votre visite !');
  pushLine('-- Conservez ce recu de caisse --');

  // Feed 4 lines & partial cut
  pushCmd(0x1b, 0x64, 0x04);
  pushCmd(0x1d, 0x56, 0x42, 0x00);

  return bytesToBase64(out);
}

/**
 * Attempts to print an 80mm cash receipt directly via the configured local HTTP
 * bridge or QZ Tray (targeting the default/caisse OS printer). Returns `true`
 * if sent directly, or `false` if no direct bridge is active (caller falls back
 * to 80mm browser printing).
 */
export async function tryPrintCashReceiptDirect80mm(options: {
  escposBase64: string;
  html: string;
  jobName: string;
}): Promise<boolean> {
  const config = getDirectPrintConfig();

  const bridge = await probeLocalBridge(config.bridgeUrl, 450);
  if (bridge.ok) {
    const target =
      resolveTargetOsPrinter('__default', 'CAISSE', bridge.printers, config, bridge.defaultPrinter) ??
      bridge.defaultPrinter ??
      bridge.printers[0] ??
      config.defaultPrinter ??
      '__default';
    await printViaLocalBridge(bridge.printUrl, target, {
      format: config.format,
      escposBase64: options.escposBase64,
      html: options.html,
      jobName: options.jobName,
    });
    return true;
  }

  if (config.bridgeUrl) {
    const target = config.defaultPrinter || 'CAISSE';
    await printViaLocalBridge(config.bridgeUrl, target, {
      format: config.format,
      escposBase64: options.escposBase64,
      html: options.html,
      jobName: options.jobName,
    });
    return true;
  }

  const qzReady = isQzConnected() || (await connectQzTray(700));
  if (!qzReady) return false;

  const osPrinters = await listOsPrinters();
  const osDefault = await getOsDefaultPrinter();
  const target =
    resolveTargetOsPrinter('__default', 'CAISSE', osPrinters, config, osDefault) ??
    osDefault ??
    osPrinters[0] ??
    null;

  if (!target) return false;

  await printViaQzTray(target, {
    format: config.format,
    escposBase64: options.escposBase64,
    html: options.html,
    jobName: options.jobName,
  });
  return true;
}

export interface EscPosOrderSlipPayload {
  companyName: string;
  companyAddress?: string | null;
  companyPhone?: string | null;
  orderNumber: string;
  dateStr: string;
  statusLabel: string;
  customerName?: string | null;
  commercialName?: string | null;
  contactLine?: string | null;
  currency: string;
  items: {
    quantity: string;
    description: string;
    unitPrice: string;
    total: string;
  }[];
  subtotal: string;
  taxLabel?: string | null;
  taxAmount?: string | null;
  totalTtc: string;
  notes?: string | null;
  footer?: string | null;
}

/**
 * Generates raw 80mm ESC/POS binary commands (48 columns, CP858 French accents,
 * auto-cut) for a Bon de commande (customer/counter 80mm order slip).
 */
export function buildEscPos80mmOrderSlipBase64(payload: EscPosOrderSlipPayload): string {
  const COLS = 48;
  const out: number[] = [];
  const pushCmd = (...cmds: number[]) => out.push(...cmds);
  const pushText = (txt: string) => out.push(...encodeCp858(txt));
  const pushLine = (txt = '') => {
    pushText(txt);
    out.push(0x0a);
  };
  const pushRow = (left: string, right: string) => {
    const cleanLeft = sanitizeForThermal(left);
    const cleanRight = sanitizeForThermal(right);
    const maxLeft = Math.max(8, COLS - cleanRight.length - 1);
    const leftLines = wrapLine(cleanLeft, maxLeft);
    for (let i = 0; i < leftLines.length - 1; i++) {
      pushLine(leftLines[i]);
    }
    const lastLeft = leftLines[leftLines.length - 1] ?? '';
    const gap = Math.max(1, COLS - lastLeft.length - cleanRight.length);
    pushLine(`${lastLeft}${' '.repeat(gap)}${cleanRight}`);
  };

  // Init + CP858
  pushCmd(0x1b, 0x40);
  pushCmd(0x1b, 0x74, 0x13);

  // Header (centered)
  pushCmd(0x1b, 0x61, 0x01);
  pushCmd(0x1b, 0x45, 0x01);
  pushCmd(0x1d, 0x21, 0x01);
  pushLine(payload.companyName.toUpperCase());
  pushCmd(0x1d, 0x21, 0x00);
  pushCmd(0x1b, 0x45, 0x00);

  if (payload.companyAddress) pushLine(payload.companyAddress);
  if (payload.companyPhone) pushLine(`Tel : ${payload.companyPhone}`);

  pushLine('='.repeat(COLS));
  pushCmd(0x1b, 0x45, 0x01);
  pushLine('BON DE COMMANDE');
  pushCmd(0x1b, 0x45, 0x00);
  pushLine(`${payload.orderNumber}  -  ${payload.dateStr}`);
  pushLine(`Statut : ${payload.statusLabel.toUpperCase()}`);
  if (payload.customerName) {
    pushCmd(0x1b, 0x45, 0x01);
    pushLine(`Client : ${payload.customerName}`);
    pushCmd(0x1b, 0x45, 0x00);
  }
  if (payload.commercialName) pushLine(`Serveur / Comm. : ${payload.commercialName}`);
  if (payload.contactLine) pushLine(`Contact : ${payload.contactLine}`);

  // Left align items
  pushCmd(0x1b, 0x61, 0x00);
  pushLine('='.repeat(COLS));
  pushCmd(0x1b, 0x45, 0x01);
  pushRow('QTE  ARTICLE', 'TOTAL');
  pushCmd(0x1b, 0x45, 0x00);
  pushLine('-'.repeat(COLS));

  for (const item of payload.items) {
    pushRow(`${item.quantity}x ${item.description}`, item.total);
    pushLine(`    P.U. : ${item.unitPrice} ${payload.currency}`);
  }

  pushLine('-'.repeat(COLS));
  pushRow('Sous-total HT', `${payload.subtotal} ${payload.currency}`);
  if (payload.taxLabel && payload.taxAmount) {
    pushRow(payload.taxLabel, `${payload.taxAmount} ${payload.currency}`);
  }

  pushCmd(0x1b, 0x45, 0x01);
  pushCmd(0x1d, 0x21, 0x01);
  pushRow('TOTAL TTC', `${payload.totalTtc} ${payload.currency}`);
  pushCmd(0x1d, 0x21, 0x00);
  pushCmd(0x1b, 0x45, 0x00);

  if (payload.notes) {
    pushLine('-'.repeat(COLS));
    for (const ln of wrapLine(`Notes : ${payload.notes}`, COLS)) {
      pushLine(ln);
    }
  }

  pushLine('='.repeat(COLS));
  pushCmd(0x1b, 0x61, 0x01);
  if (payload.footer) {
    pushLine(payload.footer);
  }

  // Feed 4 lines & partial cut
  pushCmd(0x1b, 0x64, 0x04);
  pushCmd(0x1d, 0x56, 0x42, 0x00);

  return bytesToBase64(out);
}

