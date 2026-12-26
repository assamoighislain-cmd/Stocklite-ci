import type { CompanySettings, Order, OrderItem, Product, ProductFamily } from '../types';
import { printInIframeAsync, wrapDocument } from './printEngine';
import {
  buildEscPos80mmTicketBase64,
  connectQzTray,
  getDirectPrintConfig,
  getOsDefaultPrinter,
  listOsPrinters,
  printViaLocalBridge,
  printViaQzTray,
  probeLocalBridge,
  resolveTargetOsPrinter,
  type DirectPrintConfig,
} from './directPrint';

/* ═══════════════════════════════════════════════════════════════════════
   ROUTAGE ET IMPRESSION DES BONS DE COMMANDE 80mm PAR IMPRIMANTE
   Bar · Cuisine · Pâtisserie — Envoi direct vers les imprimantes respectives
   ═══════════════════════════════════════════════════════════════════════ */

export interface RoutedOrderItem {
  item: OrderItem;
  familyName: string | null;
  familyColor: string | null;
  printerName: string | null;
}

export interface PrinterTicketGroup {
  printerName: string;
  items: RoutedOrderItem[];
  totalQty: number;
}

export interface OrderRoutingResult {
  groups: PrinterTicketGroup[];
  unassigned: RoutedOrderItem[];
  totalNewItems: number;
  totalNewQty: number;
}

export type DispatchChannel = 'qz' | 'bridge' | 'browser';

export interface StationDispatchInput {
  key: string;
  printerName: string;
  items: RoutedOrderItem[];
}

export interface StationDispatchOutcome {
  key: string;
  stationName: string;
  targetPrinter: string;
  channel: DispatchChannel;
}

