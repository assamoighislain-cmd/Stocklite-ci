import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowLeft,
  Receipt,
  CheckCircle2,
  Loader2,
  Printer,
  Plus,
  FileDown,
  Clock,
  LockOpen,
  AlertTriangle,
  X,
} from 'lucide-react';
import type {
  Caisse,
  Order,
  PaymentMethod,
  PosSale,
  ProductFamily,
  Product,
  CompanySettings,
  SalesLocation,
} from '../types';
import { ORDER_STATUS_LABELS } from '../types';
import type { Route } from '../App';
import type { CaisseWithUser } from '../hooks/useCaisses';
import type { TenderInput } from '../hooks/usePosSales';
import { exportHtmlToPdf } from '../lib/pdf';
import { printInIframe, wrapDocument } from '../lib/printEngine';
import { resolveItemRouting } from '../lib/orderKitchenPrint';
import { KitchenDispatchModal } from './KitchenDispatchModal';
import {
  ConvertOrderToReceiptModal,
  OpenCaisseQuickModal,
  buildOrderCashReceiptHtml,
} from './ConvertOrderToReceiptModal';

interface OrderDetailProps {
  orderId: string;
  fetchOne: (id: string) => Promise<Order | null>;
  onNavigate: (r: Route) => void;
  onValidate?: (id: string, caisseOverride?: Caisse) => Promise<PosSale | null>;
  onConvertToReceipt?: (
    orderId: string,
    payload: { caisse_id: string; tenders: TenderInput[]; notes?: string },
  ) => Promise<PosSale | null>;
  onUpdateSalePaymentMethod?: (saleId: string, method: PaymentMethod, reference?: string) => Promise<void>;
  canValidate: boolean;
  families: ProductFamily[];
  products: Product[];
  settings: CompanySettings | null;
  onMarkItemsPrinted?: (itemIds: string[]) => Promise<void>;
  activeCaisse: Caisse | null;
  openCaisses: CaisseWithUser[];
  onOpenCaisse: (input: { opening_amount?: number; notes?: string; location_id?: string | null }) => Promise<Caisse>;
  locations: SalesLocation[];
  activeLocationId: string | null;
  posSales?: PosSale[];
}

function fmt(n: number) {
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
    .format(n)
    .replace(/[\u202F\u00A0]/g, ' ');
}

