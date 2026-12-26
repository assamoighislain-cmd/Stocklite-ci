import { useState, useMemo, useEffect } from 'react';
import {
  X,
  Receipt,
  Printer,
  FileDown,
  CheckCircle2,
  Plus,
  Trash2,
  Loader2,
  LockOpen,
  AlertTriangle,
  Store,
  Banknote,
  Clock,
} from 'lucide-react';
import type {
  Caisse,
  CompanySettings,
  Order,
  PaymentMethod,
  PosSale,
  Product,
  SalesLocation,
} from '../types';
import { ALL_PAYMENT_METHODS } from '../types';
import type { CaisseWithUser } from '../hooks/useCaisses';
import { getPosSalePaymentStatus, type TenderInput } from '../hooks/usePosSales';
import { printInIframe, wrapDocument } from '../lib/printEngine';
import { exportHtmlToPdf } from '../lib/pdf';
import {
  buildEscPos80mmCashReceiptBase64,
  connectQzTray,
  getDirectPrintConfig,
  isQzConnected,
  tryPrintCashReceiptDirect80mm,
} from '../lib/directPrint';

const RECEIPT_METHODS = ALL_PAYMENT_METHODS.filter(m => m.value !== 'avoir');
const NEEDS_REF = new Set<PaymentMethod>([
  'orange_money',
  'wave',
  'mtn_money',
  'moov_money',
  'virement',
  'cheque',
]);

function fmtNum(n: number | string | null | undefined): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
    .format(Number(n) || 0)
    .replace(/[\u202F\u00A0]/g, ' ');
}