function esc(str: string | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function resolveItemRouting(
  item: OrderItem,
  products: Product[],
  families: ProductFamily[],
): RoutedOrderItem {
  const prod = item.product_id ? products.find(p => p.id === item.product_id) : undefined;
  const fam = prod?.family_id ? families.find(f => f.id === prod.family_id) : undefined;
  const printerName = fam?.printer_name?.trim() || null;
  return {
    item,
    familyName: fam?.name ?? null,
    familyColor: fam?.color ?? null,
    printerName,
  };
}

/**
 * Groups a list of order items (typically ONLY the newly added unprinted items)
 * by the printer linked to each article's product family.
 */
export function groupOrderItemsByPrinter(
  items: OrderItem[],
  products: Product[],
  families: ProductFamily[],
): OrderRoutingResult {
  const byPrinter = new Map<string, RoutedOrderItem[]>();
  const unassigned: RoutedOrderItem[] = [];

  for (const item of items) {
    const routed = resolveItemRouting(item, products, families);
    if (routed.printerName) {
      const arr = byPrinter.get(routed.printerName) ?? [];
      arr.push(routed);
      byPrinter.set(routed.printerName, arr);
    } else {
      unassigned.push(routed);
    }
  }

  const groups: PrinterTicketGroup[] = Array.from(byPrinter.entries())
    .sort(([a], [b]) => a.localeCompare(b, 'fr'))
    .map(([printerName, list]) => ({
      printerName,
      items: list,
      totalQty: list.reduce((s, r) => s + Number(r.item.quantity || 0), 0),
    }));

  const totalNewQty = items.reduce((s, i) => s + Number(i.quantity || 0), 0);
  return {
    groups,
    unassigned,
    totalNewItems: items.length,
    totalNewQty,
  };
}

const TICKET_CSS = `
  @page {
    size: 80mm 200mm;
    margin: 0;
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    font-family: 'Courier New', Courier, monospace;
    font-size: 13px;
    color: #000000;
    background: #ffffff !important;
    line-height: 1.35;
    width: 80mm;
    max-width: 80mm;
  }
  .doc-page.receipt {
    width: 100% !important;
    padding: 0 !important;
    margin: 0 !important;
  }
  .ticket {
    width: 100%;
    background: #ffffff !important;
    padding: 0 0 2mm;
  }
  .ticket + .ticket {
    page-break-before: always;
    break-before: page;
  }
  .station-box {
    text-align: center;
    font-weight: 900;
    font-size: 17px;
    letter-spacing: 1.5px;
    text-transform: uppercase;
    border: 2px solid #000000;
    padding: 5px 4px;
    margin-bottom: 6px;
    background: #ffffff !important;
    color: #000000;
  }
  .complement-badge {
    text-align: center;
    font-weight: 800;
    font-size: 11px;
    letter-spacing: 0.8px;
    text-transform: uppercase;
    border: 1px dashed #000000;
    padding: 3px 4px;
    margin-bottom: 6px;
    background: #ffffff !important;
    color: #000000;
  }
  .title {
    text-align: center;
    font-weight: 800;
    font-size: 13px;
    letter-spacing: 0.8px;
    text-transform: uppercase;
  }
  .meta {
    text-align: center;
    font-size: 11px;
    color: #111111;
    margin-top: 2px;
  }
  .customer {
    text-align: center;
    font-size: 13px;
    font-weight: 900;
    margin-top: 4px;
    text-transform: uppercase;
  }
  .sep-solid {
    border: none;
    border-top: 2px solid #000000;
    margin: 6px 0;
  }
  .sep-dash {
    border: none;
    border-top: 1px dashed #000000;
    margin: 5px 0;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    background: #ffffff !important;
  }
  th {
    text-align: left;
    font-size: 10px;
    font-weight: 800;
    text-transform: uppercase;
    border-bottom: 1.5px solid #000000;
    padding: 3px 2px 4px;
    background: #ffffff !important;
  }
  td {
    padding: 4.5px 2px;
    vertical-align: top;
    border-bottom: 1px dotted #666666;
    background: #ffffff !important;
  }
  tr:last-child td {
    border-bottom: none;
  }
  .qty {
    width: 20%;
    text-align: center;
    font-weight: 900;
    font-size: 16px;
    white-space: nowrap;
  }
  .desc {
    width: 80%;
    font-size: 13.5px;
    font-weight: 700;
  }
  .fam {
    display: block;
    font-size: 10px;
    font-weight: 400;
    color: #333333;
    margin-top: 1px;
  }
  .notes-box {
    border: 1px solid #000000;
    padding: 4px 6px;
    font-size: 11px;
    margin-top: 6px;
    background: #ffffff !important;
  }
  .summary {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 700;
    margin-top: 4px;
  }
  .footer {
    text-align: center;
    font-size: 10px;
    margin-top: 8px;
    color: #222222;
  }
`;

function formatTicketTimestamp(): string {
  return new Date().toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderSingleTicketBody(
  order: Order,
  settings: CompanySettings | null,
  printerName: string,
  routedItems: RoutedOrderItem[],
  isComplement: boolean,
  nowStr: string,
): string {
  const totalQty = routedItems.reduce((s, r) => s + Number(r.item.quantity || 0), 0);

  const rowsHtml = routedItems
    .map(
      r => `
        <tr>
          <td class="qty">${esc(String(r.item.quantity))}x</td>
          <td class="desc">
            ${esc(r.item.description)}
            ${r.familyName ? `<span class="fam">[${esc(r.familyName)}]</span>` : ''}
          </td>
        </tr>
      `,
    )
    .join('');

  return `
    <div class="ticket">
      <div class="station-box">${esc(printerName)}</div>
      ${isComplement ? `<div class="complement-badge">+ COMPLÉMENT DE COMMANDE (AJOUT)</div>` : ''}
      <div class="title">Bon de commande</div>
      <div class="meta"><strong>${esc(order.order_number)}</strong> · ${esc(nowStr)}</div>
      ${order.customer?.name ? `<div class="customer">${esc(order.customer.name)}</div>` : ''}
      ${order.commercial?.name ? `<div class="meta">Serveur / Comm. : ${esc(order.commercial.name)}</div>` : ''}

      <hr class="sep-solid" />

      <table>
        <thead>
          <tr>
            <th style="width:20%;text-align:center">Qté</th>
            <th style="width:80%">Article</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <hr class="sep-dash" />
      <div class="summary">
        <span>Lignes : ${routedItems.length}</span>
        <span>Total qté : ${totalQty}</span>
      </div>

      ${order.notes ? `<div class="notes-box"><strong>Notes :</strong> ${esc(order.notes)}</div>` : ''}

      <hr class="sep-solid" />
      <div class="footer">${esc(settings?.name ?? '')}</div>
    </div>
  `;
}

export function buildKitchenTicketHtml(
  order: Order,
  settings: CompanySettings | null,
  printerName: string,
  routedItems: RoutedOrderItem[],
  isComplement: boolean,
  nowStr = formatTicketTimestamp(),
): string {
  const body = renderSingleTicketBody(order, settings, printerName, routedItems, isComplement, nowStr);
  return wrapDocument(body, {
    format: 'receipt',
    printOnly: true,
    title: `Bon 80mm ${printerName} — ${order.order_number}`,
    extraStyle: TICKET_CSS,
  });
}

export interface DispatchContext {
  config?: DirectPrintConfig;
  bridgeAvailable?: boolean;
  bridgePrintUrl?: string | null;
  qzAvailable?: boolean;
  osPrinters?: string[];
  osDefaultPrinter?: string | null;
  forceBrowser?: boolean;
}

/**
 * Dispatches a single 80mm station ticket directly to its target printer:
 * 1. Local HTTP print bridge (if configured),
 * 2. QZ Tray directly to the resolved OS printer (80mm ESC/POS or HTML),
 * 3. Dedicated 80mm browser print job for this station (`printInIframeAsync`).
 */
export async function dispatchKitchenTicketToPrinter(
  order: Order,
  settings: CompanySettings | null,
  station: StationDispatchInput,
  isComplement: boolean,
  ctx: DispatchContext = {},
): Promise<StationDispatchOutcome> {
  if (station.items.length === 0) {
    return {
      key: station.key,
      stationName: station.printerName,
      targetPrinter: station.printerName,
      channel: 'browser',
    };
  }

  const config = ctx.config ?? getDirectPrintConfig();
  const nowStr = formatTicketTimestamp();
  const fullHtml = buildKitchenTicketHtml(
    order,
    settings,
    station.printerName,
    station.items,
    isComplement,
    nowStr,
  );
  const escposBase64 = buildEscPos80mmTicketBase64({
    stationName: station.printerName,
    orderNumber: order.order_number,
    timestamp: nowStr,
    customerName: order.customer?.name ?? null,
    serverName: order.commercial?.name ?? null,
    isComplement,
    items: station.items.map(r => ({
      quantity: Number(r.item.quantity || 0),
      description: r.item.description,
      familyName: r.familyName,
    })),
    notes: order.notes ?? null,
    companyName: settings?.name ?? null,
  });
  const jobName = `Bon 80mm ${station.printerName} — ${order.order_number}`;

  if (!ctx.forceBrowser) {
    // 1. Local HTTP Print Bridge (auto-detected on 127.0.0.1:9100 or custom URL — zero QZ Tray)
    const bridgeInfo =
      ctx.bridgeAvailable === true && ctx.bridgePrintUrl
        ? {
            ok: true,
            printUrl: ctx.bridgePrintUrl,
            printers: ctx.osPrinters ?? [],
            defaultPrinter: ctx.osDefaultPrinter ?? null,
          }
        : ctx.bridgeAvailable === false
          ? { ok: false, printUrl: '', printers: [] as string[], defaultPrinter: null as string | null }
          : await probeLocalBridge(config.bridgeUrl, 500);

    if (bridgeInfo.ok) {
      const resolvedBridgePrinter =
        bridgeInfo.printers.length > 0
          ? resolveTargetOsPrinter(
              station.key,
              station.printerName,
              bridgeInfo.printers,
              config,
              bridgeInfo.defaultPrinter,
            )
          : station.key === '__default'
            ? config.defaultPrinter || bridgeInfo.defaultPrinter || '__default'
            : config.printerMap[station.key] ||
              config.printerMap[station.printerName] ||
              station.printerName;

      if (!resolvedBridgePrinter && bridgeInfo.printers.length > 0) {
        throw new Error(
          `Aucune imprimante Windows associée au poste « ${station.printerName} ». Sélectionnez l’imprimante correspondante sur la carte du poste.`,
        );
      }

      const targetName = resolvedBridgePrinter || station.printerName;
      await printViaLocalBridge(bridgeInfo.printUrl, targetName, {
        format: config.format,
        escposBase64,
        html: fullHtml,
        jobName,
      });
      return {
        key: station.key,
        stationName: station.printerName,
        targetPrinter: targetName,
        channel: 'bridge',
      };
    }

    if (config.bridgeUrl) {
      const targetName =
        station.key === '__default'
          ? config.defaultPrinter || station.printerName
          : config.printerMap[station.key] ||
            config.printerMap[station.printerName] ||
            station.printerName;
      await printViaLocalBridge(config.bridgeUrl, targetName, {
        format: config.format,
        escposBase64,
        html: fullHtml,
        jobName,
      });
      return {
        key: station.key,
        stationName: station.printerName,
        targetPrinter: targetName,
        channel: 'bridge',
      };
    }

    // 2. QZ Tray direct silent routing to the respective OS printer (80mm)
    const qzReady =
      ctx.qzAvailable === true
        ? true
        : ctx.qzAvailable === false
          ? false
          : await connectQzTray(800);
    if (qzReady) {
      const osPrinters =
        ctx.osPrinters && ctx.osPrinters.length > 0 ? ctx.osPrinters : await listOsPrinters();
      const osDefault =
        ctx.osDefaultPrinter !== undefined && ctx.osDefaultPrinter !== null
          ? ctx.osDefaultPrinter
          : await getOsDefaultPrinter();
      const targetOsPrinter = resolveTargetOsPrinter(
        station.key,
        station.printerName,
        osPrinters,
        config,
        osDefault,
      );
      if (targetOsPrinter) {
        await printViaQzTray(targetOsPrinter, {
          format: config.format,
          escposBase64,
          html: fullHtml,
          jobName,
        });
        return {
          key: station.key,
          stationName: station.printerName,
          targetPrinter: targetOsPrinter,
          channel: 'qz',
        };
      }
      if (osPrinters.length > 0) {
        throw new Error(
          `Aucune imprimante Windows associée au poste « ${station.printerName} ». Sélectionnez l’imprimante correspondante sur la carte du poste.`,
        );
      }
    }
  }

  // 3. Dedicated 80mm browser print job for this station
  await printInIframeAsync(fullHtml);
  return {
    key: station.key,
    stationName: station.printerName,
    targetPrinter: station.printerName,
    channel: 'browser',
  };
}

/**
 * Legacy helper kept for compatibility — prints a single 80mm ticket.
 */
export function printKitchenTicketForPrinter(
  order: Order,
  settings: CompanySettings | null,
  printerName: string,
  routedItems: RoutedOrderItem[],
  isComplement: boolean,
): Promise<StationDispatchOutcome> {
  return dispatchKitchenTicketToPrinter(
    order,
    settings,
    { key: printerName, printerName, items: routedItems },
    isComplement,
  );
}

/**
 * Dispatches each pending station's 80mm ticket individually to its respective
 * printer (direct silent routing via QZ Tray / local bridge when active, or
 * sequential per-station 80mm browser print jobs otherwise).
 */
export async function dispatchAllKitchenTickets(
  order: Order,
  settings: CompanySettings | null,
  stations: StationDispatchInput[],
  isComplement: boolean,
  callbacks: {
    ctx?: DispatchContext;
    onStationStart?: (station: StationDispatchInput, index: number, total: number) => void;
    onStationDone?: (outcome: StationDispatchOutcome, station: StationDispatchInput) => Promise<void> | void;
    onStationError?: (station: StationDispatchInput, error: Error) => void;
  } = {},
): Promise<StationDispatchOutcome[]> {
  const validStations = stations.filter(s => s.items.length > 0);
  if (validStations.length === 0) return [];

  const config = callbacks.ctx?.config ?? getDirectPrintConfig();
  const forceBrowser = Boolean(callbacks.ctx?.forceBrowser);

  let bridgeAvailable = false;
  let bridgePrintUrl: string | null = null;
  let osPrinters: string[] = callbacks.ctx?.osPrinters ?? [];
  let osDefaultPrinter: string | null = callbacks.ctx?.osDefaultPrinter ?? null;

  if (!forceBrowser) {
    if (callbacks.ctx?.bridgeAvailable === true && callbacks.ctx.bridgePrintUrl) {
      bridgeAvailable = true;
      bridgePrintUrl = callbacks.ctx.bridgePrintUrl;
    } else if (callbacks.ctx?.bridgeAvailable !== false) {
      const probed = await probeLocalBridge(config.bridgeUrl, 500);
      if (probed.ok) {
        bridgeAvailable = true;
        bridgePrintUrl = probed.printUrl;
        if (osPrinters.length === 0) osPrinters = probed.printers;
        if (!osDefaultPrinter) osDefaultPrinter = probed.defaultPrinter;
      }
    }
  }

  const useBridge = !forceBrowser && (bridgeAvailable || Boolean(config.bridgeUrl));
  const qzAvailable =
    forceBrowser || useBridge
      ? false
      : callbacks.ctx?.qzAvailable === true
        ? true
        : callbacks.ctx?.qzAvailable === false
          ? false
          : await connectQzTray(800);

  if (qzAvailable) {
    if (osPrinters.length === 0) {
      osPrinters = await listOsPrinters();
    }
    if (!osDefaultPrinter) {
      osDefaultPrinter = await getOsDefaultPrinter();
    }
  }

  const sharedCtx: DispatchContext = {
    config,
    bridgeAvailable,
    bridgePrintUrl,
    qzAvailable,
    osPrinters,
    osDefaultPrinter,
    forceBrowser,
  };

  const outcomes: StationDispatchOutcome[] = [];

  for (let idx = 0; idx < validStations.length; idx++) {
    const station = validStations[idx];
    callbacks.onStationStart?.(station, idx, validStations.length);
    try {
      const outcome = await dispatchKitchenTicketToPrinter(
        order,
        settings,
        station,
        isComplement,
        sharedCtx,
      );
      outcomes.push(outcome);
      await callbacks.onStationDone?.(outcome, station);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      callbacks.onStationError?.(station, error);
    }
  }

  return outcomes;
}

/**
 * Legacy helper kept for compatibility — now dispatches each station individually
 * to its respective printer at 80mm instead of merging all stations into one print job.
 */
export function printAllKitchenTickets(
  order: Order,
  settings: CompanySettings | null,
  groups: { printerName: string; items: RoutedOrderItem[] }[],
  isComplement: boolean,
): Promise<StationDispatchOutcome[]> {
  return dispatchAllKitchenTickets(
    order,
    settings,
    groups.map(g => ({ key: g.printerName, printerName: g.printerName, items: g.items })),
    isComplement,
  );
}
