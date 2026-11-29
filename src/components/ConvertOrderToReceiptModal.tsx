import { useState, useMemo } from 'react';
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
import type { TenderInput } from '../hooks/usePosSales';
import { printInIframe, wrapDocument } from '../lib/printEngine';
import { exportHtmlToPdf } from '../lib/pdf';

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

function esc(str: string | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const CASH_RECEIPT_CSS = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    font-family: 'Courier New', Courier, monospace;
    font-size: 12.5px;
    color: #000000;
    background: #ffffff !important;
    line-height: 1.35;
  }
  .header { text-align: center; padding-bottom: 4px; background: #ffffff; }
  .company-name { font-size: 16px; font-weight: 900; letter-spacing: 0.8px; text-transform: uppercase; color: #000000; }
  .company-sub { font-size: 11px; font-weight: 700; color: #111111; margin-top: 1px; }
  .sep { border: none; border-top: 1px dashed #000000; margin: 6px 0; }
  .sep-solid { border: none; border-top: 2px solid #000000; margin: 6px 0; }
  .ticket-title { text-align: center; font-weight: 900; font-size: 14px; letter-spacing: 1.5px; text-transform: uppercase; padding: 2px 0; color: #000000; }
  .ticket-meta { text-align: center; font-size: 11px; font-weight: 700; color: #111111; margin-top: 1px; }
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
  const totalPaid = (sale.payments ?? []).reduce((s, p) => s + Number(p.amount), 0);
  const change = Math.max(0, totalPaid - Number(sale.total));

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

    <div class="pay-label">Règlement</div>
    <table>
      ${paymentsHtml}
      <tr>
        <td style="padding-top:3px;">Total réglé</td>
        <td class="total" style="padding-top:3px;">${esc(fmtNum(totalPaid))} ${esc(currency)}</td>
      </tr>
    </table>

    ${
      change > 0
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

    <hr class="sep" />

    <div class="footer">
      ${esc(settings?.invoice_footer || 'Merci pour votre visite !')}
      <br />— Conservez ce reçu de caisse —
    </div>
  `;

  return wrapDocument(body, {
    format: 'receipt',
    printOnly: true,
    title: `Reçu de caisse ${sale.sale_number}`,
    extraStyle: CASH_RECEIPT_CSS,
  });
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

/* ── Convert validated order to POS Cash Receipt modal ─────────────────── */

interface TenderRow {
  id: string;
  method: PaymentMethod;
  amount: string;
  reference: string;
}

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
  onUpdatePaymentMethod?: (saleId: string, method: PaymentMethod, reference?: string) => Promise<void>;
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
  const [autoPrint, setAutoPrint] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pdfSaving, setPdfSaving] = useState(false);
  const [updatingMethod, setUpdatingMethod] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdSale, setCreatedSale] = useState<PosSale | null>(initialSale);
  const [quickMethod, setQuickMethod] = useState<PaymentMethod>(
    initialSale?.payments?.[0]?.method ?? 'especes',
  );
  const [quickRef, setQuickRef] = useState<string>(initialSale?.payments?.[0]?.reference ?? '');

  const createdReceiptHtml = useMemo(() => {
    if (!createdSale) return '';
    return buildOrderCashReceiptHtml(createdSale, settings, products, order.order_number);
  }, [createdSale, settings, products, order.order_number]);

  const totalTendered = useMemo(
    () => tenders.reduce((sum, t) => sum + (parseFloat(t.amount) || 0), 0),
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

  async function downloadReceiptPdf(sale: PosSale) {
    setPdfSaving(true);
    setError(null);
    try {
      const html = buildOrderCashReceiptHtml(sale, settings, products, order.order_number);
      await exportHtmlToPdf(html, `recu_${sale.sale_number}.pdf`, 'receipt');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la génération du PDF du reçu.');
    } finally {
      setPdfSaving(false);
    }
  }

  function printReceipt(sale: PosSale) {
    setError(null);
    const html = buildOrderCashReceiptHtml(sale, settings, products, order.order_number);
    printInIframe(html);
  }

  async function handleConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCaisseId) {
      setError('Aucune caisse ouverte sélectionnée.');
      return;
    }
    const validTenders: TenderInput[] = tenders
      .map(t => ({
        method: t.method,
        amount: parseFloat(t.amount) || 0,
        reference: t.reference.trim(),
      }))
      .filter(t => t.amount > 0);

    if (validTenders.length === 0) {
      setError('Veuillez saisir au moins un règlement.');
      return;
    }
    if (remaining > 0) {
      setError(`Règlement incomplet : il manque ${fmtNum(remaining)} ${currency}.`);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const sale = await onConvert(order.id, {
        caisse_id: selectedCaisseId,
        tenders: validTenders,
      });
      if (!sale) {
        setError('Impossible de créer le reçu de caisse pour cette commande.');
        return;
      }
      setCreatedSale(sale);
      if (autoPrint) {
        printReceipt(sale);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la conversion en reçu de caisse.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-gray-900">
                {createdSale ? 'Reçu de caisse créé' : 'Convertir en reçu de caisse'}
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
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="flex items-center gap-2 text-emerald-800">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <p className="text-sm font-bold">Reçu {createdSale.sale_number} enregistré en caisse</p>
                  <p className="text-xs text-emerald-700">
                    La commande {order.order_number} a été convertie et le stock a été mis à jour.
                  </p>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-emerald-200/80 pt-3 text-xs">
                <div>
                  <span className="text-emerald-700">Total encaissé :</span>
                  <p className="font-bold tabular-nums text-emerald-950">
                    {fmtNum(createdSale.total)} {currency}
                  </p>
                </div>
                {change > 0 && (
                  <div>
                    <span className="text-emerald-700">Monnaie à rendre :</span>
                    <p className="font-bold tabular-nums text-emerald-950">
                      {fmtNum(change)} {currency}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Quick payment method adjustment when receipt has 1 payment line */}
            {onUpdatePaymentMethod && (createdSale.payments?.length ?? 0) <= 1 && (
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-gray-600">Règlement :</span>
                  <select
                    value={quickMethod}
                    disabled={updatingMethod}
                    onChange={async e => {
                      const nextMethod = e.target.value as PaymentMethod;
                      setQuickMethod(nextMethod);
                      setUpdatingMethod(true);
                      setError(null);
                      try {
                        await onUpdatePaymentMethod(createdSale.id, nextMethod, quickRef.trim());
                        setCreatedSale(prev =>
                          prev
                            ? {
                                ...prev,
                                payments: (prev.payments ?? []).map((p, idx) =>
                                  idx === 0 ? { ...p, method: nextMethod, reference: quickRef.trim() } : p,
                                ),
                              }
                            : prev,
                        );
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Erreur lors de la mise à jour du règlement.');
                      } finally {
                        setUpdatingMethod(false);
                      }
                    }}
                    className="flex-1 min-w-[140px] rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-800 outline-none focus:border-blue-500 disabled:opacity-50"
                  >
                    {RECEIPT_METHODS.map(m => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  {NEEDS_REF.has(quickMethod) && (
                    <input
                      type="text"
                      value={quickRef}
                      onChange={e => setQuickRef(e.target.value)}
                      onBlur={async () => {
                        setUpdatingMethod(true);
                        try {
                          await onUpdatePaymentMethod(createdSale.id, quickMethod, quickRef.trim());
                          setCreatedSale(prev =>
                            prev
                              ? {
                                  ...prev,
                                  payments: (prev.payments ?? []).map((p, idx) =>
                                    idx === 0 ? { ...p, method: quickMethod, reference: quickRef.trim() } : p,
                                  ),
                                }
                              : prev,
                          );
                        } catch {
                          /* ignore */
                        } finally {
                          setUpdatingMethod(false);
                        }
                      }}
                      placeholder="Réf. transaction…"
                      className="w-36 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-800 outline-none focus:border-blue-500"
                    />
                  )}
                </div>
              </div>
            )}

            {/* Live 80mm receipt preview */}
            <div className="rounded-xl border border-gray-200 bg-gray-100 p-3">
              <div className="mx-auto w-[310px] max-w-full overflow-hidden rounded-lg border border-gray-300 bg-white shadow-xs">
                <iframe
                  title={`Reçu de caisse ${createdSale.sale_number}`}
                  srcDoc={createdReceiptHtml}
                  className="h-[300px] w-full border-0 bg-white"
                />
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => printReceipt(createdSale)}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 active:scale-95 transition"
                >
                  <Printer className="h-4 w-4" />
                  Imprimer le reçu
                </button>
                <button
                  type="button"
                  onClick={() => void downloadReceiptPdf(createdSale)}
                  disabled={pdfSaving}
                  className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  {pdfSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
                  {pdfSaving ? 'PDF…' : 'PDF reçu'}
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
                  Fermer
                </button>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleConfirm} className="space-y-4 p-5">
            {/* Summary */}
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
              <div className="flex items-center justify-between text-xs text-gray-500">
                <span>{(order.items ?? []).length} ligne(s)</span>
                {order.tax_rate > 0 && <span>TVA {order.tax_rate}% incluse</span>}
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-gray-600">
                  Total TTC à encaisser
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
                      Caisse ouverte le {new Date(c.opened_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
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
                <label className="text-xs font-semibold text-gray-700">Règlement(s)</label>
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
                  <span className="font-semibold text-amber-700">Reste à encaisser</span>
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
              Imprimer automatiquement le reçu de caisse
            </label>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={saving || remaining > 0 || !selectedCaisseId}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Receipt className="h-4 w-4" />}
                Encaisser et créer le reçu
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