function parseAmount(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw ?? '').replace(/[\s\u00A0\u202F]+/g, '').replace(',', '.');
  const parsed = parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function esc(str: string | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getQuickBills(targetAmount: number): number[] {
  const t = Math.round(targetAmount);
  if (t <= 0) return [];
  const candidates = [
    t,
    Math.ceil(t / 500) * 500,
    Math.ceil(t / 1000) * 1000,
    Math.ceil(t / 2000) * 2000,
    Math.ceil(t / 5000) * 5000,
    Math.ceil(t / 10000) * 10000,
  ];
  const unique: number[] = [];
  for (const val of candidates) {
    if (val >= t && !unique.includes(val)) {
      unique.push(val);
    }
    if (unique.length >= 4) break;
  }
  return unique;
}

const CASH_RECEIPT_CSS = `
  @page {
    size: 80mm 200mm;
    margin: 0;
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    font-family: 'Courier New', Courier, monospace;
    font-size: 12.5px;
    color: #000000;
    background: #ffffff !important;
    line-height: 1.35;
    width: 80mm;
    max-width: 80mm;
  }
  .doc-page.receipt {
    width: 100% !important;
    max-width: 80mm !important;
    padding: 0 !important;
    margin: 0 !important;
  }
  .header { text-align: center; padding-bottom: 4px; background: #ffffff; }
  .company-name { font-size: 16px; font-weight: 900; letter-spacing: 0.8px; text-transform: uppercase; color: #000000; }
  .company-sub { font-size: 11px; font-weight: 700; color: #111111; margin-top: 1px; }
  .sep { border: none; border-top: 1px dashed #000000; margin: 6px 0; }
  .sep-solid { border: none; border-top: 2px solid #000000; margin: 6px 0; }
  .ticket-title { text-align: center; font-weight: 900; font-size: 14px; letter-spacing: 1.5px; text-transform: uppercase; padding: 2px 0; color: #000000; }
  .ticket-meta { text-align: center; font-size: 11px; font-weight: 700; color: #111111; margin-top: 1px; }
  .status-box { border: 1.5px solid #000000; padding: 3px 5px; margin: 5px 0 2px; text-align: center; font-weight: 900; font-size: 11.5px; letter-spacing: 0.8px; text-transform: uppercase; background: #ffffff; color: #000000; }
  .customer { font-size: 12px; text-align: center; font-weight: 800; color: #000000; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; background: #ffffff !important; }
  td { padding: 2.5px 2px; vertical-align: top; font-size: 11.5px; font-weight: 700; color: #000000; background: #ffffff !important; }
  .items-header td { font-weight: 900; font-size: 10.5px; text-transform: uppercase; border-bottom: 1.5px solid #000000; padding-bottom: 3px; }
  .desc { width: 46%; }
  .qty { width: 10%; text-align: center; }
  .price { width: 21%; text-align: right; white-space: nowrap; }
  .total { width: 23%; text-align: right; white-space: nowrap; }
  .ref { font-size: 10px; font-weight: 600; color: #333333; }
  .totals-table td { font-size: 12px; font-weight: 700; }
  .totals-table .lbl { text-align: left; }
  .totals-table .val { text-align: right; white-space: nowrap; }
  .total-row td { font-weight: 900; font-size: 15px; padding-top: 4px; border-top: 1px solid #000000; }
  .pay-label { font-weight: 900; font-size: 10.5px; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 2px; }
  .change-box { border: 1px dashed #000000; padding: 3px 4px; margin-top: 4px; background: #ffffff; }
  .change-box td { font-weight: 900; font-size: 13px; }
  .footer { text-align: center; font-size: 10.5px; font-weight: 700; color: #111111; margin-top: 6px; line-height: 1.45; }
`;

export function buildOrderCashReceiptHtml(
  sale: PosSale,
  settings: CompanySettings | null,
  products: Product[],
  orderNumber?: string,
): string {
  const currency = settings?.currency ?? 'FCFA';
  const dateStr = new Date(sale.created_at).toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const { status, totalPaid, remaining, change } = getPosSalePaymentStatus(sale);

  const itemsHtml = (sale.items ?? [])
    .map(i => {
      const prod = i.product_id ? products.find(p => p.id === i.product_id) : undefined;
      const ref = prod?.reference ? `<span class="ref">[${esc(prod.reference)}]</span> ` : '';
      return `<tr>
        <td class="desc">${ref}${esc(i.description)}</td>
        <td class="qty">${esc(fmtNum(i.quantity))}</td>
        <td class="price">${esc(fmtNum(i.unit_price))}</td>
        <td class="total">${esc(fmtNum(i.total))}</td>
      </tr>`;
    })
    .join('');

  const paymentsHtml = (sale.payments ?? [])
    .map(p => {
      const label = ALL_PAYMENT_METHODS.find(m => m.value === p.method)?.label ?? p.method;
      return `<tr>
        <td>${esc(label)}${p.reference ? ` <span class="ref">(${esc(p.reference)})</span>` : ''}</td>
        <td class="total">${esc(fmtNum(p.amount))} ${esc(currency)}</td>
      </tr>`;
    })
    .join('');

  const statusBannerHtml =
    status === 'non_regle'
      ? `<div class="status-box">NON RÉGLÉ — À PAYER</div>`
      : status === 'partiel'
        ? `<div class="status-box">RÈGLEMENT PARTIEL</div>`
        : '';

  const paymentSectionHtml =
    status === 'non_regle'
      ? `
        <div class="pay-label">Statut du règlement</div>
        <div class="change-box">
          <table>
            <tr>
              <td>NON RÉGLÉ · Reste à payer</td>
              <td class="total">${esc(fmtNum(remaining))} ${esc(currency)}</td>
            </tr>
          </table>
        </div>
      `
      : `
        <div class="pay-label">Règlement</div>
        <table>
          ${paymentsHtml}
          <tr>
            <td style="padding-top:3px;">Montant versé</td>
            <td class="total" style="padding-top:3px;">${esc(fmtNum(totalPaid))} ${esc(currency)}</td>
          </tr>
        </table>
        ${
          remaining > 0
            ? `<div class="change-box">
                <table>
                  <tr>
                    <td>Reste à payer</td>
                    <td class="total">${esc(fmtNum(remaining))} ${esc(currency)}</td>
                  </tr>
                </table>
              </div>`
            : change > 0
              ? `<div class="change-box">
                  <table>
                    <tr>
                      <td>Monnaie rendue</td>
                      <td class="total">${esc(fmtNum(change))} ${esc(currency)}</td>
                    </tr>
                  </table>
                </div>`
              : ''
        }
      `;

  const body = `
    <div class="header">
      <div class="company-name">${esc(settings?.name ?? 'MON ENTREPRISE')}</div>
      ${settings?.address ? `<div class="company-sub">${esc(settings.address)}${settings.city ? ', ' + esc(settings.city) : ''}</div>` : ''}
      ${settings?.phone ? `<div class="company-sub">Tél : ${esc(settings.phone)}</div>` : ''}
      ${settings?.email ? `<div class="company-sub">${esc(settings.email)}</div>` : ''}
    </div>

    <hr class="sep-solid" />

    <div class="ticket-title">Reçu de caisse</div>
    <div class="ticket-meta">${esc(sale.sale_number)}</div>
    ${orderNumber ? `<div class="ticket-meta">Commande : ${esc(orderNumber)}</div>` : ''}
    <div class="ticket-meta">${esc(dateStr)}</div>
    ${sale.customer?.name ? `<div class="customer">Client : ${esc(sale.customer.name)}</div>` : ''}
    ${sale.commercial?.name ? `<div class="customer">Commercial : ${esc(sale.commercial.name)}</div>` : ''}
    ${statusBannerHtml}

    <hr class="sep" />

    <table>
      <tr class="items-header">
        <td class="desc">Article</td>
        <td class="qty">Qté</td>
        <td class="price">P.U.</td>
        <td class="total">Total</td>
      </tr>
      ${itemsHtml}
    </table>

    <hr class="sep" />

    <table class="totals-table">
      <tr>
        <td class="lbl">Sous-total HT</td>
        <td class="val">${esc(fmtNum(sale.subtotal))} ${esc(currency)}</td>
      </tr>
      ${
        Number(sale.discount_amount) > 0
          ? `<tr>
              <td class="lbl">Remise</td>
              <td class="val">- ${esc(fmtNum(sale.discount_amount))} ${esc(currency)}</td>
            </tr>`
          : ''
      }
      ${
        Number(sale.tax_rate) > 0
          ? `<tr>
              <td class="lbl">TVA (${esc(String(sale.tax_rate))}%)</td>
              <td class="val">${esc(fmtNum(sale.tax_amount))} ${esc(currency)}</td>
            </tr>`
          : ''
      }
      <tr class="total-row">
        <td class="lbl">TOTAL TTC</td>
        <td class="val">${esc(fmtNum(sale.total))} ${esc(currency)}</td>
      </tr>
    </table>

    <hr class="sep" />

    ${paymentSectionHtml}

    <hr class="sep" />

    <div class="footer">
      ${esc(settings?.invoice_footer || 'Merci pour votre visite !')}
      <br />— Conservez ce reçu de caisse —
    </div>
  `;

  return wrapDocument(body, {
    format: 'receipt',
    printOnly: true,
    title: `Reçu 80mm ${sale.sale_number}`,
    extraStyle: CASH_RECEIPT_CSS,
  });
}

/**
 * Prints a cash receipt strictly in 80mm thermal format:
 * uses direct 80mm ESC/POS (or 80mm HTML) via QZ Tray / local bridge when active,
 * and falls back seamlessly to strict 80mm browser printing.
 */
export async function printOrderCashReceipt80mm(
  sale: PosSale,
  settings: CompanySettings | null,
  products: Product[],
  orderNumber?: string,
): Promise<void> {
  const html = buildOrderCashReceiptHtml(sale, settings, products, orderNumber);
  const currency = settings?.currency ?? 'FCFA';
  const dateStr = new Date(sale.created_at).toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const { status, totalPaid, remaining, change } = getPosSalePaymentStatus(sale);

  const escposBase64 = buildEscPos80mmCashReceiptBase64({
    companyName: settings?.name ?? 'MON ENTREPRISE',
    companyAddress: settings?.address
      ? `${settings.address}${settings.city ? ', ' + settings.city : ''}`
      : settings?.city ?? null,
    companyPhone: settings?.phone ?? null,
    companyEmail: settings?.email ?? null,
    saleNumber: sale.sale_number,
    orderNumber: orderNumber ?? null,
    dateStr,
    customerName: sale.customer?.name ?? null,
    commercialName: sale.commercial?.name ?? null,
    statusBanner:
      status === 'non_regle'
        ? 'NON REGLE - A PAYER'
        : status === 'partiel'
          ? 'REGLEMENT PARTIEL'
          : null,
    currency,
    items: (sale.items ?? []).map(i => {
      const prod = i.product_id ? products.find(p => p.id === i.product_id) : undefined;
      const prefix = prod?.reference ? `[${prod.reference}] ` : '';
      return {
        description: `${prefix}${i.description}`,
        quantity: fmtNum(i.quantity),
        unitPrice: fmtNum(i.unit_price),
        total: fmtNum(i.total),
      };
    }),
    subtotal: fmtNum(sale.subtotal),
    discount: Number(sale.discount_amount) > 0 ? fmtNum(sale.discount_amount) : null,
    taxLabel: Number(sale.tax_rate) > 0 ? `TVA (${sale.tax_rate}%)` : null,
    taxAmount: Number(sale.tax_rate) > 0 ? fmtNum(sale.tax_amount) : null,
    totalTtc: fmtNum(sale.total),
    payments: (sale.payments ?? []).map(p => {
      const label = ALL_PAYMENT_METHODS.find(m => m.value === p.method)?.label ?? p.method;
      return {
        label: p.reference ? `${label} (${p.reference})` : label,
        amount: fmtNum(p.amount),
      };
    }),
    totalPaid: status === 'non_regle' ? null : fmtNum(totalPaid),
    remaining: remaining > 0 ? fmtNum(remaining) : null,
    change: remaining <= 0 && change > 0 ? fmtNum(change) : null,
    footer: settings?.invoice_footer || 'Merci pour votre visite !',
  });

  const hasDirectChannel = isQzConnected() || Boolean(getDirectPrintConfig().bridgeUrl);
  if (hasDirectChannel) {
    try {
      const sentDirect = await tryPrintCashReceiptDirect80mm({
        escposBase64,
        html,
        jobName: `Reçu 80mm ${sale.sale_number}`,
      });
      if (sentDirect) return;
    } catch {
      // Fall back seamlessly to 80mm browser print if direct bridge fails
    }
  }

  printInIframe(html);
}

/* ── Quick modal to open a caisse directly from Commandes ───────────────── */

interface OpenCaisseQuickModalProps {
  reason?: string;
  currency: string;
  locations: SalesLocation[];
  defaultLocationId: string | null;
  onOpenCaisse: (input: { opening_amount?: number; notes?: string; location_id?: string | null }) => Promise<Caisse>;
  onSuccess: (caisse: Caisse) => void;
  onClose: () => void;
}

export function OpenCaisseQuickModal({
  reason,
  currency,
  locations,
  defaultLocationId,
  onOpenCaisse,
  onSuccess,
  onClose,
}: OpenCaisseQuickModalProps) {
  const [openingAmount, setOpeningAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [selectedLocId, setSelectedLocId] = useState<string>(
    defaultLocationId ?? (locations.length === 1 ? locations[0].id : ''),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (locations.length > 0 && !selectedLocId) {
      setError('Veuillez sélectionner la boutique de la caisse.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const caisse = await onOpenCaisse({
        opening_amount: Math.max(0, Number(openingAmount) || 0),
        notes: notes.trim(),
        location_id: selectedLocId || defaultLocationId || null,
      });
      onSuccess(caisse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de l’ouverture de la caisse.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <LockOpen className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-gray-900">Ouvrir une caisse</h2>
              <p className="text-xs text-gray-500">Requis avant de valider ou encaisser une commande</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {reason && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>{reason}</span>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {locations.length > 1 && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">
                Boutique / Point de vente *
              </label>
              <div className="relative">
                <Store className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <select
                  value={selectedLocId}
                  onChange={e => setSelectedLocId(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm text-gray-800 outline-none focus:border-blue-500"
                  required
                >
                  <option value="">Sélectionner une boutique…</option>
                  {locations.map(loc => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">
              Fond de caisse initial ({currency})
            </label>
            <input
              type="number"
              min="0"
              step="any"
              value={openingAmount}
              onChange={e => setOpeningAmount(e.target.value)}
              className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-sm font-semibold tabular-nums text-gray-900 outline-none focus:border-blue-500 focus:bg-white"
              placeholder="0"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700">
              Notes d'ouverture (optionnel)
            </label>
            <input
              type="text"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-sm text-gray-800 outline-none focus:border-blue-500 focus:bg-white"
              placeholder="Service midi, caisse principale…"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <LockOpen className="h-4 w-4" />}
              Ouvrir la caisse
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ── Shared Cash Receipt View + Settlement Panel ────────────────────────── */

interface TenderRow {
  id: string;
  method: PaymentMethod;
  amount: string;
  reference: string;
}

interface ReceiptManageBodyProps {
  sale: PosSale;
  orderNumber?: string;
  settings: CompanySettings | null;
  products: Product[];
  onSaleUpdated: (nextSale: PosSale) => void;
  onSettleSale?: (saleId: string, tenders: TenderInput[]) => Promise<PosSale | null>;
  onUpdatePaymentMethod?: (saleId: string, method: PaymentMethod, reference?: string, amount?: number) => Promise<void>;
  onOpenPos?: () => void;
  onClose: () => void;
}

function ReceiptManageBody({
  sale,
  orderNumber,
  settings,
  products,
  onSaleUpdated,
  onSettleSale,
  onUpdatePaymentMethod,
  onOpenPos,
  onClose,
}: ReceiptManageBodyProps) {
  const currency = settings?.currency ?? 'FCFA';
  const payStatus = useMemo(() => getPosSalePaymentStatus(sale), [sale]);
  const isUnsettled = payStatus.remaining > 0;
  const isSingleSettledPayment = !isUnsettled && (sale.payments?.length ?? 0) === 1;

  // Settlement rows when receipt is unpaid or partially paid
  const [settleRows, setSettleRows] = useState<TenderRow[]>(() => [
    { id: crypto.randomUUID(), method: 'especes', amount: String(payStatus.remaining), reference: '' },
  ]);
  const [printAfterSettle, setPrintAfterSettle] = useState(false);
  const [settling, setSettling] = useState(false);

  // Quick edit state when already settled with a single payment
  const [quickMethod, setQuickMethod] = useState<PaymentMethod>(sale.payments?.[0]?.method ?? 'especes');
  const [quickRef, setQuickRef] = useState<string>(sale.payments?.[0]?.reference ?? '');
  const [quickAmountPaid, setQuickAmountPaid] = useState<string>(
    String(Math.round(payStatus.totalPaid || payStatus.total)),
  );
  const [updatingMethod, setUpdatingMethod] = useState(false);

  const [pdfSaving, setPdfSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Silently probe QZ Tray on mount so clicking Imprimer (80mm) stays synchronous when QZ Tray is not running
  useEffect(() => {
    if (!isQzConnected()) {
      void connectQzTray(2500);
    }
  }, []);

  // Keep settlement default amount synced when sale changes (e.g., after a partial payment)
  useEffect(() => {
    const st = getPosSalePaymentStatus(sale);
    if (st.remaining > 0) {
      setSettleRows([
        { id: crypto.randomUUID(), method: 'especes', amount: String(st.remaining), reference: '' },
      ]);
    } else if ((sale.payments?.length ?? 0) === 1) {
      setQuickMethod(sale.payments![0].method);
      setQuickRef(sale.payments![0].reference ?? '');
      setQuickAmountPaid(String(Math.round(Number(sale.payments![0].amount) || st.total)));
    }
  }, [sale.id, sale.payments?.length, payStatus.remaining]);

  const settleTendered = useMemo(
    () => settleRows.reduce((s, r) => s + Math.max(0, parseAmount(r.amount)), 0),
    [settleRows],
  );
  const settleChange = Math.max(0, Math.round(settleTendered - payStatus.remaining));
  const settleAfterRemaining = Math.max(0, Math.round(payStatus.remaining - settleTendered));
  const settleQuickBills = useMemo(() => getQuickBills(payStatus.remaining), [payStatus.remaining]);

  const parsedQuickPaid = parseAmount(quickAmountPaid);
  const effectiveQuickPaid = Math.max(0, parsedQuickPaid);
  const quickChange = Math.max(0, Math.round(effectiveQuickPaid - payStatus.total));
  const quickShortfall = Math.max(0, Math.round(payStatus.total - effectiveQuickPaid));
  const settledQuickBills = useMemo(() => getQuickBills(payStatus.total), [payStatus.total]);

  const previewSale = useMemo<PosSale>(() => {
    if (!isSingleSettledPayment) return sale;
    return {
      ...sale,
      payments: (sale.payments ?? []).map((p, idx) =>
        idx === 0 ? { ...p, method: quickMethod, reference: quickRef.trim(), amount: effectiveQuickPaid } : p,
      ),
    };
  }, [sale, isSingleSettledPayment, quickMethod, quickRef, effectiveQuickPaid]);

  const receiptHtml = useMemo(
    () => buildOrderCashReceiptHtml(previewSale, settings, products, orderNumber),
    [previewSale, settings, products, orderNumber],
  );

  function updateSettleRow(id: string, patch: Partial<TenderRow>) {
    setSettleRows(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));
  }

  function addSettleRow() {
    const used = new Set(settleRows.map(r => r.method));
    const nextMethod = RECEIPT_METHODS.find(m => !used.has(m.value))?.value ?? 'wave';
    setSettleRows(prev => [
      ...prev,
      {
        id: crypto.randomUUID(),
        method: nextMethod,
        amount: settleAfterRemaining > 0 ? String(settleAfterRemaining) : '',
        reference: '',
      },
    ]);
  }

  function removeSettleRow(id: string) {
    if (settleRows.length <= 1) return;
    setSettleRows(prev => prev.filter(r => r.id !== id));
  }

  async function printReceipt(targetSale: PosSale) {
    setError(null);
    await printOrderCashReceipt80mm(targetSale, settings, products, orderNumber);
  }

  async function downloadReceiptPdf(targetSale: PosSale) {
    setPdfSaving(true);
    setError(null);
    try {
      const html = buildOrderCashReceiptHtml(targetSale, settings, products, orderNumber);
      await exportHtmlToPdf(html, `recu_${targetSale.sale_number}.pdf`, 'receipt');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la génération du PDF du reçu.');
    } finally {
      setPdfSaving(false);
    }
  }

  async function handleSettleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onSettleSale) {
      setError("L'enregistrement du règlement n'est pas disponible.");
      return;
    }
    const validTenders: TenderInput[] = settleRows
      .map(r => ({
        method: r.method,
        amount: parseAmount(r.amount),
        reference: r.reference.trim(),
      }))
      .filter(t => t.amount > 0);

    if (validTenders.length === 0) {
      setError('Veuillez saisir un montant versé supérieur à 0.');
      return;
    }

    setSettling(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await onSettleSale(sale.id, validTenders);
      const nextSale: PosSale = updated ?? {
        ...sale,
        payments: [
          ...(sale.payments ?? []),
          ...validTenders.map(t => ({
            id: crypto.randomUUID(),
            sale_id: sale.id,
            method: t.method,
            amount: t.amount,
            reference: t.reference,
            created_at: new Date().toISOString(),
          })),
        ],
      };
      onSaleUpdated(nextSale);
      const nextStatus = getPosSalePaymentStatus(nextSale);
      setSuccessMsg(
        nextStatus.remaining <= 0
          ? `Règlement enregistré — le reçu ${nextSale.sale_number} est maintenant réglé.`
          : `Acompte enregistré — reste à payer : ${fmtNum(nextStatus.remaining)} ${currency}.`,
      );
      if (printAfterSettle) {
        printReceipt(nextSale);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement du règlement.');
    } finally {
      setSettling(false);
    }
  }

  async function persistQuickPayment(nextMethod: PaymentMethod, nextRef: string, nextAmount: number) {
    const cleanRef = nextRef.trim();
    const safeAmount = Number.isFinite(nextAmount) && nextAmount >= 0 ? nextAmount : payStatus.total;
    const optimistic: PosSale = {
      ...sale,
      payments: (sale.payments ?? []).map((p, idx) =>
        idx === 0 ? { ...p, method: nextMethod, reference: cleanRef, amount: safeAmount } : p,
      ),
    };
    onSaleUpdated(optimistic);
    if (!onUpdatePaymentMethod) return;
    setUpdatingMethod(true);
    setError(null);
    try {
      await onUpdatePaymentMethod(sale.id, nextMethod, cleanRef, safeAmount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la mise à jour du règlement.');
    } finally {
      setUpdatingMethod(false);
    }
  }

  return (
    <div className="flex-1 space-y-4 overflow-y-auto p-5">
      {successMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Status Banner */}
      {isUnsettled ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 text-amber-950">
              <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <p className="text-sm font-bold">
                  Reçu {sale.sale_number} — {payStatus.status === 'partiel' ? 'Règlement partiel' : 'Non réglé'}
                </p>
                <p className="text-xs text-amber-800">
                  {orderNumber
                    ? `Commande ${orderNumber} convertie en reçu de caisse. Vous pouvez l’encaisser maintenant ou le régler plus tard.`
                    : 'Ce reçu de caisse est en attente de règlement.'}
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-amber-200/80 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
              {payStatus.status === 'partiel' ? 'Partiel' : 'Non réglé'}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 border-t border-amber-200/80 pt-3 text-xs">
            <div>
              <span className="text-amber-700">Total TTC :</span>
              <p className="font-bold tabular-nums text-amber-950">
                {fmtNum(payStatus.total)} {currency}
              </p>
            </div>
            <div>
              <span className="text-amber-700">Déjà réglé :</span>
              <p className="font-bold tabular-nums text-amber-950">
                {fmtNum(payStatus.totalPaid)} {currency}
              </p>
            </div>
            <div>
              <span className="text-amber-800 font-semibold">Reste à payer :</span>
              <p className="font-extrabold tabular-nums text-amber-950">
                {fmtNum(payStatus.remaining)} {currency}
              </p>
            </div>
          </div>

          {(sale.payments?.length ?? 0) > 0 && (
            <div className="mt-2.5 border-t border-amber-200/70 pt-2 text-[11px] text-amber-900 space-y-0.5">
              <p className="font-semibold text-amber-800">Versements déjà enregistrés :</p>
              {(sale.payments ?? []).map(p => {
                const label = ALL_PAYMENT_METHODS.find(m => m.value === p.method)?.label ?? p.method;
                return (
                  <div key={p.id} className="flex items-center justify-between">
                    <span>
                      {label}
                      {p.reference ? ` (${p.reference})` : ''}
                    </span>
                    <span className="font-bold tabular-nums">
                      {fmtNum(p.amount)} {currency}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-800">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
              <div>
                <p className="text-sm font-bold">Reçu {sale.sale_number} réglé</p>
                <p className="text-xs text-emerald-700">
                  {orderNumber
                    ? `Commande ${orderNumber} réglée et enregistrée en caisse.`
                    : 'Le règlement de ce reçu de caisse a été enregistré.'}
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-emerald-200/80 px-2.5 py-0.5 text-[11px] font-bold text-emerald-900">
              Réglé
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 border-t border-emerald-200/80 pt-3 text-xs">
            <div>
              <span className="text-emerald-700">Total TTC :</span>
              <p className="font-bold tabular-nums text-emerald-950">
                {fmtNum(payStatus.total)} {currency}
              </p>
            </div>
            <div>
              <span className="text-emerald-700">Montant versé :</span>
              <p className="font-bold tabular-nums text-emerald-950">
                {fmtNum(isSingleSettledPayment ? effectiveQuickPaid : payStatus.totalPaid)} {currency}
              </p>
            </div>
            <div>
              <span className={(isSingleSettledPayment ? quickShortfall : payStatus.remaining) > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                {(isSingleSettledPayment ? quickShortfall : payStatus.remaining) > 0
                  ? 'Reste à verser :'
                  : 'Monnaie à rendre :'}
              </span>
              <p
                className={`font-extrabold tabular-nums ${
                  (isSingleSettledPayment ? quickShortfall : payStatus.remaining) > 0
                    ? 'text-amber-800'
                    : 'text-emerald-950'
                }`}
              >
                {fmtNum(
                  isSingleSettledPayment
                    ? quickShortfall > 0
                      ? quickShortfall
                      : quickChange
                    : payStatus.change,
                )}{' '}
                {currency}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Settlement Form (when unpaid or partially paid) */}
      {isUnsettled && onSettleSale && (
        <form onSubmit={handleSettleSubmit} className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/40 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold text-gray-900">
              <Banknote className="h-4 w-4 text-emerald-600" />
              <span>Régler ce reçu de caisse</span>
            </div>
            <button
              type="button"
              onClick={addSettleRow}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              Paiement mixte
            </button>
          </div>

          <div className="space-y-2">
            {settleRows.map((row, idx) => (
              <div key={row.id} className="space-y-1.5 rounded-xl border border-gray-200 bg-white p-2.5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-gray-600">
                      Montant versé ({currency})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={row.amount}
                      onFocus={e => e.currentTarget.select()}
                      onChange={e => updateSettleRow(row.id, { amount: e.target.value })}
                      placeholder={String(payStatus.remaining)}
                      className="w-full rounded-lg border border-blue-300 bg-white px-3 py-2 text-right text-base font-extrabold tabular-nums text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                  <div className="flex items-end gap-1.5">
                    <div className="flex-1">
                      <label className="mb-1 block text-[11px] font-semibold text-gray-600">
                        Mode de règlement
                      </label>
                      <select
                        value={row.method}
                        onChange={e => updateSettleRow(row.id, { method: e.target.value as PaymentMethod })}
                        className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs font-semibold text-gray-800 outline-none focus:border-blue-500"
                      >
                        {RECEIPT_METHODS.map(m => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {settleRows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeSettleRow(row.id)}
                        className="mb-0.5 rounded-lg p-2 text-gray-400 hover:bg-red-50 hover:text-red-500"
                        title="Retirer cette ligne"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                {idx === 0 && settleRows.length === 1 && settleQuickBills.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {settleQuickBills.map((amt, bIdx) => {
                      const active = Math.round(parseFloat(row.amount) || 0) === amt;
                      return (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => updateSettleRow(row.id, { amount: String(amt) })}
                          className={`rounded-md border px-2.5 py-1 text-xs font-semibold tabular-nums transition ${
                            active
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-100'
                          }`}
                        >
                          {bIdx === 0 ? `Exact (${fmtNum(amt)})` : `${fmtNum(amt)} ${currency}`}
                        </button>
                      );
                    })}
                  </div>
                )}

                {NEEDS_REF.has(row.method) && (
                  <input
                    type="text"
                    value={row.reference}
                    onChange={e => updateSettleRow(row.id, { reference: e.target.value })}
                    placeholder="Référence transaction / chèque (optionnel)…"
                    className="w-full rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs text-gray-700 outline-none focus:border-blue-500 focus:bg-white"
                  />
                )}
              </div>
            ))}
          </div>

          {/* Live change / remaining bar */}
          <div
            className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
              settleTendered <= 0
                ? 'border-gray-200 bg-white text-gray-600'
                : settleAfterRemaining > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-950'
            }`}
          >
            <span className="font-semibold">
              {settleTendered <= 0
                ? 'Saisissez un montant pour régler'
                : settleAfterRemaining > 0
                  ? 'Règlement partiel · Reste après versement'
                  : settleChange > 0
                    ? 'Monnaie à rendre au client'
                    : 'Règlement complet (montant exact)'}
            </span>
            <span className="text-sm font-extrabold tabular-nums">
              {settleTendered <= 0
                ? `${fmtNum(payStatus.remaining)} ${currency}`
                : settleAfterRemaining > 0
                  ? `${fmtNum(settleAfterRemaining)} ${currency}`
                  : `${fmtNum(settleChange)} ${currency}`}
            </span>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-700">
              <input
                type="checkbox"
                checked={printAfterSettle}
                onChange={e => setPrintAfterSettle(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-emerald-600 focus:ring-emerald-500"
              />
              Imprimer après règlement (80mm)
            </label>
            <button
              type="submit"
              disabled={settling || settleTendered <= 0}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-500 active:scale-95 transition disabled:opacity-50"
            >
              {settling ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {settleAfterRemaining > 0 ? 'Enregistrer l’acompte' : 'Enregistrer le règlement'}
            </button>
          </div>
        </form>
      )}

      {/* Settled receipt quick adjustment (when single payment) */}
      {isSingleSettledPayment && onUpdatePaymentMethod && (
        <div className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-3.5">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">
                Montant versé ({currency})
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={quickAmountPaid}
                onFocus={e => e.currentTarget.select()}
                onChange={e => setQuickAmountPaid(e.target.value)}
                onBlur={() => {
                  void persistQuickPayment(quickMethod, quickRef, effectiveQuickPaid);
                }}
                placeholder={String(payStatus.total)}
                className="w-full rounded-lg border border-blue-300 bg-white px-3 py-2 text-right text-base font-extrabold tabular-nums text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">
                Mode de règlement
              </label>
              <select
                value={quickMethod}
                disabled={updatingMethod}
                onChange={e => {
                  const nextMethod = e.target.value as PaymentMethod;
                  setQuickMethod(nextMethod);
                  void persistQuickPayment(nextMethod, quickRef, effectiveQuickPaid);
                }}
                className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs font-semibold text-gray-800 outline-none focus:border-blue-500 disabled:opacity-50"
              >
                {RECEIPT_METHODS.map(m => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {settledQuickBills.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {settledQuickBills.map((amt, idx) => {
                const active = Math.round(effectiveQuickPaid) === amt;
                return (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => {
                      setQuickAmountPaid(String(amt));
                      void persistQuickPayment(quickMethod, quickRef, amt);
                    }}
                    className={`rounded-md border px-2.5 py-1 text-xs font-semibold tabular-nums transition ${
                      active
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-100'
                    }`}
                  >
                    {idx === 0 ? `Exact (${fmtNum(amt)})` : `${fmtNum(amt)} ${currency}`}
                  </button>
                );
              })}
            </div>
          )}

          {NEEDS_REF.has(quickMethod) && (
            <input
              type="text"
              value={quickRef}
              onChange={e => setQuickRef(e.target.value)}
              onBlur={() => {
                void persistQuickPayment(quickMethod, quickRef, effectiveQuickPaid);
              }}
              placeholder="Référence transaction / chèque (optionnel)…"
              className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-800 outline-none focus:border-blue-500"
            />
          )}

          <div
            className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
              quickShortfall > 0
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : quickChange > 0
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                  : 'border-gray-200 bg-white text-gray-700'
            }`}
          >
            <span className="font-semibold">
              {quickShortfall > 0
                ? 'Reste à verser'
                : quickChange > 0
                  ? 'Monnaie à rendre au client'
                  : 'Montant exact'}
            </span>
            <span className="text-sm font-extrabold tabular-nums">
              {fmtNum(quickShortfall > 0 ? quickShortfall : quickChange)} {currency}
            </span>
          </div>
        </div>
      )}

      {/* Breakdown when settled with multiple payments */}
      {!isUnsettled && (sale.payments?.length ?? 0) > 1 && (
        <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs space-y-1">
          <p className="font-semibold text-gray-700">Détail des règlements</p>
          {(sale.payments ?? []).map(p => {
            const label = ALL_PAYMENT_METHODS.find(m => m.value === p.method)?.label ?? p.method;
            return (
              <div key={p.id} className="flex items-center justify-between text-gray-700">
                <span>
                  {label}
                  {p.reference ? ` (${p.reference})` : ''}
                </span>
                <span className="font-bold tabular-nums">
                  {fmtNum(p.amount)} {currency}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Live 80mm receipt preview */}
      <div className="rounded-xl border border-gray-200 bg-gray-100 p-3">
        <div className="mx-auto w-[310px] max-w-full overflow-hidden rounded-lg border border-gray-300 bg-white shadow-xs">
          <iframe
            title={`Reçu de caisse ${sale.sale_number}`}
            srcDoc={receiptHtml}
            className="h-[250px] w-full border-0 bg-white"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      {/* Footer actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (isSingleSettledPayment && onUpdatePaymentMethod) {
                void persistQuickPayment(quickMethod, quickRef, effectiveQuickPaid);
              }
              void printReceipt(previewSale);
            }}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 active:scale-95 transition"
          >
            <Printer className="h-4 w-4" />
            Imprimer le reçu (80mm)
          </button>
          <button
            type="button"
            onClick={() => {
              if (isSingleSettledPayment && onUpdatePaymentMethod) {
                void persistQuickPayment(quickMethod, quickRef, effectiveQuickPaid);
              }
              void downloadReceiptPdf(previewSale);
            }}
            disabled={pdfSaving}
            className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            {pdfSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
            {pdfSaving ? 'PDF…' : 'PDF reçu (80mm)'}
          </button>
        </div>
        <div className="flex items-center gap-2">
          {onOpenPos && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPos();
              }}
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
            >
              Voir en Caisse
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-gray-900 px-4 py-2 text-xs font-semibold text-white hover:bg-gray-800"
          >
            {isUnsettled ? 'Fermer (régler plus tard)' : 'Fermer'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Standalone modal to settle ANY cash register receipt (used in POS) ── */

interface SettleCashReceiptModalProps {
  sale: PosSale;
  settings: CompanySettings | null;
  products: Product[];
  onSettleSale: (saleId: string, tenders: TenderInput[]) => Promise<PosSale | null>;
  onUpdatePaymentMethod?: (saleId: string, method: PaymentMethod, reference?: string, amount?: number) => Promise<void>;
  onClose: () => void;
}

export function SettleCashReceiptModal({
  sale: initialSale,
  settings,
  products,
  onSettleSale,
  onUpdatePaymentMethod,
  onClose,
}: SettleCashReceiptModalProps) {
  const [sale, setSale] = useState<PosSale>(initialSale);
  const payStatus = getPosSalePaymentStatus(sale);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                payStatus.remaining > 0 ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-gray-900">
                {payStatus.remaining > 0 ? 'Régler le reçu de caisse' : 'Reçu de caisse réglé'}
              </h2>
              <p className="text-xs text-gray-500">
                {sale.sale_number} {sale.customer?.name ? `· ${sale.customer.name}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ReceiptManageBody
          sale={sale}
          settings={settings}
          products={products}
          onSaleUpdated={setSale}
          onSettleSale={onSettleSale}
          onUpdatePaymentMethod={onUpdatePaymentMethod}
          onClose={onClose}
        />
      </div>
    </div>
  );
}

/* ── Convert validated order to POS Cash Receipt modal ─────────────────── */

interface ConvertOrderToReceiptModalProps {
  order: Order;
  activeCaisse: Caisse | null;
  openCaisses: CaisseWithUser[];
  settings: CompanySettings | null;
  products: Product[];
  initialSale?: PosSale | null;
  onConvert: (
    orderId: string,
    payload: { caisse_id: string; tenders: TenderInput[]; notes?: string },
  ) => Promise<PosSale | null>;
  onSettleSale?: (saleId: string, tenders: TenderInput[]) => Promise<PosSale | null>;
  onUpdatePaymentMethod?: (saleId: string, method: PaymentMethod, reference?: string, amount?: number) => Promise<void>;
  onOpenPos?: () => void;
  onClose: () => void;
}

export function ConvertOrderToReceiptModal({
  order,
  activeCaisse,
  openCaisses,
  settings,
  products,
  initialSale = null,
  onConvert,
  onSettleSale,
  onUpdatePaymentMethod,
  onOpenPos,
  onClose,
}: ConvertOrderToReceiptModalProps) {
  const currency = settings?.currency ?? 'FCFA';
  const defaultCaisseId = activeCaisse?.id ?? openCaisses[0]?.id ?? '';
  const [selectedCaisseId, setSelectedCaisseId] = useState<string>(defaultCaisseId);
  const [tenders, setTenders] = useState<TenderRow[]>([
    { id: crypto.randomUUID(), method: 'especes', amount: String(Math.round(order.total)), reference: '' },
  ]);
  const [autoPrint, setAutoPrint] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdSale, setCreatedSale] = useState<PosSale | null>(initialSale);

  useEffect(() => {
    if (initialSale && (!createdSale || createdSale.id !== initialSale.id)) {
      setCreatedSale(initialSale);
    }
  }, [initialSale?.id]);

  const totalTendered = useMemo(
    () => tenders.reduce((sum, t) => sum + parseAmount(t.amount), 0),
    [tenders],
  );
  const remaining = Math.max(0, Math.round(order.total - totalTendered));
  const change = Math.max(0, Math.round(totalTendered - order.total));

  function updateTender(id: string, patch: Partial<TenderRow>) {
    setTenders(prev => prev.map(t => (t.id === id ? { ...t, ...patch } : t)));
  }

  function addTenderLine() {
    const used = new Set(tenders.map(t => t.method));
    const nextMethod = RECEIPT_METHODS.find(m => !used.has(m.value))?.value ?? 'wave';
    setTenders(prev => [
      ...prev,
      { id: crypto.randomUUID(), method: nextMethod, amount: remaining > 0 ? String(remaining) : '', reference: '' },
    ]);
  }

  function removeTenderLine(id: string) {
    if (tenders.length <= 1) return;
    setTenders(prev => prev.filter(t => t.id !== id));
  }

  async function runConvert(tenderInputs: TenderInput[]) {
    if (!selectedCaisseId) {
      setError('Aucune caisse ouverte sélectionnée.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const sale = await onConvert(order.id, {
        caisse_id: selectedCaisseId,
        tenders: tenderInputs,
      });
      if (!sale) {
        setError('Impossible de créer le reçu de caisse pour cette commande.');
        return;
      }
      const enrichedSale: PosSale = {
        ...sale,
        customer: sale.customer ?? order.customer,
        commercial: sale.commercial ?? order.commercial,
      };
      setCreatedSale(enrichedSale);
      if (autoPrint) {
        await printOrderCashReceipt80mm(enrichedSale, settings, products, order.order_number);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la conversion en reçu de caisse.');
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmPaid(e: React.FormEvent) {
    e.preventDefault();
    const validTenders: TenderInput[] = tenders
      .map(t => ({
        method: t.method,
        amount: parseFloat(t.amount) || 0,
        reference: t.reference.trim(),
      }))
      .filter(t => t.amount > 0);

    if (validTenders.length === 0) {
      setError('Veuillez saisir au moins un règlement ou cliquer sur « Créer sans régler ».');
      return;
    }
    await runConvert(validTenders);
  }

  const createdStatus = createdSale ? getPosSalePaymentStatus(createdSale) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                createdStatus && createdStatus.remaining > 0
                  ? 'bg-amber-100 text-amber-700'
                  : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-gray-900">
                {createdSale
                  ? createdStatus && createdStatus.remaining > 0
                    ? 'Reçu de caisse créé (non réglé)'
                    : 'Reçu de caisse réglé'
                  : 'Convertir en reçu de caisse'}
              </h2>
              <p className="text-xs text-gray-500">
                {order.order_number} {order.customer?.name ? `· ${order.customer.name}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {createdSale ? (
          <ReceiptManageBody
            sale={{
              ...createdSale,
              customer: createdSale.customer ?? order.customer,
              commercial: createdSale.commercial ?? order.commercial,
            }}
            orderNumber={order.order_number}
            settings={settings}
            products={products}
            onSaleUpdated={setCreatedSale}
            onSettleSale={onSettleSale}
            onUpdatePaymentMethod={onUpdatePaymentMethod}
            onOpenPos={onOpenPos}
            onClose={onClose}
          />
        ) : (
          <form onSubmit={handleConfirmPaid} className="flex-1 space-y-4 overflow-y-auto p-5">
            {/* Summary */}
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
              <div className="flex items-center justify-between text-xs text-gray-500">
                <span>{(order.items ?? []).length} ligne(s)</span>
                {order.tax_rate > 0 && <span>TVA {order.tax_rate}% incluse</span>}
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-gray-600">
                  Total TTC
                </span>
                <span className="text-xl font-extrabold tabular-nums text-gray-900">
                  {fmtNum(order.total)} {currency}
                </span>
              </div>
            </div>

            {/* Caisse selector when multiple open caisses */}
            {openCaisses.length > 1 ? (
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700">Caisse ouverte</label>
                <select
                  value={selectedCaisseId}
                  onChange={e => setSelectedCaisseId(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-800 outline-none focus:border-blue-500"
                >
                  {openCaisses.map(c => (
                    <option key={c.id} value={c.id}>
                      Caisse ouverte le{' '}
                      {new Date(c.opened_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                      {c.user?.full_name ? ` — ${c.user.full_name}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                <span>
                  Caisse ouverte active
                  {activeCaisse?.opened_at
                    ? ` depuis ${new Date(activeCaisse.opened_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
                    : ''}
                </span>
              </div>
            )}

            {/* Payment lines */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-gray-700">Règlement(s) immédiat(s)</label>
                <button
                  type="button"
                  onClick={addTenderLine}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Paiement mixte
                </button>
              </div>

              {tenders.map(t => (
                <div key={t.id} className="space-y-1.5 rounded-xl border border-gray-200 p-2.5">
                  <div className="flex items-center gap-2">
                    <select
                      value={t.method}
                      onChange={e => updateTender(t.id, { method: e.target.value as PaymentMethod })}
                      className="flex-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-800 outline-none focus:border-blue-500"
                    >
                      {RECEIPT_METHODS.map(m => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={t.amount}
                      onFocus={e => e.currentTarget.select()}
                      onChange={e => updateTender(t.id, { amount: e.target.value })}
                      className="w-32 rounded-lg border border-gray-300 bg-gray-50 px-2.5 py-1.5 text-right text-xs font-bold tabular-nums text-gray-900 outline-none focus:border-blue-500 focus:bg-white"
                      placeholder="Montant"
                    />
                    {tenders.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeTenderLine(t.id)}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500"
                        title="Retirer ce mode"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {NEEDS_REF.has(t.method) && (
                    <input
                      type="text"
                      value={t.reference}
                      onChange={e => updateTender(t.id, { reference: e.target.value })}
                      placeholder="Référence transaction / chèque (optionnel)"
                      className="w-full rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs text-gray-700 outline-none focus:border-blue-500 focus:bg-white"
                    />
                  )}
                </div>
              ))}
            </div>

            {/* Balance / Change */}
            <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2 text-xs">
              {remaining > 0 ? (
                <>
                  <span className="font-semibold text-amber-700">Reste à régler (paiement partiel)</span>
                  <span className="font-bold tabular-nums text-amber-800">
                    {fmtNum(remaining)} {currency}
                  </span>
                </>
              ) : (
                <>
                  <span className="font-semibold text-emerald-700">
                    {change > 0 ? 'Monnaie à rendre' : 'Montant exact'}
                  </span>
                  <span className="font-bold tabular-nums text-emerald-800">
                    {fmtNum(change)} {currency}
                  </span>
                </>
              )}
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-700">
              <input
                type="checkbox"
                checked={autoPrint}
                onChange={e => setAutoPrint(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              Imprimer automatiquement le reçu de caisse (80mm)
            </label>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Annuler
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving || !selectedCaisseId}
                  onClick={() => void runConvert([])}
                  className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Clock className="h-3.5 w-3.5" />}
                  Créer sans régler
                </button>
                <button
                  type="submit"
                  disabled={saving || totalTendered <= 0 || !selectedCaisseId}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Receipt className="h-4 w-4" />}
                  Encaisser et créer le reçu
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
