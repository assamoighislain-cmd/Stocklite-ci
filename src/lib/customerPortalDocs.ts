import { exportHtmlToPdf } from './pdf';
import type { CompanySettings, Customer, Invoice, InvoiceItem, Order, Payment } from '../types';
import { METHOD_LABELS, ORDER_STATUS_LABELS, STATUS_LABELS } from '../types';

function esc(str: string | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtMoney(n: number, currency: string): string {
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(n))} ${esc(currency)}`;
}

function fmtDate(d: string | null | undefined): string {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

const BASE_DOC_STYLE = `
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 24px;
      background: #ffffff !important;
      color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: 11px;
      line-height: 1.45;
    }
    .doc-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      padding-bottom: 14px;
      border-bottom: 1.5px solid #0f172a;
      margin-bottom: 16px;
    }
    .company-name { font-size: 16px; font-weight: 800; color: #0f172a; }
    .doc-title { font-size: 15px; font-weight: 800; text-align: right; text-transform: uppercase; letter-spacing: 0.04em; }
    .muted { color: #475569; font-size: 10.5px; }
    .meta-grid {
      display: flex;
      justify-content: space-between;
      gap: 20px;
      margin-bottom: 16px;
    }
    .meta-box {
      flex: 1;
      border: 1px solid #cbd5e1;
      background: #ffffff !important;
      padding: 10px 12px;
      border-radius: 4px;
    }
    .meta-label { font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin-bottom: 4px; }
    table {
      width: 100%;
      border-collapse: collapse;
      background: #ffffff !important;
      margin-top: 8px;
    }
    th {
      border-top: 1.5px solid #0f172a;
      border-bottom: 1.5px solid #0f172a;
      background: #ffffff !important;
      padding: 7px 8px;
      text-align: left;
      font-size: 9.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #0f172a;
    }
    td {
      border-bottom: 1px solid #e2e8f0;
      background: #ffffff !important;
      padding: 7px 8px;
      font-size: 10.5px;
      vertical-align: top;
    }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .totals {
      margin-top: 14px;
      margin-left: auto;
      width: 260px;
      border-top: 1.5px solid #0f172a;
      padding-top: 8px;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      padding: 3px 0;
      font-variant-numeric: tabular-nums;
    }
    .totals-final {
      border-top: 1px solid #cbd5e1;
      margin-top: 4px;
      padding-top: 6px;
      font-size: 12.5px;
      font-weight: 800;
    }
    .footer-note {
      margin-top: 24px;
      padding-top: 10px;
      border-top: 1px solid #cbd5e1;
      font-size: 9.5px;
      color: #64748b;
      text-align: center;
    }
  </style>
`;

function renderCompanyBlock(settings: CompanySettings | null, fallbackName?: string | null): string {
  const name = settings?.name || fallbackName || 'Entreprise';
  const lines = [
    settings?.address ? esc(settings.address) : '',
    settings?.city ? esc(settings.city) : '',
    settings?.phone ? `Tél : ${esc(settings.phone)}` : '',
    settings?.email ? esc(settings.email) : '',
    settings?.tax_id ? `NCC / RCCM : ${esc(settings.tax_id)}` : '',
  ].filter(Boolean);

  return `
    <div>
      <div class="company-name">${esc(name)}</div>
      ${lines.map(l => `<div class="muted">${l}</div>`).join('')}
    </div>
  `;
}

function renderCustomerBlock(customer: Customer): string {
  const lines = [
    customer.code ? `Code : ${esc(customer.code)}` : '',
    customer.ncc ? `NCC : ${esc(customer.ncc)}` : '',
    customer.phone ? `Tél : ${esc(customer.phone)}` : '',
    customer.email ? esc(customer.email) : '',
    [customer.address, customer.city].filter(Boolean).map(esc).join(', '),
  ].filter(Boolean);

  return `
    <div class="meta-box">
      <div class="meta-label">Client</div>
      <div style="font-weight:700;font-size:12px;">${esc(customer.name)}</div>
      ${lines.map(l => `<div class="muted">${l}</div>`).join('')}
    </div>
  `;
}

export async function exportPortalOrderPdf(params: {
  order: Order;
  customer: Customer;
  settings: CompanySettings | null;
  tenantName?: string | null;
  currency: string;
}) {
  const { order, customer, settings, tenantName, currency } = params;
  const items = order.items ?? [];

  const html = `
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body {
        font-family: 'Courier New', Courier, monospace;
        font-size: 12px;
        color: #000000;
        background: #ffffff !important;
        line-height: 1.35;
      }
      .company { text-align: center; font-weight: 900; font-size: 14.5px; letter-spacing: 0.6px; text-transform: uppercase; color: #000000; }
      .sub { text-align: center; font-size: 10.5px; font-weight: 700; color: #111111; margin-top: 1px; }
      .title { text-align: center; font-weight: 900; font-size: 13.5px; letter-spacing: 1px; text-transform: uppercase; margin-top: 2px; color: #000000; }
      .meta { text-align: center; font-size: 11px; font-weight: 700; color: #111111; margin-top: 2px; }
      .customer { text-align: center; font-size: 12px; font-weight: 800; color: #000000; margin-top: 3px; }
      .sep { border: none; border-top: 1px dashed #000000; margin: 5px 0; }
      .sep-solid { border: none; border-top: 2px solid #000000; margin: 5px 0; }
      table { width: 100%; border-collapse: collapse; background: #ffffff !important; }
      td { padding: 2.5px 2px; vertical-align: top; font-size: 11.5px; font-weight: 700; background: #ffffff !important; color: #000000; }
      .items-header td { font-weight: 900; font-size: 10px; text-transform: uppercase; border-bottom: 1.5px solid #000000; padding-bottom: 3px; }
      .qty { width: 11%; text-align: center; }
      .desc { width: 45%; }
      .pu { width: 21%; text-align: right; white-space: nowrap; }
      .amt { width: 23%; text-align: right; white-space: nowrap; }
      .totals td { padding: 2px 2px; }
      .totals .lbl { text-align: left; }
      .totals .val { text-align: right; white-space: nowrap; }
      .totals .big { font-weight: 900; font-size: 14px; border-top: 1px solid #000000; padding-top: 4px; }
      .notes { font-size: 11px; color: #111111; }
      .footer { text-align: center; font-size: 10px; font-weight: 700; color: #222222; margin-top: 6px; }
    </style>

    <div class="company">${esc(settings?.name || tenantName || 'Stocklite')}</div>
    ${settings?.address ? `<div class="sub">${esc(settings.address)}${settings.city ? ', ' + esc(settings.city) : ''}</div>` : ''}
    ${settings?.phone ? `<div class="sub">Tél : ${esc(settings.phone)}</div>` : ''}

    <hr class="sep-solid" />

    <div class="title">Bon de commande</div>
    <div class="meta"><strong>${esc(order.order_number)}</strong> · ${fmtDate(order.date)}</div>
    <div class="meta">Statut : <strong>${esc(ORDER_STATUS_LABELS[order.status].toUpperCase())}</strong></div>
    <div class="customer">Client : ${esc(customer.name)}</div>
    ${order.contact_name ? `<div class="meta">Contact : ${esc(order.contact_name)}${order.contact_phone ? ' · ' + esc(order.contact_phone) : ''}</div>` : ''}

    <hr class="sep-solid" />

    <table>
      <tr class="items-header">
        <td class="qty">Qté</td>
        <td class="desc">Article</td>
        <td class="pu">P.U.</td>
        <td class="amt">Total</td>
      </tr>
      ${items.map(it => `
        <tr>
          <td class="qty">${esc(String(it.quantity))}</td>
          <td class="desc">${esc(it.description)}</td>
          <td class="pu">${esc(new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Number(it.unit_price) || 0).replace(/[\u202F\u00A0]/g, ' '))}</td>
          <td class="amt">${esc(new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Number(it.quantity) * Number(it.unit_price) || 0).replace(/[\u202F\u00A0]/g, ' '))}</td>
        </tr>
      `).join('')}
    </table>

    <hr class="sep" />

    <table class="totals">
      <tr><td class="lbl">Sous-total HT</td><td class="val">${fmtMoney(order.subtotal, currency)}</td></tr>
      ${order.tax_amount > 0 ? `<tr><td class="lbl">TVA (${order.tax_rate}%)</td><td class="val">${fmtMoney(order.tax_amount, currency)}</td></tr>` : ''}
      <tr><td class="lbl big">TOTAL TTC</td><td class="val big">${fmtMoney(order.total, currency)}</td></tr>
    </table>

    ${order.notes ? `<hr class="sep" /><p class="notes"><b>Notes :</b> ${esc(order.notes)}</p>` : ''}
    <hr class="sep" />
    <div class="footer">${esc(settings?.invoice_footer || settings?.name || tenantName || 'Stocklite')}</div>
  `;

  await exportHtmlToPdf(html, `${order.order_number}.pdf`, 'receipt');
}

export async function exportPortalInvoicePdf(params: {
  invoice: Invoice;
  items: InvoiceItem[];
  customer: Customer;
  settings: CompanySettings | null;
  tenantName?: string | null;
  currency: string;
}) {
  const { invoice, items, customer, settings, tenantName, currency } = params;
  const docLabel = invoice.is_credit_note
    ? 'Facture d\'avoir'
    : invoice.status === 'brouillon'
      ? 'Devis'
      : 'Facture';

  const html = `
    ${BASE_DOC_STYLE}
    <div class="doc-header">
      ${renderCompanyBlock(settings, tenantName)}
      <div>
        <div class="doc-title">${esc(docLabel)}</div>
        <div class="muted" style="text-align:right;margin-top:3px;">N° <strong>${esc(invoice.invoice_number)}</strong></div>
        <div class="muted" style="text-align:right;">Date : ${fmtDate(invoice.date)}</div>
        ${invoice.due_date ? `<div class="muted" style="text-align:right;">Échéance : ${fmtDate(invoice.due_date)}</div>` : ''}
        <div class="muted" style="text-align:right;">Statut : ${esc(STATUS_LABELS[invoice.status])}</div>
      </div>
    </div>

    <div class="meta-grid">
      ${renderCustomerBlock(customer)}
      <div class="meta-box">
        <div class="meta-label">Références</div>
        ${invoice.order_number ? `<div class="muted">Commande : ${esc(invoice.order_number)}</div>` : ''}
        ${invoice.fne_reference ? `<div class="muted">Réf. FNE : ${esc(invoice.fne_reference)}</div>` : ''}
        ${invoice.notes ? `<div class="muted" style="margin-top:4px;">${esc(invoice.notes)}</div>` : '<div class="muted">—</div>'}
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:40px;">#</th>
          <th>Désignation</th>
          <th class="num" style="width:75px;">Qté</th>
          <th class="num" style="width:105px;">Prix unitaire</th>
          <th class="num" style="width:80px;">Remise</th>
          <th class="num" style="width:115px;">Montant</th>
        </tr>
      </thead>
      <tbody>
        ${items.map((it, idx) => `
          <tr class="doc-row">
            <td>${idx + 1}</td>
            <td>${esc(it.description)}</td>
            <td class="num">${it.quantity}</td>
            <td class="num">${fmtMoney(it.unit_price, currency)}</td>
            <td class="num">${it.discount > 0 ? `${it.discount}%` : '—'}</td>
            <td class="num"><strong>${fmtMoney(it.total, currency)}</strong></td>
          </tr>
        `).join('')}
      </tbody>
    </table>

    <div class="totals">
      <div class="totals-row"><span>Sous-total</span><span>${fmtMoney(invoice.subtotal, currency)}</span></div>
      ${invoice.remise > 0 ? `<div class="totals-row"><span>Remise</span><span>-${fmtMoney(invoice.remise, currency)}</span></div>` : ''}
      ${invoice.tax_amount > 0 ? `<div class="totals-row"><span>TVA (${invoice.tax_rate}%)</span><span>${fmtMoney(invoice.tax_amount, currency)}</span></div>` : ''}
      <div class="totals-row totals-final"><span>Total TTC</span><span>${fmtMoney(invoice.total, currency)}</span></div>
      <div class="totals-row"><span>Montant réglé</span><span>${fmtMoney(invoice.amount_paid, currency)}</span></div>
      <div class="totals-row" style="font-weight:700;"><span>Reste à payer</span><span>${fmtMoney(invoice.balance_due, currency)}</span></div>
    </div>

    <div class="footer-note">
      ${esc(settings?.invoice_footer || `Document émis par ${settings?.name || tenantName || 'Stocklite'}`)}
    </div>
  `;

  await exportHtmlToPdf(html, `${invoice.invoice_number}.pdf`, 'a4');
}

export interface PortalStatementRow {
  date: string;
  ref: string;
  label: string;
  debit: number;
  credit: number;
  balance: number;
}

export async function exportPortalStatementPdf(params: {
  customer: Customer;
  rows: PortalStatementRow[];
  openingBalance: number;
  startDate: string;
  endDate: string;
  settings: CompanySettings | null;
  tenantName?: string | null;
  currency: string;
  payments?: Payment[];
}) {
  const { customer, rows, openingBalance, startDate, endDate, settings, tenantName, currency } = params;
  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
  const closingBalance = rows.length > 0 ? rows[rows.length - 1].balance : openingBalance;

  const html = `
    ${BASE_DOC_STYLE}
    <div class="doc-header">
      ${renderCompanyBlock(settings, tenantName)}
      <div>
        <div class="doc-title">Relevé de Compte Client</div>
        <div class="muted" style="text-align:right;margin-top:3px;">Période du <strong>${fmtDate(startDate)}</strong> au <strong>${fmtDate(endDate)}</strong></div>
        <div class="muted" style="text-align:right;">Édité le ${fmtDate(new Date().toISOString())}</div>
      </div>
    </div>

    <div class="meta-grid">
      ${renderCustomerBlock(customer)}
      <div class="meta-box">
        <div class="meta-label">Synthèse de la période</div>
        <div class="totals-row"><span>Solde initial :</span><strong>${fmtMoney(openingBalance, currency)}</strong></div>
        <div class="totals-row"><span>Total facturé (Débit) :</span><span>${fmtMoney(totalDebit, currency)}</span></div>
        <div class="totals-row"><span>Total réglé (Crédit) :</span><span>${fmtMoney(totalCredit, currency)}</span></div>
        <div class="totals-row" style="border-top:1px solid #cbd5e1;margin-top:4px;padding-top:4px;font-weight:800;">
          <span>Solde final dû :</span><span>${fmtMoney(closingBalance, currency)}</span>
        </div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:82px;">Date</th>
          <th style="width:110px;">Référence</th>
          <th>Libellé</th>
          <th class="num" style="width:105px;">Débit</th>
          <th class="num" style="width:105px;">Crédit</th>
          <th class="num" style="width:115px;">Solde progressif</th>
        </tr>
      </thead>
      <tbody>
        <tr class="doc-row">
          <td>${fmtDate(startDate)}</td>
          <td>—</td>
          <td><strong>Report à nouveau (Solde antérieur)</strong></td>
          <td class="num">—</td>
          <td class="num">—</td>
          <td class="num"><strong>${fmtMoney(openingBalance, currency)}</strong></td>
        </tr>
        ${rows.map(r => `
          <tr class="doc-row">
            <td>${fmtDate(r.date)}</td>
            <td>${esc(r.ref)}</td>
            <td>${esc(r.label)}</td>
            <td class="num">${r.debit > 0 ? fmtMoney(r.debit, currency) : '—'}</td>
            <td class="num">${r.credit > 0 ? fmtMoney(r.credit, currency) : '—'}</td>
            <td class="num"><strong>${fmtMoney(r.balance, currency)}</strong></td>
          </tr>
        `).join('')}
      </tbody>
    </table>

    <div class="footer-note">
      Relevé de compte édité depuis l'Espace Client · ${esc(settings?.name || tenantName || 'Stocklite')}
    </div>
  `;

  const safeCode = (customer.code || customer.name).replace(/[^a-zA-Z0-9_-]+/g, '_');
  await exportHtmlToPdf(html, `Releve_${safeCode}_${endDate}.pdf`, 'a4');
}

export { METHOD_LABELS };
