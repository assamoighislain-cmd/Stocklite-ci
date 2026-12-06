import type { CompanySettings, Order, Product } from '../types';
import { ORDER_STATUS_LABELS } from '../types';

/* ═══════════════════════════════════════════════════════════════════════
   MOTEUR DE MISE EN PAGE POS 80mm (HTML/CSS THERMIQUE + ESC/POS 48 COL.)
   - Largeur papier : 80 mm (zone imprimable sécurisée : 72 mm / 576 dots)
   - Format thermique POS monochrome pur (#000000 sur #ffffff)
   - Double sortie synchronisée depuis un seul modèle déclaratif :
       1. HTML/CSS POS 80mm (impression navigateur, QZ Tray pixel, PDF 80mm)
       2. ESC/POS natif 48 colonnes CP858 + coupe automatique (QZ Tray RAW)
   ═══════════════════════════════════════════════════════════════════════ */

export const POS_80MM_PAPER_WIDTH_MM = 80;
export const POS_80MM_PRINTABLE_WIDTH_MM = 72;
export const POS_80MM_ESC_COLS = 48;

export interface Pos80mmMetaLine {
  label?: string;
  value: string;
  bold?: boolean;
}

export interface Pos80mmItemRow {
  reference?: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  total: string;
}

export interface Pos80mmTotalRow {
  label: string;
  value: string;
  emphasis?: boolean;
}

export interface Pos80mmDocument {
  title: string;
  company: {
    name: string;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
    taxId?: string | null;
  };
  docType: string;
  docNumber: string;
  dateTime: string;
  statusBadge?: string | null;
  metaLines?: Pos80mmMetaLine[];
  items: Pos80mmItemRow[];
  summaryLeft?: string | null;
  summaryRight?: string | null;
  totals: Pos80mmTotalRow[];
  currency: string;
  notes?: string | null;
  footerLines?: string[];
}

export interface Pos80mmRenderedBundle {
  doc: Pos80mmDocument;
  html: string;
  escposBase64: string;
  jobName: string;
}

function escHtml(str: string | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtAmount(n: number | string | null | undefined): string {
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
    .format(Number(n) || 0)
    .replace(/[\u202F\u00A0]/g, ' ');
}

function fmtQty(n: number | string | null | undefined): string {
  const num = Number(n) || 0;
  if (Number.isInteger(num)) return String(num);
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
    .format(num)
    .replace(/[\u202F\u00A0]/g, ' ');
}

function formatOrderDateTime(order: Order): string {
  const raw = order.created_at || order.date;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return new Date(order.date).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }
  const hasTime = typeof raw === 'string' && raw.includes('T');
  return hasTime
    ? parsed.toLocaleString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : parsed.toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
}

/* ── CSS Moteur de mise en page POS 80mm ─────────────────────────────── */

