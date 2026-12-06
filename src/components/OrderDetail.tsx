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
  Banknote,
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
import { getPosSalePaymentStatus, type TenderInput } from '../hooks/usePosSales';
import { exportHtmlToPdf } from '../lib/pdf';
import { printInIframe, printInIframeAsync, wrapDocument } from '../lib/printEngine';
import { resolveItemRouting } from '../lib/orderKitchenPrint';
import { connectQzTray, isQzConnected } from '../lib/directPrint';
import { KitchenDispatchModal } from './KitchenDispatchModal';
import {
  ConvertOrderToReceiptModal,
  OpenCaisseQuickModal,
  buildOrderCashReceiptHtml,
  printOrderCashReceipt80mm,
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
  onSettleSale?: (saleId: string, tenders: TenderInput[]) => Promise<PosSale | null>;
  onFindSaleForOrder?: (orderNumber: string, orderNotes?: string | null) => Promise<PosSale | null>;
  onUpdateSalePaymentMethod?: (saleId: string, method: PaymentMethod, reference?: string, amount?: number) => Promise<void>;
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

// ── Bon de commande 80mm (pure white background, thermal format) ──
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
        <td class="qty">${esc(String(i.quantity))}</td>
        <td class="desc">${esc(i.description)}</td>
        <td class="pu">${esc(fmt(i.unit_price))}</td>
        <td class="amt">${esc(fmt(i.total))}</td>
      </tr>
    `,
    )
    .join('');

  return `
    <div class="company">${esc(settings?.name ?? 'MON ENTREPRISE')}</div>
    ${settings?.address ? `<div class="company-sub">${esc(settings.address)}${settings.city ? ', ' + esc(settings.city) : ''}</div>` : ''}
    ${settings?.phone ? `<div class="company-sub">Tél : ${esc(settings.phone)}</div>` : ''}

    <hr class="sep-solid" />

    <div class="title">Bon de commande</div>
    <div class="meta"><strong>${esc(order.order_number)}</strong> · ${esc(date)}</div>
    <div class="meta">Statut : <strong>${esc(ORDER_STATUS_LABELS[order.status].toUpperCase())}</strong></div>
    ${order.customer ? `<div class="customer">Client : ${esc(order.customer.name)}</div>` : ''}
    ${order.commercial ? `<div class="meta">Serveur / Comm. : ${esc(order.commercial.name)}</div>` : ''}
    ${order.contact_name ? `<div class="meta">Contact : ${esc(order.contact_name)}${order.contact_phone ? ' · ' + esc(order.contact_phone) : ''}</div>` : ''}

    <hr class="sep-solid" />

    <table>
      <tr class="items-header">
        <td class="qty">Qté</td>
        <td class="desc">Article</td>
        <td class="pu">P.U.</td>
        <td class="amt">Total</td>
      </tr>
      ${itemsHtml}
    </table>

    <hr class="sep" />

    <table class="totals">
      <tr><td class="label">Sous-total HT</td><td class="val"><span class="amt-num">${esc(fmt(order.subtotal))}</span><span class="amt-cur">${esc(cur)}</span></td></tr>
      ${order.tax_rate > 0 ? `<tr><td class="label">TVA (${esc(String(order.tax_rate))}%)</td><td class="val"><span class="amt-num">${esc(fmt(order.tax_amount))}</span><span class="amt-cur">${esc(cur)}</span></td></tr>` : ''}
      <tr><td class="label big">TOTAL TTC</td><td class="val big"><span class="amt-num">${esc(fmt(order.total))}</span><span class="amt-cur">${esc(cur)}</span></td></tr>
    </table>

    ${order.notes ? `<hr class="sep" /><p class="notes"><b>Notes :</b> ${esc(order.notes)}</p>` : ''}
    <hr class="sep" />
    <div class="footer">${esc(settings?.invoice_footer || settings?.name || '')}</div>
  `;
}

const CUSTOMER_TICKET_CSS = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { font-family: 'Courier New', Courier, monospace; font-size: 12px; color: #000000; background: #ffffff !important; line-height: 1.35; }
  .company { text-align: center; font-weight: 900; font-size: 14.5px; letter-spacing: 0.6px; text-transform: uppercase; color: #000000; }
  .company-sub { text-align: center; font-size: 10.5px; font-weight: 700; color: #111111; margin-top: 1px; }
  .title   { text-align: center; font-weight: 900; font-size: 13.5px; letter-spacing: 1px; text-transform: uppercase; margin-top: 2px; color: #000000; }
  .meta    { text-align: center; font-size: 11px; font-weight: 700; color: #111111; margin-top: 2px; }
  .customer{ font-size: 12px; text-align: center; font-weight: 800; color: #000000; margin-top: 3px; }
  .sep       { border: none; border-top: 1px dashed #000000; margin: 5px 0; }
  .sep-solid { border: none; border-top: 2px solid #000000; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; background: #ffffff !important; }
  td { padding: 2.5px 2px; vertical-align: top; font-size: 11.5px; font-weight: 700; background: #ffffff !important; color: #000000; }
  .items-header td { font-weight: 900; font-size: 10px; text-transform: uppercase; border-bottom: 1.5px solid #000000; padding-bottom: 3px; }
  .qty  { width: 11%; text-align: center; }
  .desc { width: 45%; }
  .pu   { width: 21%; text-align: right; white-space: nowrap; }
  .amt  { width: 23%; text-align: right; white-space: nowrap; }
  .totals { margin-top: 4px; }
  .totals td { padding: 2px 2px; }
  .totals .label { text-align: left; }
  .totals .val   { text-align: right; font-weight: 700; white-space: nowrap; }
  .totals .big   { font-weight: 900; font-size: 14px; border-top: 1px solid #000000; padding-top: 4px; }
  .amt-num { display: inline-block; }
  .amt-cur { display: inline-block; margin-left: 4px; font-size: 10.5px; }
  .notes { font-size: 11px; color: #111111; }
  .footer { text-align: center; font-size: 10px; font-weight: 700; color: #222222; margin-top: 6px; }
`;

export function OrderDetail({
  orderId,
  fetchOne,
  onNavigate,
  onValidate,
  onConvertToReceipt,
  onSettleSale,
  onFindSaleForOrder,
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
  const [resolvedRemoteSale, setResolvedRemoteSale] = useState<PosSale | null>(null);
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

  useEffect(() => {
    if (!isQzConnected()) {
      void connectQzTray(600);
    }
  }, []);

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

  const linkedCashReceiptFromList = useMemo(() => {
    if (!order) return null;
    return (
      posSales.find(
        s =>
          (s.notes && s.notes.includes(order.order_number)) ||
          (order.notes && order.notes.includes(s.sale_number)),
      ) ?? null
    );
  }, [order, posSales]);

  useEffect(() => {
    let active = true;
    if (!order || order.status !== 'convertie' || linkedCashReceiptFromList || !onFindSaleForOrder) {
      return;
    }
    void onFindSaleForOrder(order.order_number, order.notes).then(found => {
      if (active && found) setResolvedRemoteSale(found);
    });
    return () => {
      active = false;
    };
  }, [order?.id, order?.status, order?.order_number, order?.notes, linkedCashReceiptFromList, onFindSaleForOrder]);

  const linkedCashReceipt = linkedCashReceiptFromList ?? resolvedRemoteSale;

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

  async function triggerCustomerTicketPrint() {
    if (!customerTicketHtml) return;
    await printInIframeAsync(customerTicketHtml);
    setShowCustomerTicketModal(false);
    onNavigate({ page: 'orders' });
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
    void printOrderCashReceipt80mm(
      { ...sale, customer: sale.customer ?? order.customer },
      settings,
      products,
      order.order_number,
    );
  }

  async function handleMarkPrinted(itemIds: string[]) {
    if (onMarkItemsPrinted) {
      await onMarkItemsPrinted(itemIds);
    }
    await reloadOrder();
  }

  async function exportOrderPdf() {
    if (!order || !customerTicketHtml) return;
    setPdfSaving(true);
    setPdfError(null);
    try {
      await exportHtmlToPdf(customerTicketHtml, `bon_commande_${order.order_number}.pdf`, 'receipt');
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Erreur lors de la génération du PDF 80mm.');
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
            title="Aperçu et impression du bon de commande 80mm"
          >
            <Printer className="h-3.5 w-3.5" />
            Bon 80mm
          </button>
          <button
            onClick={exportOrderPdf}
            disabled={pdfSaving}
            className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
            title="Télécharger le bon de commande au format PDF 80mm"
          >
            <FileDown className="h-4 w-4" /> {pdfSaving ? 'PDF…' : 'PDF 80mm'}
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
      {order.status === 'convertie' && linkedCashReceipt && (() => {
        const payStatus = getPosSalePaymentStatus(linkedCashReceipt);
        const cur = settings?.currency ?? 'FCFA';
        const isUnsettled = payStatus.remaining > 0;
        return (
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              isUnsettled
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-emerald-200 bg-emerald-50 text-emerald-950'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <Receipt className={`h-4 w-4 shrink-0 ${isUnsettled ? 'text-amber-600' : 'text-emerald-600'}`} />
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
              {payStatus.status === 'non_regle' ? (
                <button
                  type="button"
                  onClick={() => setAutoCreatedSale(linkedCashReceipt)}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-200/80 px-2.5 py-0.5 text-[11px] font-bold text-amber-900 hover:bg-amber-300/80 transition"
                  title="Cliquer pour régler ce reçu"
                >
                  <Clock className="h-3 w-3" />
                  Non réglé · {fmt(payStatus.remaining)} {cur}
                </button>
              ) : payStatus.status === 'partiel' ? (
                <button
                  type="button"
                  onClick={() => setAutoCreatedSale(linkedCashReceipt)}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-200/80 px-2.5 py-0.5 text-[11px] font-bold text-amber-900 hover:bg-amber-300/80 transition"
                  title="Cliquer pour compléter le règlement"
                >
                  <Clock className="h-3 w-3" />
                  Partiel · Reste {fmt(payStatus.remaining)} {cur}
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-200/80 px-2.5 py-0.5 text-[11px] font-bold text-emerald-900">
                  <CheckCircle2 className="h-3 w-3" />
                  Réglé
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isUnsettled && onSettleSale && (
                <button
                  type="button"
                  onClick={() => setAutoCreatedSale(linkedCashReceipt)}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-500 active:scale-95 transition"
                >
                  <Banknote className="h-3.5 w-3.5" />
                  Régler le reçu
                </button>
              )}
              <button
                type="button"
                onClick={() => printLinkedReceipt(linkedCashReceipt)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  isUnsettled
                    ? 'border border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
                    : 'bg-emerald-600 text-white hover:bg-emerald-500'
                }`}
              >
                <Printer className="h-3.5 w-3.5" />
                Imprimer le reçu (80mm)
              </button>
              <button
                type="button"
                onClick={() => void exportLinkedReceiptPdf(linkedCashReceipt)}
                disabled={receiptPdfSaving}
                className={`flex items-center gap-1.5 rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                  isUnsettled
                    ? 'border-amber-300 text-amber-900 hover:bg-amber-100'
                    : 'border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                }`}
              >
                <FileDown className="h-3.5 w-3.5" />
                {receiptPdfSaving ? 'PDF…' : 'PDF reçu (80mm)'}
              </button>
            </div>
          </div>
        );
      })()}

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
        {order.status === 'convertie' &&
          linkedCashReceipt &&
          getPosSalePaymentStatus(linkedCashReceipt).remaining > 0 &&
          onSettleSale && (
            <button
              type="button"
              onClick={() => setAutoCreatedSale(linkedCashReceipt)}
              className="flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 active:scale-95 transition"
            >
              <Banknote className="h-4 w-4" />
              Régler le reçu de caisse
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
          onAllPrinted={() => {
            setDispatchMode(null);
            onNavigate({ page: 'orders' });
          }}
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
                  <h2 className="text-sm font-bold text-gray-900">Bon de commande (80mm)</h2>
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

      {/* Convert validated order or settle linked POS cash receipt modal */}
      {((showConvertModal && onConvertToReceipt) || autoCreatedSale) && (
        <ConvertOrderToReceiptModal
          order={order}
          activeCaisse={activeCaisse}
          openCaisses={matchingOpenCaisses}
          settings={settings}
          products={products}
          initialSale={autoCreatedSale}
          onConvert={async (id, payload) => {
            if (!onConvertToReceipt) return null;
            const sale = await onConvertToReceipt(id, payload);
            await reloadOrder();
            return sale;
          }}
          onSettleSale={
            onSettleSale
              ? async (saleId, tenders) => {
                  const updated = await onSettleSale(saleId, tenders);
                  if (updated) setResolvedRemoteSale(updated);
                  return updated;
                }
              : undefined
          }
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