function esc(str: string | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const STATUS_STYLES: Record<string, string> = {
  brouillon: 'bg-gray-100 text-gray-600 ring-gray-200',
  validee: 'bg-blue-50 text-blue-700 ring-blue-200',
  convertie: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  annulee: 'bg-red-50 text-red-600 ring-red-200',
};

// ── Customer receipt copy (pure white background, 80mm thermal) ──
function buildOrderCustomerTicketBody(order: Order, settings: CompanySettings | null): string {
  const date = new Date(order.date).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const cur = settings?.currency ?? 'FCFA';

  const itemsHtml = (order.items ?? [])
    .map(
      i => `
      <tr>
        <td class="qty">${i.quantity}</td>
        <td class="desc">${esc(i.description)}</td>
        <td class="amt">${fmt(i.total)}</td>
      </tr>
    `,
    )
    .join('');

  return `
    <div class="company">${esc(settings?.name ?? '')}</div>
    <div class="title">Bon de commande (Client)</div>
    <div class="meta"><strong>${esc(ORDER_STATUS_LABELS[order.status].toUpperCase())}</strong></div>
    <div class="meta">${esc(order.order_number)} · ${esc(date)}</div>
    ${order.customer ? `<div class="customer">${esc(order.customer.name)}</div>` : ''}
    ${order.commercial ? `<div class="meta">Serveur : ${esc(order.commercial.name)}</div>` : ''}

    <hr class="sep-solid" />

    <table>
      <tr class="items-header">
        <td class="qty">Qté</td>
        <td class="desc">Article</td>
        <td class="amt">Total (${esc(cur)})</td>
      </tr>
      ${itemsHtml}
    </table>

    <hr class="sep" />

    <table class="totals">
      <tr><td class="label">Sous-total HT</td><td class="val"><span class="amt-num">${esc(fmt(order.subtotal))}</span><span class="amt-cur">${esc(cur)}</span></td></tr>
      ${order.tax_rate > 0 ? `<tr><td class="label">TVA (${esc(String(order.tax_rate))}%)</td><td class="val"><span class="amt-num">${esc(fmt(order.tax_amount))}</span><span class="amt-cur">${esc(cur)}</span></td></tr>` : ''}
      <tr><td class="label big">Total TTC</td><td class="val big"><span class="amt-num">${esc(fmt(order.total))}</span><span class="amt-cur">${esc(cur)}</span></td></tr>
    </table>

    ${order.notes ? `<hr class="sep"><p class="notes"><b>Notes :</b> ${esc(order.notes)}</p>` : ''}
    <div class="footer">${esc(settings?.name ?? '')}</div>
  `;
}

const CUSTOMER_TICKET_CSS = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { font-family: 'Courier New', monospace; font-size: 12px; color: #000000; background: #ffffff !important; }
  .company { text-align: center; font-weight: 900; font-size: 14px; color: #000000; }
  .title   { text-align: center; font-weight: 700; font-size: 12.5px; letter-spacing: 0.8px; text-transform: uppercase; margin-top: 4px; color: #000000; }
  .meta    { text-align: center; font-size: 11px; color: #222222; margin-top: 2px; }
  .customer{ font-size: 12.5px; text-align: center; font-weight: 800; color: #000000; margin-top: 3px; }
  .sep       { border: none; border-top: 1px dashed #333333; margin: 5px 0; }
  .sep-solid { border: none; border-top: 2px solid #000000; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; background: #ffffff !important; }
  td { padding: 3px 2px; vertical-align: top; font-size: 12px; background: #ffffff !important; color: #000000; }
  .items-header td { font-weight: 700; font-size: 10px; text-transform: uppercase; border-bottom: 1.5px solid #000000; padding-bottom: 3px; }
  .qty  { width: 12%; text-align: center; font-weight: 700; }
  .desc { width: 56%; }
  .amt  { width: 32%; text-align: right; white-space: nowrap; }
  .totals { margin-top: 5px; }
  .totals td { padding: 2px 2px; }
  .totals .label { text-align: left; }
  .totals .val   { text-align: right; font-weight: 700; white-space: nowrap; }
  .totals .big   { font-weight: 900; font-size: 13.5px; }
  .amt-num { display: inline-block; }
  .amt-cur { display: inline-block; margin-left: 4px; font-size: 10.5px; }
  .notes { font-size: 11px; color: #222222; }
  .footer { text-align: center; font-size: 10px; color: #444444; margin-top: 8px; }
`;

// ── Standalone pure-white A4 HTML document (hex-only CSS for html2canvas compatibility) ──
function buildOrderA4Html(order: Order, settings: CompanySettings | null): string {
  const date = new Date(order.date).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const cur = settings?.currency ?? 'FCFA';
  const moneyHtml = (n: number) =>
    `<span class="amt-num">${esc(fmt(n))}</span><span class="amt-cur">${esc(cur)}</span>`;

  const c = order.customer;
  const rowsHtml = (order.items ?? [])
    .map(
      (item, idx) => `
      <tr class="doc-row">
        <td class="col-idx">${idx + 1}</td>
        <td class="col-desc">${esc(item.description)}</td>
        <td class="col-qty">${esc(String(item.quantity))}</td>
        <td class="col-num">${moneyHtml(item.unit_price)}</td>
        <td class="col-num col-total">${moneyHtml(item.total)}</td>
      </tr>`,
    )
    .join('');

  const logoHtml = settings?.logo_url
    ? `<img src="${esc(settings.logo_url)}" alt="Logo" class="logo" crossorigin="anonymous" />`
    : '';

  const customerBlock = `
    <div class="info-box doc-section">
      <div class="box-label">Client / Table</div>
      <div class="box-title">${esc(c?.name ?? '—')}</div>
      ${c?.address ? `<div class="box-line">${esc(c.address)}</div>` : ''}
      ${c?.city ? `<div class="box-line">${esc(c.city)}</div>` : ''}
      ${c?.phone ? `<div class="box-line">Tél : ${esc(c.phone)}</div>` : ''}
      ${order.commercial?.name ? `<div class="box-line" style="margin-top:6px;"><strong>Serveur / Commercial :</strong> ${esc(order.commercial.name)}</div>` : ''}
      ${
        order.contact_name
          ? `<div class="contact-sub">
              <div class="box-sublabel">Interlocuteur</div>
              <div class="box-subtitle">${esc(order.contact_name)}</div>
              ${order.contact_email ? `<div class="box-line">${esc(order.contact_email)}</div>` : ''}
              ${order.contact_phone ? `<div class="box-line">Tél : ${esc(order.contact_phone)}</div>` : ''}
            </div>`
          : ''
      }
    </div>
  `;

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8" />
<title>Bon de commande ${esc(order.order_number)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    background: #ffffff !important;
    color: #0f172a;
    font-family: -apple-system, 'Segoe UI', Arial, sans-serif;
    font-size: 12px;
    line-height: 1.45;
  }
  .a4-wrap {
    width: 100%;
    background: #ffffff;
    padding: 18px 20px 24px;
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 20px;
    border-bottom: 2px solid #0f172a;
    padding-bottom: 16px;
    margin-bottom: 20px;
  }
  .company-left {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    max-width: 60%;
  }
  .logo {
    width: 56px;
    height: 56px;
    object-fit: contain;
    flex-shrink: 0;
  }
  .company-name {
    font-size: 20px;
    font-weight: 800;
    color: #0f172a;
    margin-bottom: 4px;
  }
  .company-line {
    font-size: 11.5px;
    color: #475569;
  }
  .company-tax {
    font-size: 11px;
    color: #64748b;
    margin-top: 2px;
  }
  .doc-right {
    text-align: right;
  }
  .doc-badge {
    display: inline-block;
    border: 1.5px solid #0f172a;
    background: #ffffff;
    padding: 9px 16px;
    text-align: center;
  }
  .doc-badge-title {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 1.4px;
    text-transform: uppercase;
    color: #334155;
    margin-bottom: 3px;
  }
  .doc-badge-num {
    font-family: 'Courier New', Courier, monospace;
    font-size: 17px;
    font-weight: 800;
    color: #0f172a;
  }
  .doc-meta {
    margin-top: 10px;
    font-size: 11.5px;
    color: #475569;
  }
  .doc-meta div { margin-top: 2px; }
  .doc-meta strong { color: #0f172a; font-weight: 600; }
  .info-box {
    border: 1px solid #cbd5e1;
    background: #ffffff;
    padding: 12px 14px;
    max-width: 310px;
    margin-bottom: 20px;
  }
  .box-label {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.9px;
    color: #64748b;
    margin-bottom: 4px;
  }
  .box-title {
    font-size: 13.5px;
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 2px;
  }
  .box-line {
    font-size: 11.5px;
    color: #475569;
  }
  .contact-sub {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid #e2e8f0;
  }
  .box-sublabel {
    font-size: 9.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.8px;
    color: #94a3b8;
    margin-bottom: 2px;
  }
  .box-subtitle {
    font-size: 12px;
    font-weight: 600;
    color: #1e293b;
  }
  table.items {
    width: 100%;
    border-collapse: collapse;
    background: #ffffff;
    margin-bottom: 20px;
  }
  table.items thead tr {
    border-top: 2px solid #0f172a;
    border-bottom: 2px solid #0f172a;
    background: #ffffff;
  }
  table.items th {
    padding: 8px 6px;
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.7px;
    color: #334155;
    text-align: left;
    background: #ffffff;
  }
  table.items th.th-right { text-align: right; }
  table.items tbody tr {
    border-bottom: 1px solid #e2e8f0;
    background: #ffffff;
  }
  table.items td {
    padding: 8px 6px;
    vertical-align: top;
    font-size: 12px;
    color: #1e293b;
    background: #ffffff;
  }
  .col-idx { width: 28px; color: #64748b; font-size: 11px; }
  .col-desc { font-weight: 500; color: #0f172a; }
  .col-qty { width: 58px; text-align: right; font-variant-numeric: tabular-nums; }
  .col-num { width: 120px; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .col-total { font-weight: 700; color: #0f172a; }
  .amt-num { display: inline-block; }
  .amt-cur { display: inline-block; margin-left: 5px; font-size: 10.5px; color: #475569; font-weight: 600; }
  .totals-row {
    display: flex;
    justify-content: flex-end;
    margin-bottom: 20px;
  }
  .totals-box {
    width: 280px;
    background: #ffffff;
  }
  .tot-line {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding: 4px 0;
    font-size: 12px;
    color: #475569;
  }
  .tot-line .tot-val {
    font-weight: 600;
    color: #0f172a;
    white-space: nowrap;
  }
  .tot-grand {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    border-top: 2px solid #0f172a;
    margin-top: 6px;
    padding-top: 8px;
    font-size: 14px;
    font-weight: 800;
    color: #0f172a;
  }
  .tot-grand .amt-cur {
    font-size: 12px;
    color: #0f172a;
    font-weight: 700;
  }
  .notes-box {
    border: 1px solid #cbd5e1;
    background: #ffffff;
    padding: 10px 14px;
    margin-bottom: 18px;
  }
  .notes-text {
    font-size: 11.5px;
    color: #334155;
    white-space: pre-line;
  }
  .footer {
    border-top: 1px solid #e2e8f0;
    padding-top: 10px;
    text-align: center;
    font-size: 10.5px;
    color: #64748b;
  }
</style>
</head>
<body>
  <div class="a4-wrap">
    <div class="header">
      <div class="company-left">
        ${logoHtml}
        <div>
          <div class="company-name">${esc(settings?.name ?? 'Mon Entreprise')}</div>
          ${settings?.address ? `<div class="company-line">${esc(settings.address)}</div>` : ''}
          ${settings?.city ? `<div class="company-line">${esc(settings.city)}</div>` : ''}
          ${settings?.phone ? `<div class="company-line">Tél : ${esc(settings.phone)}</div>` : ''}
          ${settings?.email ? `<div class="company-line">${esc(settings.email)}</div>` : ''}
          ${settings?.tax_id ? `<div class="company-tax">NIF / NCC : ${esc(settings.tax_id)}</div>` : ''}
        </div>
      </div>
      <div class="doc-right">
        <div class="doc-badge">
          <div class="doc-badge-title">BON DE COMMANDE</div>
          <div class="doc-badge-num">${esc(order.order_number)}</div>
        </div>
        <div class="doc-meta">
          <div><strong>Date :</strong> ${esc(date)}</div>
          <div><strong>Statut :</strong> ${esc(ORDER_STATUS_LABELS[order.status])}</div>
        </div>
      </div>
    </div>

    ${customerBlock}

    <table class="items">
      <thead>
        <tr>
          <th style="width:28px;">#</th>
          <th>Désignation</th>
          <th class="th-right" style="width:58px;">Qté</th>
          <th class="th-right" style="width:120px;">Prix U.</th>
          <th class="th-right" style="width:120px;">Total</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div class="totals-row doc-section">
      <div class="totals-box">
        <div class="tot-line">
          <span>Sous-total HT</span>
          <span class="tot-val">${moneyHtml(order.subtotal)}</span>
        </div>
        ${
          order.tax_rate > 0
            ? `<div class="tot-line">
                <span>TVA (${esc(String(order.tax_rate))}%)</span>
                <span class="tot-val">${moneyHtml(order.tax_amount)}</span>
              </div>`
            : ''
        }
        <div class="tot-grand">
          <span>TOTAL TTC</span>
          <span>${moneyHtml(order.total)}</span>
        </div>
      </div>
    </div>

    ${
      order.notes
        ? `<div class="notes-box doc-section">
            <div class="box-label">Notes</div>
            <div class="notes-text">${esc(order.notes)}</div>
          </div>`
        : ''
    }

    ${
      settings?.invoice_footer
        ? `<div class="footer">${esc(settings.invoice_footer)}</div>`
        : ''
    }
  </div>
</body>
</html>`;
}

export function OrderDetail({
  orderId,
  fetchOne,
  onNavigate,
  onValidate,
  onConvertToReceipt,
  onUpdateSalePaymentMethod,
  canValidate,
  families,
  products,
  settings,
  onMarkItemsPrinted,
  activeCaisse,
  openCaisses,
  onOpenCaisse,
  locations,
  activeLocationId,
  posSales = [],
}: OrderDetailProps) {
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [pdfSaving, setPdfSaving] = useState(false);
  const [receiptPdfSaving, setReceiptPdfSaving] = useState(false);
  const [ticketPdfSaving, setTicketPdfSaving] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dispatchMode, setDispatchMode] = useState<'new' | 'all' | null>(null);
  const [showCustomerTicketModal, setShowCustomerTicketModal] = useState(false);
  const [showConvertModal, setShowConvertModal] = useState(false);
  const [autoCreatedSale, setAutoCreatedSale] = useState<PosSale | null>(null);
  const [openCaissePrompt, setOpenCaissePrompt] = useState<{
    reason?: string;
    pendingAction?: 'validate' | 'convert';
  } | null>(null);

  const reloadOrder = useCallback(async () => {
    const o = await fetchOne(orderId);
    setOrder(o);
    setLoading(false);
  }, [orderId, fetchOne]);

  useEffect(() => {
    void reloadOrder();
  }, [reloadOrder]);

  const matchingOpenCaisses = useMemo(() => {
    if (!order) return openCaisses;
    const filtered = openCaisses.filter(
      c => !order.location_id || !c.location_id || c.location_id === order.location_id,
    );
    if (activeCaisse && !filtered.some(c => c.id === activeCaisse.id)) {
      return [activeCaisse as CaisseWithUser, ...filtered];
    }
    return filtered;
  }, [order, openCaisses, activeCaisse]);

  const hasOpenCaisse = Boolean(
    activeCaisse &&
      (!order?.location_id || !activeCaisse.location_id || activeCaisse.location_id === order.location_id),
  ) || matchingOpenCaisses.length > 0;

  const linkedCashReceipt = useMemo(() => {
    if (!order) return null;
    return (
      posSales.find(
        s =>
          (s.notes && s.notes.includes(order.order_number)) ||
          (order.notes && order.notes.includes(s.sale_number)),
      ) ?? null
    );
  }, [order, posSales]);

  async function handleValidate(caisseOverride?: Caisse) {
    if (!onValidate || !order) return;
    setActionError(null);
    if (!caisseOverride && !hasOpenCaisse) {
      setOpenCaissePrompt({
        reason: `Une caisse doit être ouverte avant de valider la commande ${order.order_number} (elle sera automatiquement convertie en reçu de caisse).`,
        pendingAction: 'validate',
      });
      return;
    }
    setActing(true);
    try {
      const sale = await onValidate(orderId, caisseOverride);
      await reloadOrder();
      if (sale) {
        setAutoCreatedSale(sale);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur lors de la validation de la commande.');
    } finally {
      setActing(false);
    }
  }

  function handleOpenConvertModal() {
    if (!order) return;
    setActionError(null);
    if (!hasOpenCaisse) {
      setOpenCaissePrompt({
        reason: `Ouvrez une caisse pour convertir la commande ${order.order_number} en reçu de caisse.`,
        pendingAction: 'convert',
      });
      return;
    }
    setShowConvertModal(true);
  }

  const customerTicketHtml = useMemo(() => {
    if (!order) return '';
    return wrapDocument(buildOrderCustomerTicketBody(order, settings), {
      format: 'receipt',
      printOnly: true,
      title: `Ticket client ${order.order_number}`,
      extraStyle: CUSTOMER_TICKET_CSS,
    });
  }, [order, settings]);

  function printCustomerCopy() {
    if (!order) return;
    setPdfError(null);
    setShowCustomerTicketModal(true);
  }

  async function exportCustomerTicketPdf() {
    if (!order || !customerTicketHtml) return;
    setTicketPdfSaving(true);
    setPdfError(null);
    try {
      await exportHtmlToPdf(customerTicketHtml, `ticket_client_${order.order_number}.pdf`, 'receipt');
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Erreur lors de la génération du PDF du ticket client.');
    } finally {
      setTicketPdfSaving(false);
    }
  }

  function triggerCustomerTicketPrint() {
    if (!customerTicketHtml) return;
    printInIframe(customerTicketHtml);
  }

  async function exportLinkedReceiptPdf(sale: PosSale) {
    if (!order) return;
    setReceiptPdfSaving(true);
    setPdfError(null);
    try {
      const html = buildOrderCashReceiptHtml(
        { ...sale, customer: sale.customer ?? order.customer },
        settings,
        products,
        order.order_number,
      );
      await exportHtmlToPdf(html, `recu_${sale.sale_number}.pdf`, 'receipt');
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Erreur lors de la génération du PDF du reçu.');
    } finally {
      setReceiptPdfSaving(false);
    }
  }

  function printLinkedReceipt(sale: PosSale) {
    if (!order) return;
    const html = buildOrderCashReceiptHtml(
      { ...sale, customer: sale.customer ?? order.customer },
      settings,
      products,
      order.order_number,
    );
    printInIframe(html);
  }

  async function handleMarkPrinted(itemIds: string[]) {
    if (onMarkItemsPrinted) {
      await onMarkItemsPrinted(itemIds);
    }
    await reloadOrder();
  }

  async function exportOrderPdf() {
    if (!order) return;
    setPdfSaving(true);
    setPdfError(null);
    try {
      const html = buildOrderA4Html(order, settings);
      await exportHtmlToPdf(html, `commande_${order.order_number}.pdf`, 'a4');
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Erreur lors de la génération du PDF A4.');
    } finally {
      setPdfSaving(false);
    }
  }

  const routedItems = useMemo(
    () => (order?.items ?? []).map(it => resolveItemRouting(it, products, families)),
    [order, products, families],
  );

  if (loading) return <div className="h-64 animate-pulse rounded-xl bg-gray-100/40" />;
  if (!order) {
    return (
      <div className="space-y-5">
        <button onClick={() => onNavigate({ page: 'orders' })} className="rounded-lg p-2 text-gray-500 hover:bg-gray-100">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <p className="text-sm text-gray-400">Commande introuvable.</p>
      </div>
    );
  }

  const subtotal = order.subtotal;
  const rate = order.tax_rate;
  const taxAmt = order.tax_amount;
  const total = order.total;
  const newItemsCount = (order.items ?? []).filter(i => !i.printed_at).length;
  const canAddMoreItems = order.status === 'brouillon' || order.status === 'validee';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            onClick={() => onNavigate({ page: 'orders' })}
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900 transition"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-gray-900">{order.order_number}</h1>
              <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${STATUS_STYLES[order.status]}`}>
                {ORDER_STATUS_LABELS[order.status]}
              </span>
            </div>
            <p className="text-sm text-gray-400">
              Commande du {new Date(order.date).toLocaleDateString('fr-FR')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canAddMoreItems && (
            <button
              onClick={() => onNavigate({ page: 'order-form', editId: order.id })}
              className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition active:scale-95"
            >
              <Plus className="h-4 w-4" />
              Ajouter des articles
            </button>
          )}
          {newItemsCount > 0 && (
            <button
              onClick={() => setDispatchMode('new')}
              className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-amber-400 transition active:scale-95"
              title="Envoyer uniquement les nouveaux articles aux imprimantes (Bar, Cuisine, Pâtisserie…)"
            >
              <Printer className="h-4 w-4" />
              Envoyer aux imprimantes ({newItemsCount})
            </button>
          )}
          <button
            onClick={() => setDispatchMode('all')}
            className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition"
            title="Réimprimer les bons de préparation par imprimante"
          >
            <Printer className="h-3.5 w-3.5" />
            Bons postes
          </button>
          <button
            onClick={printCustomerCopy}
            className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition"
            title="Imprimer le ticket client"
          >
            <Printer className="h-3.5 w-3.5" />
            Ticket client
          </button>
          <button
            onClick={exportOrderPdf}
            disabled={pdfSaving}
            className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
          >
            <FileDown className="h-4 w-4" /> {pdfSaving ? 'PDF…' : 'PDF A4'}
          </button>
        </div>
      </div>

      {(pdfError || actionError) && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {actionError || pdfError}
        </div>
      )}

      {/* Caisse requirement banner for draft/validated orders */}
      {(order.status === 'brouillon' || order.status === 'validee') && !hasOpenCaisse && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>Caisse fermée :</strong> une caisse doit être ouverte avant de valider cette commande et la convertir en reçu de caisse.
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              setOpenCaissePrompt({
                reason: `Ouvrez une caisse pour valider la commande ${order.order_number} et la convertir en reçu de caisse.`,
              })
            }
            className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 transition"
          >
            <LockOpen className="h-3.5 w-3.5" />
            Ouvrir la caisse
          </button>
        </div>
      )}

      {/* Linked cash receipt banner when already converted */}
      {order.status === 'convertie' && linkedCashReceipt && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-950">
          <div className="flex items-center gap-2.5">
            <Receipt className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              Convertie en reçu de caisse{' '}
              <strong className="font-mono">{linkedCashReceipt.sale_number}</strong>
              {' '}({new Date(linkedCashReceipt.created_at).toLocaleString('fr-FR', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => printLinkedReceipt(linkedCashReceipt)}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 transition"
            >
              <Printer className="h-3.5 w-3.5" />
              Imprimer le reçu
            </button>
            <button
              type="button"
              onClick={() => void exportLinkedReceiptPdf(linkedCashReceipt)}
              disabled={receiptPdfSaving}
              className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition disabled:opacity-50"
            >
              <FileDown className="h-3.5 w-3.5" />
              {receiptPdfSaving ? 'PDF…' : 'PDF reçu'}
            </button>
          </div>
        </div>
      )}

      {/* Customer + commercial info */}
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Client / Table</p>
            <p className="mt-1 text-sm font-medium text-gray-900">{order.customer?.name ?? '—'}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Serveur / Commercial</p>
            <p className="mt-1 text-sm font-medium text-gray-900">{order.commercial?.name ?? '—'}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Date</p>
            <p className="mt-1 text-sm font-medium text-gray-900">{new Date(order.date).toLocaleDateString('fr-FR')}</p>
          </div>
        </div>
        {order.contact_name && (
          <div className="mt-4 border-t border-gray-100 pt-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Interlocuteur</p>
            <div className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-sm text-gray-700">
              <span className="font-medium text-gray-900">{order.contact_name}</span>
              {order.contact_email && <span>{order.contact_email}</span>}
              {order.contact_phone && <span>Tél : {order.contact_phone}</span>}
            </div>
          </div>
        )}
      </div>

      {/* Items with printer routing & print status */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50">
                <th className="px-4 py-3 pl-5 text-left text-xs font-semibold uppercase tracking-wider text-gray-400">Article</th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-400">Imprimante / Poste</th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-400">Envoi</th>
                <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-400">Qté</th>
                <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-400">Prix U.</th>
                <th className="px-4 py-3 pr-5 text-right text-xs font-semibold uppercase tracking-wider text-gray-400">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {routedItems.map(({ item: it, familyName, printerName }) => (
                <tr key={it.id} className="bg-white">
                  <td className="px-4 py-3 pl-5 text-gray-900">
                    <div className="font-medium">{it.description}</div>
                    {familyName && <div className="text-xs text-gray-400">{familyName}</div>}
                  </td>
                  <td className="px-4 py-3">
                    {printerName ? (
                      <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-700">
                        <Printer className="h-3 w-3" />
                        {printerName}
                      </span>
                    ) : (
                      <span className="text-xs text-gray-400">Par défaut</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {it.printed_at ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Envoyé à{' '}
                        {new Date(it.printed_at).toLocaleTimeString('fr-FR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                        <Clock className="h-3 w-3" />
                        Nouveau — à envoyer
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums font-semibold text-gray-800">{it.quantity}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-gray-600">{fmt(it.unit_price)}</td>
                  <td className="px-4 py-3 pr-5 text-right tabular-nums font-semibold text-gray-900">{fmt(it.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-end gap-6 border-t border-gray-200 bg-gray-50 px-5 py-3">
          <div className="space-y-1 text-sm">
            <div className="flex justify-between gap-8 text-gray-500">
              <span>Sous-total HT</span>
              <span className="tabular-nums font-medium text-gray-800">{fmt(subtotal)}</span>
            </div>
            {rate > 0 && (
              <div className="flex justify-between gap-8 text-gray-500">
                <span>TVA ({rate}%)</span>
                <span className="tabular-nums font-medium text-gray-800">{fmt(taxAmt)}</span>
              </div>
            )}
            <div className="flex justify-between gap-8 border-t border-gray-300 pt-1 text-base font-bold text-gray-900">
              <span>Total TTC</span>
              <span className="tabular-nums">{fmt(total)}</span>
            </div>
          </div>
        </div>
      </div>

      {order.notes && (
        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Notes</p>
          <p className="mt-2 text-sm text-gray-600 whitespace-pre-wrap">{order.notes}</p>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap justify-end gap-3 pb-4">
        {order.status === 'brouillon' && canValidate && onValidate && (
          <button
            onClick={() => void handleValidate()}
            disabled={acting}
            className={`flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold active:scale-95 transition disabled:opacity-50 ${
              hasOpenCaisse
                ? 'bg-blue-600 text-white hover:bg-blue-500'
                : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
            }`}
            title={
              hasOpenCaisse
                ? 'Valider la commande'
                : 'Ouvrir une caisse avant de valider la commande'
            }
          >
            {acting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : hasOpenCaisse ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <LockOpen className="h-4 w-4" />
            )}
            {hasOpenCaisse ? 'Valider (créer reçu de caisse)' : 'Ouvrir la caisse pour valider'}
          </button>
        )}
        {order.status === 'validee' && onConvertToReceipt && (
          <button
            onClick={handleOpenConvertModal}
            disabled={acting}
            className="flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 active:scale-95 transition disabled:opacity-50"
          >
            {acting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Receipt className="h-4 w-4" />}
            Convertir en reçu de caisse
          </button>
        )}
      </div>

      {/* Per-printer dispatch modal */}
      {dispatchMode && (
        <KitchenDispatchModal
          order={order}
          reprintAll={dispatchMode === 'all'}
          products={products}
          families={families}
          settings={settings}
          onMarkItemsPrinted={handleMarkPrinted}
          onClose={() => {
            setDispatchMode(null);
            void reloadOrder();
          }}
        />
      )}

      {/* Open caisse modal when caisse is closed */}
      {openCaissePrompt && (
        <OpenCaisseQuickModal
          reason={openCaissePrompt.reason}
          currency={settings?.currency ?? 'FCFA'}
          locations={locations}
          defaultLocationId={order.location_id ?? activeLocationId}
          onOpenCaisse={onOpenCaisse}
          onSuccess={caisse => {
            const pending = openCaissePrompt.pendingAction;
            setOpenCaissePrompt(null);
            if (pending === 'validate') {
              void handleValidate(caisse);
            } else if (pending === 'convert') {
              setShowConvertModal(true);
            }
          }}
          onClose={() => setOpenCaissePrompt(null)}
        />
      )}

      {/* Customer 80mm ticket preview modal (print + PDF download) */}
      {showCustomerTicketModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Printer className="h-4 w-4 text-blue-600" />
                <div>
                  <h2 className="text-sm font-bold text-gray-900">Ticket client (80mm)</h2>
                  <p className="text-xs text-gray-500">{order.order_number}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomerTicketModal(false)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-gray-100 p-4">
              <div className="mx-auto w-[320px] max-w-full overflow-hidden rounded-lg border border-gray-300 bg-white shadow-sm">
                <iframe
                  title={`Ticket client ${order.order_number}`}
                  srcDoc={customerTicketHtml}
                  className="h-[420px] w-full border-0 bg-white"
                />
              </div>
            </div>

            {pdfError && (
              <div className="border-t border-red-200 bg-red-50 px-5 py-2 text-xs font-medium text-red-700">
                {pdfError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-white px-5 py-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={triggerCustomerTicketPrint}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition active:scale-95"
                >
                  <Printer className="h-4 w-4" />
                  Imprimer
                </button>
                <button
                  type="button"
                  onClick={() => void exportCustomerTicketPdf()}
                  disabled={ticketPdfSaving}
                  className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
                >
                  {ticketPdfSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
                  {ticketPdfSaving ? 'PDF…' : 'Télécharger PDF'}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomerTicketModal(false)}
                className="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Convert validated order to POS cash receipt modal */}
      {(showConvertModal || autoCreatedSale) && onConvertToReceipt && (
        <ConvertOrderToReceiptModal
          order={order}
          activeCaisse={activeCaisse}
          openCaisses={matchingOpenCaisses}
          settings={settings}
          products={products}
          initialSale={autoCreatedSale}
          onConvert={async (id, payload) => {
            const sale = await onConvertToReceipt(id, payload);
            await reloadOrder();
            return sale;
          }}
          onUpdatePaymentMethod={onUpdateSalePaymentMethod}
          onOpenPos={() => onNavigate({ page: 'pos' })}
          onClose={() => {
            setShowConvertModal(false);
            setAutoCreatedSale(null);
            void reloadOrder();
          }}
        />
      )}
    </div>
  );
}