const POS_80MM_ENGINE_CSS = `
  @page {
    size: 80mm 200mm;
    margin: 0;
  }
  * {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }
  html, body {
    width: 80mm;
    max-width: 80mm;
    margin: 0;
    padding: 0;
    background: #ffffff !important;
    color: #000000 !important;
    font-family: 'Courier New', 'Liberation Mono', Consolas, monospace;
    font-size: 12px;
    line-height: 1.32;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .pos80-sheet {
    width: 80mm;
    max-width: 80mm;
    margin: 0;
    padding: 2.5mm 4mm 6mm;
    background: #ffffff !important;
    color: #000000 !important;
  }
  .pos80-header {
    text-align: center;
    padding-bottom: 3px;
  }
  .pos80-company {
    font-size: 16.5px;
    font-weight: 900;
    letter-spacing: 0.8px;
    text-transform: uppercase;
    line-height: 1.2;
    color: #000000;
    overflow-wrap: anywhere;
  }
  .pos80-company-sub {
    font-size: 10.5px;
    font-weight: 700;
    color: #000000;
    margin-top: 1px;
    overflow-wrap: anywhere;
  }
  .pos80-sep-solid {
    border: none;
    border-top: 2px solid #000000;
    margin: 5px 0;
  }
  .pos80-sep-dash {
    border: none;
    border-top: 1px dashed #000000;
    margin: 5px 0;
  }
  .pos80-doc-title {
    text-align: center;
    font-size: 14px;
    font-weight: 900;
    letter-spacing: 1.4px;
    text-transform: uppercase;
    padding: 1px 0;
    color: #000000;
  }
  .pos80-doc-number {
    text-align: center;
    font-size: 12.5px;
    font-weight: 900;
    color: #000000;
    margin-top: 1px;
  }
  .pos80-doc-date {
    text-align: center;
    font-size: 10.5px;
    font-weight: 700;
    color: #000000;
    margin-top: 1px;
  }
  .pos80-status-badge {
    border: 1.5px solid #000000;
    padding: 2.5px 4px;
    margin: 5px 0 3px;
    text-align: center;
    font-size: 11px;
    font-weight: 900;
    letter-spacing: 0.7px;
    text-transform: uppercase;
    color: #000000;
    background: #ffffff !important;
  }
  .pos80-meta {
    text-align: center;
    font-size: 11px;
    font-weight: 700;
    color: #000000;
    margin-top: 2px;
    overflow-wrap: anywhere;
  }
  .pos80-meta.bold {
    font-size: 12px;
    font-weight: 900;
  }
  .pos80-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    background: #ffffff !important;
  }
  .pos80-table td,
  .pos80-table th {
    padding: 2.5px 1.5px;
    vertical-align: top;
    font-size: 11px;
    font-weight: 700;
    color: #000000;
    background: #ffffff !important;
  }
  .pos80-table thead th {
    font-size: 10px;
    font-weight: 900;
    text-transform: uppercase;
    border-bottom: 1.5px solid #000000;
    padding-bottom: 3px;
  }
  .pos80-table tbody tr {
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .pos80-col-desc {
    width: 44%;
    text-align: left;
    overflow-wrap: anywhere;
    word-break: break-word;
  }
  .pos80-col-qty {
    width: 11%;
    text-align: center;
    white-space: nowrap;
  }
  .pos80-col-pu {
    width: 21%;
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .pos80-col-tot {
    width: 24%;
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .pos80-ref {
    font-size: 9.5px;
    font-weight: 700;
    color: #222222;
  }
  .pos80-summary {
    display: flex;
    justify-content: space-between;
    font-size: 10.5px;
    font-weight: 800;
    margin-top: 4px;
    padding-top: 3px;
    border-top: 1px dotted #000000;
  }
  .pos80-totals {
    width: 100%;
    border-collapse: collapse;
    margin-top: 2px;
  }
  .pos80-totals td {
    padding: 2px 1.5px;
    font-size: 11.5px;
    font-weight: 700;
    color: #000000;
    background: #ffffff !important;
  }
  .pos80-totals .lbl {
    text-align: left;
  }
  .pos80-totals .val {
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .pos80-totals .emphasis td {
    font-size: 15.5px;
    font-weight: 900;
    border-top: 1.5px solid #000000;
    padding-top: 4px;
    padding-bottom: 2px;
  }
  .pos80-notes {
    border: 1px dashed #000000;
    padding: 4px 5px;
    margin-top: 5px;
    font-size: 10.5px;
    font-weight: 700;
    color: #000000;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .pos80-footer {
    text-align: center;
    font-size: 10px;
    font-weight: 700;
    color: #000000;
    margin-top: 4px;
    line-height: 1.45;
  }
  @media print {
    html, body {
      width: 80mm !important;
      max-width: 80mm !important;
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
    }
    .pos80-sheet {
      width: 80mm !important;
      max-width: 80mm !important;
      margin: 0 !important;
      padding: 2.5mm 4mm 6mm !important;
    }
  }
`;

/**
 * Renders a Pos80mmDocument into a standalone POS 80mm HTML/CSS thermal document
 * with exact 72mm printable safe zone centered inside an 80mm roll.
 */
