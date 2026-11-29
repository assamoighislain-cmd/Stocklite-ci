import type { CompanySettings, Order, OrderItem, Product, ProductFamily } from '../types';
import { printInIframe, wrapDocument } from './printEngine';

/* ═══════════════════════════════════════════════════════════════════════
   ROUTAGE ET IMPRESSION DES BONS DE COMMANDE PAR IMPRIMANTE (RESTAURANT)
   Bar · Cuisine · Pâtisserie — Envoi incrémental des nouveaux articles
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
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    font-family: 'Courier New', Courier, monospace;
    font-size: 13px;
    color: #000000;
    background: #ffffff !important;
    line-height: 1.35;
  }
  .ticket {
    width: 100%;
    background: #ffffff !important;
    padding: 3mm 2mm 6mm;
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
    margin: 7px 0;
  }
  .sep-dash {
    border: none;
    border-top: 1px dashed #000000;
    margin: 6px 0;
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
    padding: 5px 2px;
    vertical-align: top;
    border-bottom: 1px dotted #666666;
    background: #ffffff !important;
  }
  tr:last-child td {
    border-bottom: none;
  }
  .qty {
    width: 18%;
    text-align: center;
    font-weight: 900;
    font-size: 16px;
    white-space: nowrap;
  }
  .desc {
    width: 82%;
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

function renderSingleTicketBody(
  order: Order,
  settings: CompanySettings | null,
  printerName: string,
  routedItems: RoutedOrderItem[],
  isComplement: boolean,
): string {
  const nowStr = new Date().toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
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
            <th style="width:18%;text-align:center">Qté</th>
            <th style="width:82%">Article</th>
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

export function printKitchenTicketForPrinter(
  order: Order,
  settings: CompanySettings | null,
  printerName: string,
  routedItems: RoutedOrderItem[],
  isComplement: boolean,
): void {
  if (routedItems.length === 0) return;
  const body = renderSingleTicketBody(order, settings, printerName, routedItems, isComplement);
  const fullHtml = wrapDocument(body, {
    format: 'receipt',
    printOnly: true,
    title: `Bon ${printerName} — ${order.order_number}`,
    extraStyle: TICKET_CSS,
  });
  printInIframe(fullHtml);
}

export function printAllKitchenTickets(
  order: Order,
  settings: CompanySettings | null,
  groups: { printerName: string; items: RoutedOrderItem[] }[],
  isComplement: boolean,
): void {
  const validGroups = groups.filter(g => g.items.length > 0);
  if (validGroups.length === 0) return;
  const body = validGroups
    .map(g => renderSingleTicketBody(order, settings, g.printerName, g.items, isComplement))
    .join('\n');
  const fullHtml = wrapDocument(body, {
    format: 'receipt',
    printOnly: true,
    title: `Bons de commande — ${order.order_number}`,
    extraStyle: TICKET_CSS,
  });
  printInIframe(fullHtml);
}
