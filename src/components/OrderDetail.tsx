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
  Banknote,
  Trash2,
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
import { getPosSalePaymentStatus, type TenderInput } from '../hooks/usePosSales';
import { exportHtmlToPdf } from '../lib/pdf';
import { printInIframeAsync } from '../lib/printEngine';
import { buildOrderPos80mmBundle } from '../lib/pos80mmEngine';
import { resolveItemRouting } from '../lib/orderKitchenPrint';
import {
  connectQzTray,
  isQzConnected,
  tryPrintCashReceiptDirect80mm,
} from '../lib/directPrint';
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
  onRemoveItem?: (orderId: string, itemId: string) => Promise<Order | null>;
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

const STATUS_STYLES: Record<string, string> = {
  brouillon: 'bg-gray-100 text-gray-600 ring-gray-200',
  validee: 'bg-blue-50 text-blue-700 ring-blue-200',
  convertie: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  annulee: 'bg-red-50 text-red-600 ring-red-200',
};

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
  onRemoveItem,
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
  const [printingBon, setPrintingBon] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDeleteItemId, setConfirmDeleteItemId] = useState<string | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [dispatchMode, setDispatchMode] = useState<'new' | 'all' | null>(null);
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
      void connectQzTray(2500);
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

  const pos80mmBundle = useMemo(() => {
    if (!order) return null;
    return buildOrderPos80mmBundle(order, settings, products);
  }, [order, settings, products]);

  async function printCustomerCopy() {
    if (!order || !pos80mmBundle || printingBon) return;
    setPdfError(null);
    setPrintingBon(true);
    try {
      try {
        const sentDirect = await tryPrintCashReceiptDirect80mm({
          escposBase64: pos80mmBundle.escposBase64,
          html: pos80mmBundle.html,
          jobName: pos80mmBundle.jobName,
        });
        if (sentDirect) {
          onNavigate({ page: 'orders' });
          return;
        }
      } catch {
        // Fall back seamlessly to direct POS 80mm browser print
      }

      await printInIframeAsync(pos80mmBundle.html);
      onNavigate({ page: 'orders' });
    } finally {
      setPrintingBon(false);
    }
  }

  async function exportLinkedReceiptPdf(sale: PosSale) {
    if (!order) return;
    setReceiptPdfSaving(true);
    setPdfError(null);
    try {
      const html = buildOrderCashReceiptHtml(
        {
          ...sale,
          customer: sale.customer ?? order.customer,
          commercial: sale.commercial ?? order.commercial,
        },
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

  async function handleDeleteOrderItem(itemId: string) {
    if (!onRemoveItem || !order) return;
    setDeletingItemId(itemId);
    setActionError(null);
    try {
      const updated = await onRemoveItem(order.id, itemId);
      if (updated) {
        setOrder(updated);
      } else {
        await reloadOrder();
      }
      setConfirmDeleteItemId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Erreur lors de la suppression de l'article.");
      setConfirmDeleteItemId(null);
    } finally {
      setDeletingItemId(null);
    }
  }

  async function exportOrderPdf() {
    if (!order || !pos80mmBundle) return;
    setPdfSaving(true);
    setPdfError(null);
    try {
      await exportHtmlToPdf(pos80mmBundle.html, `bon_commande_${order.order_number}.pdf`, 'receipt');
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : 'Erreur lors de la génération du PDF POS 80mm.');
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
            onClick={() => void printCustomerCopy()}
            disabled={printingBon}
            className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
            title="Imprimer directement le bon de commande au format POS 80mm"
          >
            {printingBon ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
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
                <th className={`px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-400 ${canAddMoreItems && onRemoveItem ? '' : 'pr-5'}`}>Total</th>
                {canAddMoreItems && onRemoveItem && (
                  <th className="w-32 px-3 py-3 pr-5 text-right text-xs font-semibold uppercase tracking-wider text-gray-400">Action</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {routedItems.length === 0 ? (
                <tr>
                  <td colSpan={canAddMoreItems && onRemoveItem ? 7 : 6} className="px-5 py-8 text-center text-sm text-gray-400">
                    Aucun article dans cette commande.
                  </td>
                </tr>
              ) : (
                routedItems.map(({ item: it, familyName, printerName }) => (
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
                    <td className={`px-4 py-3 text-right tabular-nums font-semibold text-gray-900 ${canAddMoreItems && onRemoveItem ? '' : 'pr-5'}`}>{fmt(it.total)}</td>
                    {canAddMoreItems && onRemoveItem && (
                      <td className="px-3 py-3 pr-5 text-right">
                        {confirmDeleteItemId === it.id ? (
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              disabled={deletingItemId === it.id}
                              onClick={() => void handleDeleteOrderItem(it.id)}
                              className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2 py-1 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50 transition"
                            >
                              {deletingItemId === it.id ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                              {deletingItemId === it.id ? '…' : 'Supprimer'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingItemId === it.id}
                              onClick={() => setConfirmDeleteItemId(null)}
                              className="rounded-md border border-gray-200 p-1 text-gray-500 hover:bg-gray-100"
                              title="Annuler"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={deletingItemId !== null}
                            onClick={() => { setActionError(null); setConfirmDeleteItemId(it.id); }}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 hover:border-red-300 disabled:opacity-40 transition"
                            title="Supprimer cet article de la commande"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">Retirer</span>
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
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
            disabled={acting || routedItems.length === 0}
            className={`flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold active:scale-95 transition disabled:opacity-50 ${
              hasOpenCaisse
                ? 'bg-blue-600 text-white hover:bg-blue-500'
                : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
            }`}
            title={
              routedItems.length === 0
                ? 'Ajoutez au moins un article avant de valider'
                : hasOpenCaisse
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
            disabled={acting || routedItems.length === 0}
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