export function renderPos80mmHtml(doc: Pos80mmDocument): string {
  const companyLines = [
    doc.company.address ? `<div class="pos80-company-sub">${escHtml(doc.company.address)}</div>` : '',
    doc.company.phone ? `<div class="pos80-company-sub">Tél : ${escHtml(doc.company.phone)}</div>` : '',
    doc.company.email ? `<div class="pos80-company-sub">${escHtml(doc.company.email)}</div>` : '',
    doc.company.taxId ? `<div class="pos80-company-sub">NCC / NIF : ${escHtml(doc.company.taxId)}</div>` : '',
  ]
    .filter(Boolean)
    .join('\n      ');

  const metaHtml = (doc.metaLines ?? [])
    .map(m => {
      const text = m.label ? `${escHtml(m.label)} : ${escHtml(m.value)}` : escHtml(m.value);
      return `<div class="pos80-meta${m.bold ? ' bold' : ''}">${text}</div>`;
    })
    .join('\n    ');

  const itemsHtml = doc.items
    .map(item => {
      const refHtml = item.reference ? `<span class="pos80-ref">[${escHtml(item.reference)}]</span> ` : '';
      return `<tr>
          <td class="pos80-col-desc">${refHtml}${escHtml(item.description)}</td>
          <td class="pos80-col-qty">${escHtml(item.quantity)}</td>
          <td class="pos80-col-pu">${escHtml(item.unitPrice)}</td>
          <td class="pos80-col-tot">${escHtml(item.total)}</td>
        </tr>`;
    })
    .join('\n        ');

  const totalsHtml = doc.totals
    .map(
      row => `<tr${row.emphasis ? ' class="emphasis"' : ''}>
          <td class="lbl">${escHtml(row.label)}</td>
          <td class="val">${escHtml(row.value)}</td>
        </tr>`,
    )
    .join('\n        ');

  const footerHtml = (doc.footerLines ?? [])
    .filter(line => line.trim().length > 0)
    .map(line => `<div>${escHtml(line)}</div>`)
    .join('\n      ');

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(doc.title)}</title>
  <style>${POS_80MM_ENGINE_CSS}</style>
</head>
<body>
  <div class="pos80-sheet doc-page receipt">
    <div class="pos80-header">
      <div class="pos80-company">${escHtml(doc.company.name)}</div>
      ${companyLines}
    </div>

    <hr class="pos80-sep-solid" />

    <div class="pos80-doc-title">${escHtml(doc.docType)}</div>
    <div class="pos80-doc-number">${escHtml(doc.docNumber)}</div>
    <div class="pos80-doc-date">${escHtml(doc.dateTime)}</div>
    ${doc.statusBadge ? `<div class="pos80-status-badge">${escHtml(doc.statusBadge)}</div>` : ''}
    ${metaHtml}

    <hr class="pos80-sep-dash" />

    <table class="pos80-table">
      <thead>
        <tr>
          <th class="pos80-col-desc">Article</th>
          <th class="pos80-col-qty">Qté</th>
          <th class="pos80-col-pu">P.U.</th>
          <th class="pos80-col-tot">Total</th>
        </tr>
      </thead>
      <tbody>
        ${itemsHtml}
      </tbody>
    </table>

    ${
      doc.summaryLeft || doc.summaryRight
        ? `<div class="pos80-summary">
      <span>${escHtml(doc.summaryLeft ?? '')}</span>
      <span>${escHtml(doc.summaryRight ?? '')}</span>
    </div>`
        : ''
    }

    <hr class="pos80-sep-dash" />

    <table class="pos80-totals">
      <tbody>
        ${totalsHtml}
      </tbody>
    </table>

    ${doc.notes?.trim() ? `<div class="pos80-notes"><strong>Notes :</strong> ${escHtml(doc.notes.trim())}</div>` : ''}

    <hr class="pos80-sep-dash" />

    <div class="pos80-footer">
      ${footerHtml}
    </div>
  </div>
</body>
</html>`;
}

/* ── Compilateur ESC/POS POS 80mm (48 colonnes, Code Page 858) ──────── */

const CP858_TABLE: Record<string, number> = {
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

function sanitizeThermalText(input: string): string {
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
    .replace(/[\u00A0\u202F]/g, ' ');
}

function encodeCp858(text: string): number[] {
  const clean = sanitizeThermalText(text);
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
    } else if (ch === '\n') {
      bytes.push(0x0a);
    } else if (CP858_TABLE[ch] !== undefined) {
      bytes.push(CP858_TABLE[ch]);
    } else {
      const stripped = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const fallback = stripped.charCodeAt(0);
      bytes.push(fallback >= 0x20 && fallback <= 0x7e ? fallback : 0x20);
    }
  }
  return bytes;
}

function wrapCols(text: string, width: number): string[] {
  const words = sanitizeThermalText(text).trim().split(/\s+/).filter(Boolean);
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

function bytesToBase64(bytes: number[]): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Compiles a Pos80mmDocument into native 48-column ESC/POS binary commands
 * encoded in Base64 (CP858 accents, bold double-height title & totals, auto-cut).
 */
export function compilePos80mmEscPosBase64(doc: Pos80mmDocument): string {
  const COLS = POS_80MM_ESC_COLS;
  const out: number[] = [];
  const pushCmd = (...cmds: number[]) => out.push(...cmds);
  const pushLine = (txt = '') => {
    out.push(...encodeCp858(txt));
    out.push(0x0a);
  };
  const pushRow = (left: string, right: string) => {
    const cleanLeft = sanitizeThermalText(left);
    const cleanRight = sanitizeThermalText(right);
    const maxLeft = Math.max(8, COLS - cleanRight.length - 1);
    const leftLines = wrapCols(cleanLeft, maxLeft);
    for (let i = 0; i < leftLines.length - 1; i++) {
      pushLine(leftLines[i]);
    }
    const lastLeft = leftLines[leftLines.length - 1] ?? '';
    const gap = Math.max(1, COLS - lastLeft.length - cleanRight.length);
    pushLine(`${lastLeft}${' '.repeat(gap)}${cleanRight}`);
  };

  // Init + Code Page 858 (Euro + French accents)
  pushCmd(0x1b, 0x40);
  pushCmd(0x1b, 0x74, 0x13);

  // Header (centered)
  pushCmd(0x1b, 0x61, 0x01);
  pushCmd(0x1b, 0x45, 0x01);
  pushCmd(0x1d, 0x21, 0x01); // Double height
  for (const ln of wrapCols(doc.company.name.toUpperCase(), COLS)) {
    pushLine(ln);
  }
  pushCmd(0x1d, 0x21, 0x00);
  pushCmd(0x1b, 0x45, 0x00);

  if (doc.company.address) {
    for (const ln of wrapCols(doc.company.address, COLS)) pushLine(ln);
  }
  if (doc.company.phone) pushLine(`Tel : ${doc.company.phone}`);
  if (doc.company.email) pushLine(doc.company.email);
  if (doc.company.taxId) pushLine(`NCC / NIF : ${doc.company.taxId}`);

  pushCmd(0x1b, 0x61, 0x00);
  pushLine('='.repeat(COLS));

  // Document title & metadata (centered)
  pushCmd(0x1b, 0x61, 0x01);
  pushCmd(0x1b, 0x45, 0x01);
  pushLine(doc.docType.toUpperCase());
  pushLine(doc.docNumber);
  pushCmd(0x1b, 0x45, 0x00);
  pushLine(doc.dateTime);

  if (doc.statusBadge) {
    pushCmd(0x1b, 0x45, 0x01);
    pushLine(`[ ${doc.statusBadge.toUpperCase()} ]`);
    pushCmd(0x1b, 0x45, 0x00);
  }

  for (const m of doc.metaLines ?? []) {
    const line = m.label ? `${m.label} : ${m.value}` : m.value;
    if (m.bold) pushCmd(0x1b, 0x45, 0x01);
    for (const ln of wrapCols(line, COLS)) pushLine(ln);
    if (m.bold) pushCmd(0x1b, 0x45, 0x00);
  }

  // Items section (POS 80mm layout: description + indented qty x unitPrice / total)
  pushCmd(0x1b, 0x61, 0x00);
  pushLine('-'.repeat(COLS));
  pushCmd(0x1b, 0x45, 0x01);
  pushRow('ARTICLE', 'QTE x PU / TOTAL');
  pushCmd(0x1b, 0x45, 0x00);
  pushLine('-'.repeat(COLS));

  for (const item of doc.items) {
    const label = item.reference ? `[${item.reference}] ${item.description}` : item.description;
    for (const ln of wrapCols(label, COLS)) {
      pushLine(ln);
    }
    pushRow(`  ${item.quantity} x ${item.unitPrice}`, `${item.total} ${doc.currency}`);
  }

  if (doc.summaryLeft || doc.summaryRight) {
    pushLine('.'.repeat(COLS));
    pushCmd(0x1b, 0x45, 0x01);
    pushRow(doc.summaryLeft ?? '', doc.summaryRight ?? '');
    pushCmd(0x1b, 0x45, 0x00);
  }

  pushLine('-'.repeat(COLS));

  // Totals section
  for (const row of doc.totals) {
    if (row.emphasis) {
      pushCmd(0x1b, 0x45, 0x01);
      pushCmd(0x1d, 0x21, 0x01); // Double height
      pushRow(row.label, row.value);
      pushCmd(0x1d, 0x21, 0x00);
      pushCmd(0x1b, 0x45, 0x00);
    } else {
      pushRow(row.label, row.value);
    }
  }

  if (doc.notes?.trim()) {
    pushLine('-'.repeat(COLS));
    pushCmd(0x1b, 0x45, 0x01);
    pushLine('NOTES :');
    pushCmd(0x1b, 0x45, 0x00);
    for (const ln of wrapCols(doc.notes.trim(), COLS)) {
      pushLine(ln);
    }
  }

  pushLine('='.repeat(COLS));

  // Footer (centered)
  pushCmd(0x1b, 0x61, 0x01);
  for (const line of doc.footerLines ?? []) {
    if (!line.trim()) continue;
    for (const ln of wrapCols(line.trim(), COLS)) {
      pushLine(ln);
    }
  }

  // Feed 4 lines & partial cut (GS V 66 0)
  pushCmd(0x1b, 0x64, 0x04);
  pushCmd(0x1d, 0x56, 0x42, 0x00);

  return bytesToBase64(out);
}

/* ── Builder POS 80mm pour Détail Commande ("Bon 80mm") ──────────────── */

export function buildOrderPos80mmBundle(
  order: Order,
  settings: CompanySettings | null,
  products: Product[] = [],
): Pos80mmRenderedBundle {
  const currency = settings?.currency ?? 'FCFA';
  const items = order.items ?? [];
  const totalQty = items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);

  const metaLines: Pos80mmMetaLine[] = [];
  if (order.customer?.name) {
    metaLines.push({ label: 'Client', value: order.customer.name, bold: true });
  }
  if (order.commercial?.name) {
    metaLines.push({ label: 'Serveur / Comm.', value: order.commercial.name });
  }
  if (order.contact_name) {
    const contactVal = order.contact_phone
      ? `${order.contact_name} · ${order.contact_phone}`
      : order.contact_name;
    metaLines.push({ label: 'Contact', value: contactVal });
  }

  const totals: Pos80mmTotalRow[] = [
    { label: 'Sous-total HT', value: `${fmtAmount(order.subtotal)} ${currency}` },
  ];
  if (order.tax_rate > 0) {
    totals.push({
      label: `TVA (${order.tax_rate}%)`,
      value: `${fmtAmount(order.tax_amount)} ${currency}`,
    });
  }
  totals.push({
    label: 'TOTAL TTC',
    value: `${fmtAmount(order.total)} ${currency}`,
    emphasis: true,
  });

  const companyAddress = settings?.address
    ? `${settings.address}${settings.city ? ', ' + settings.city : ''}`
    : settings?.city || null;

  const doc: Pos80mmDocument = {
    title: `Bon 80mm ${order.order_number}`,
    company: {
      name: settings?.name ?? 'MON ENTREPRISE',
      address: companyAddress,
      phone: settings?.phone || null,
      email: settings?.email || null,
      taxId: settings?.tax_id || null,
    },
    docType: 'Bon de commande',
    docNumber: order.order_number,
    dateTime: formatOrderDateTime(order),
    statusBadge: `Statut : ${ORDER_STATUS_LABELS[order.status]}`,
    metaLines,
    items: items.map(i => {
      const prod = i.product_id ? products.find(p => p.id === i.product_id) : undefined;
      return {
        reference: prod?.reference || null,
        description: i.description,
        quantity: fmtQty(i.quantity),
        unitPrice: fmtAmount(i.unit_price),
        total: fmtAmount(i.total),
      };
    }),
    summaryLeft: `Articles : ${items.length}`,
    summaryRight: `Total qté : ${fmtQty(totalQty)}`,
    totals,
    currency,
    notes: order.notes || null,
    footerLines: [
      settings?.invoice_footer || 'Merci pour votre commande !',
      '— Bon de commande POS 80mm —',
    ],
  };

  return {
    doc,
    html: renderPos80mmHtml(doc),
    escposBase64: compilePos80mmEscPosBase64(doc),
    jobName: `Bon POS 80mm ${order.order_number}`,
  };
}
