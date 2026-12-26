import { useState } from 'react';
import {
  Search,
  PlusCircle,
  Eye,
  CheckCircle2,
  Receipt,
  Loader2,
  Trash2,
  Plus,
  Printer,
  LockOpen,
  AlertTriangle,
  Banknote,
  Clock,
} from 'lucide-react';
import type {
  Caisse,
  CompanySettings,
  Order,
  OrderStatus,
  PaymentMethod,
  PosSale,
  Product,
  ProductFamily,
  SalesLocation,
} from '../types';
import { ORDER_STATUS_LABELS } from '../types';
import type { Route } from '../App';
import type { CaisseWithUser } from '../hooks/useCaisses';
import { getPosSalePaymentStatus, type TenderInput } from '../hooks/usePosSales';
import { KitchenDispatchModal } from './KitchenDispatchModal';
import {
  ConvertOrderToReceiptModal,
  OpenCaisseQuickModal,
} from './ConvertOrderToReceiptModal';

interface OrdersPageProps {
  orders: Order[];
  products: Product[];
  families: ProductFamily[];
  settings: CompanySettings | null;
  onNavigate: (r: Route) => void;
  onValidate: (id: string, caisseOverride?: Caisse) => Promise<PosSale | null>;
  onConvertToReceipt: (
    orderId: string,
    payload: { caisse_id: string; tenders: TenderInput[]; notes?: string },
  ) => Promise<PosSale | null>;
  onSettleSale?: (saleId: string, tenders: TenderInput[]) => Promise<PosSale | null>;
  onFindSaleForOrder?: (orderNumber: string, orderNotes?: string | null) => Promise<PosSale | null>;
  onUpdateSalePaymentMethod?: (saleId: string, method: PaymentMethod, reference?: string, amount?: number) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onMarkItemsPrinted?: (itemIds: string[]) => Promise<void>;
  canValidate: boolean;
  activeCaisse: Caisse | null;
  openCaisses: CaisseWithUser[];
  onOpenCaisse: (input: { opening_amount?: number; notes?: string; location_id?: string | null }) => Promise<Caisse>;
  locations: SalesLocation[];
  activeLocationId: string | null;
  posSales?: PosSale[];
}

const STATUSES: OrderStatus[] = ['brouillon', 'validee', 'convertie', 'annulee'];

function fmt(n: number) {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'XOF', maximumFractionDigits: 0 })
    .format(n)
    .replace(/[\u202F\u00A0]/g, ' ');
}

const STATUS_STYLES: Record<OrderStatus, string> = {
  brouillon: 'bg-gray-100 text-gray-600 ring-gray-200',
  validee: 'bg-blue-50 text-blue-700 ring-blue-200',
  convertie: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  annulee: 'bg-red-50 text-red-600 ring-red-200',
};

export function OrdersPage({
  orders,
  products,
  families,
  settings,
  onNavigate,
  onValidate,
  onConvertToReceipt,
  onSettleSale,
  onFindSaleForOrder,
  onUpdateSalePaymentMethod,
  onDelete,
  onMarkItemsPrinted,
  canValidate,
  activeCaisse,
  openCaisses,
  onOpenCaisse,
  locations,
  activeLocationId,
  posSales = [],
}: OrdersPageProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<OrderStatus | 'all'>('all');
  const [validatingId, setValidatingId] = useState<string | null>(null);
  const [loadingSaleOrderId, setLoadingSaleOrderId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [dispatchOrderId, setDispatchOrderId] = useState<string | null>(null);
  const [convertOrderId, setConvertOrderId] = useState<string | null>(null);
  const [autoReceiptModal, setAutoReceiptModal] = useState<{ order: Order; sale: PosSale } | null>(null);
  const [openCaissePrompt, setOpenCaissePrompt] = useState<{
    reason?: string;
    pendingAction?: { type: 'validate' | 'convert'; orderId: string };
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const currency = settings?.currency ?? 'FCFA';
  const hasAnyOpenCaisse = Boolean(activeCaisse) || openCaisses.length > 0;

  function getOpenCaissesForOrder(order: Order): CaisseWithUser[] {
    const matching = openCaisses.filter(
      c => !order.location_id || !c.location_id || c.location_id === order.location_id,
    );
    if (activeCaisse && !matching.some(c => c.id === activeCaisse.id)) {
      return [activeCaisse as CaisseWithUser, ...matching];
    }
    return matching;
  }

  function hasOpenCaisseForOrder(order: Order): boolean {
    if (activeCaisse && (!order.location_id || !activeCaisse.location_id || activeCaisse.location_id === order.location_id)) {
      return true;
    }
    return getOpenCaissesForOrder(order).length > 0;
  }

  function findLinkedSale(order: Order): PosSale | null {
    if (order.status !== 'convertie' || posSales.length === 0) return null;
    return (
      posSales.find(
        s =>
          (s.notes && s.notes.includes(order.order_number)) ||
          (order.notes && order.notes.includes(s.sale_number)),
      ) ?? null
    );
  }

  async function openReceiptForOrder(order: Order, existingSale?: PosSale | null) {
    setActionError(null);
    if (existingSale) {
      setAutoReceiptModal({ order, sale: existingSale });
      return;
    }
    if (!onFindSaleForOrder) return;
    setLoadingSaleOrderId(order.id);
    try {
      const found = await onFindSaleForOrder(order.order_number, order.notes);
      if (found) {
        setAutoReceiptModal({ order, sale: found });
      } else {
        setActionError(`Reçu de caisse introuvable pour la commande ${order.order_number}.`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur lors du chargement du reçu.');
    } finally {
      setLoadingSaleOrderId(null);
    }
  }

  const filtered = orders
    .filter(o => {
      const matchStatus = statusFilter === 'all' || o.status === statusFilter;
      const matchQuery =
        o.order_number.toLowerCase().includes(query.toLowerCase()) ||
        (o.customer?.name ?? '').toLowerCase().includes(query.toLowerCase());
      return matchStatus && matchQuery;
    })
    .sort((a, b) => {
      const tA = new Date(a.created_at || a.date || 0).getTime() || 0;
      const tB = new Date(b.created_at || b.date || 0).getTime() || 0;
      if (tB !== tA) return tB - tA;
      const dA = new Date(a.date || 0).getTime() || 0;
      const dB = new Date(b.date || 0).getTime() || 0;
      if (dB !== dA) return dB - dA;
      return (b.order_number ?? '').localeCompare(a.order_number ?? '');
    });

  const totalFiltered = filtered.reduce((s, o) => s + o.total, 0);
  const dispatchOrder = dispatchOrderId ? orders.find(o => o.id === dispatchOrderId) ?? null : null;
  const convertOrder = convertOrderId ? orders.find(o => o.id === convertOrderId) ?? null : null;

  async function handleValidate(order: Order, caisseOverride?: Caisse) {
    setActionError(null);
    if (!caisseOverride && !hasOpenCaisseForOrder(order)) {
      setOpenCaissePrompt({
        reason: `Une caisse doit être ouverte avant de valider la commande ${order.order_number} (elle sera automatiquement convertie en reçu de caisse).`,
        pendingAction: { type: 'validate', orderId: order.id },
      });
      return;
    }
    setValidatingId(order.id);
    try {
      const sale = await onValidate(order.id, caisseOverride);
      if (sale) {
        setAutoReceiptModal({ order, sale });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur lors de la validation de la commande.');
    } finally {
      setValidatingId(null);
    }
  }

  function handleOpenConvert(order: Order) {
    setActionError(null);
    if (!hasOpenCaisseForOrder(order)) {
      setOpenCaissePrompt({
        reason: `Ouvrez une caisse pour convertir la commande ${order.order_number} en reçu de caisse.`,
        pendingAction: { type: 'convert', orderId: order.id },
      });
      return;
    }
    setConvertOrderId(order.id);
  }

  async function handleDelete(id: string) {
    if (!onDelete) return;
    setDeletingId(id);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-gray-900">Commandes</h1>
          <p className="text-sm text-gray-400">
            {orders.length} commande{orders.length > 1 ? 's' : ''} · Envoi par imprimante et encaissement en reçu de caisse
          </p>
        </div>
        <button
          onClick={() => onNavigate({ page: 'order-form' })}
          className="flex items-center gap-2 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-500 transition active:scale-95"
        >
          <PlusCircle className="h-4 w-4" /> Nouvelle commande
        </button>
      </div>

      {/* Caisse status banner */}
      {hasAnyOpenCaisse ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              <strong>Caisse ouverte</strong>
              {activeCaisse?.opened_at
                ? ` depuis ${new Date(activeCaisse.opened_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
                : openCaisses.length > 0
                  ? ` (${openCaisses.length} caisse${openCaisses.length > 1 ? 's' : ''} active${openCaisses.length > 1 ? 's' : ''})`
                  : ''}
              {' '}— la validation d'une commande la convertit automatiquement en reçu de caisse.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate({ page: 'pos' })}
            className="font-semibold text-emerald-700 hover:text-emerald-900 hover:underline"
          >
            Aller à la caisse
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>Caisse fermée :</strong> une caisse doit être ouverte avant de valider une commande et la convertir en reçu de caisse.
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              setOpenCaissePrompt({
                reason: 'Ouvrez une caisse pour pouvoir valider vos commandes et émettre les reçus de caisse.',
              })
            }
            className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 transition"
          >
            <LockOpen className="h-3.5 w-3.5" />
            Ouvrir la caisse
          </button>
        </div>
      )}

      {actionError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {actionError}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Numéro, client / table…"
            className="w-full rounded-lg border border-gray-300 bg-gray-100 py-2 pl-9 pr-4 text-sm text-gray-800 placeholder-gray-400 outline-none focus:border-blue-500"
          />
        </div>
        <div className="flex gap-1 rounded-lg border border-gray-300 bg-gray-100 p-1">
          <button
            onClick={() => setStatusFilter('all')}
            className={`rounded-md px-3 py-1 text-xs font-medium transition ${statusFilter === 'all' ? 'bg-gray-200 text-gray-900' : 'text-gray-500 hover:text-gray-800'}`}
          >
            Toutes
          </button>
          {STATUSES.map(s => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`rounded-md px-3 py-1 text-xs font-medium transition ${statusFilter === s ? 'bg-gray-200 text-gray-900' : 'text-gray-500 hover:text-gray-800'}`}
            >
              {ORDER_STATUS_LABELS[s]}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-gray-200">
        {filtered.length === 0 ? (
          <div className="py-14 text-center text-sm text-gray-400">
            {query || statusFilter !== 'all' ? 'Aucune commande correspondante.' : 'Aucune commande. Créez votre première commande.'}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    {['Numéro', 'Client / Table', 'Serveur / Comm.', 'Date', 'Total', 'Statut & Imprimantes', ''].map(h => (
                      <th key={h} className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-400 first:pl-5">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {filtered.map(o => {
                    const unprintedCount = (o.items ?? []).filter(i => !i.printed_at).length;
                    const canAddItems = o.status === 'brouillon' || o.status === 'validee';
                    const caisseReady = hasOpenCaisseForOrder(o);
                    const linkedSale = findLinkedSale(o);
                    const linkedPayStatus = linkedSale ? getPosSalePaymentStatus(linkedSale) : null;
                    return (
                      <tr key={o.id} className="group bg-white hover:bg-gray-50">
                        <td className="px-4 py-3 pl-5 font-mono text-xs font-semibold text-blue-600">
                          <button
                            type="button"
                            onClick={() => onNavigate({ page: 'order-detail', id: o.id })}
                            className="hover:underline"
                          >
                            {o.order_number}
                          </button>
                        </td>
                        <td className="px-4 py-3 font-medium text-gray-800">{o.customer?.name ?? '—'}</td>
                        <td className="px-4 py-3 text-gray-500">{o.commercial?.name ?? '—'}</td>
                        <td className="px-4 py-3 tabular-nums text-gray-500">{new Date(o.date).toLocaleDateString('fr-FR')}</td>
                        <td className="px-4 py-3 tabular-nums font-semibold text-gray-900">{fmt(o.total)}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${STATUS_STYLES[o.status]}`}>
                              {ORDER_STATUS_LABELS[o.status]}
                            </span>
                            {linkedPayStatus && linkedPayStatus.status === 'non_regle' && (
                              <button
                                type="button"
                                onClick={() => void openReceiptForOrder(o, linkedSale)}
                                className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-300 hover:bg-amber-100 transition"
                                title="Cliquer pour régler le reçu de caisse"
                              >
                                <Clock className="h-3 w-3" />
                                Non réglé
                              </button>
                            )}
                            {linkedPayStatus && linkedPayStatus.status === 'partiel' && (
                              <button
                                type="button"
                                onClick={() => void openReceiptForOrder(o, linkedSale)}
                                className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-300 hover:bg-amber-100 transition"
                                title="Cliquer pour compléter le règlement"
                              >
                                <Clock className="h-3 w-3" />
                                Partiel
                              </button>
                            )}
                            {linkedPayStatus && linkedPayStatus.status === 'regle' && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                                <CheckCircle2 className="h-3 w-3" />
                                Réglé
                              </span>
                            )}
                            {canAddItems && unprintedCount > 0 && (
                              <button
                                type="button"
                                onClick={() => setDispatchOrderId(o.id)}
                                className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-300 hover:bg-amber-100 transition"
                                title="Envoyer les nouveaux articles aux imprimantes"
                              >
                                <Printer className="h-3 w-3" />
                                {unprintedCount} à envoyer
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 pr-4">
                          <div className="flex items-center justify-end gap-1">
                            {canAddItems && (
                              <button
                                onClick={() => onNavigate({ page: 'order-form', editId: o.id })}
                                className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition"
                                title="Ajouter de nouveaux articles à cette commande"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Ajouter
                              </button>
                            )}
                            {o.status === 'brouillon' && canValidate && (
                              <button
                                onClick={() => void handleValidate(o)}
                                disabled={validatingId === o.id}
                                className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition disabled:opacity-50 ${
                                  caisseReady
                                    ? 'bg-blue-600 text-white hover:bg-blue-500'
                                    : 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                }`}
                                title={
                                  caisseReady
                                    ? 'Valider la commande'
                                    : 'Ouvrir une caisse avant de valider la commande'
                                }
                              >
                                {validatingId === o.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : caisseReady ? (
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                ) : (
                                  <LockOpen className="h-3.5 w-3.5" />
                                )}
                                Valider
                              </button>
                            )}
                            {o.status === 'validee' && (
                              <button
                                onClick={() => handleOpenConvert(o)}
                                className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500 transition"
                                title="Convertir en reçu de caisse"
                              >
                                <Receipt className="h-3.5 w-3.5" />
                                Reçu caisse
                              </button>
                            )}
                            {linkedSale && linkedPayStatus && linkedPayStatus.remaining > 0 && onSettleSale && (
                              <button
                                type="button"
                                onClick={() => void openReceiptForOrder(o, linkedSale)}
                                className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500 transition"
                                title={`Régler le reçu ${linkedSale.sale_number}`}
                              >
                                <Banknote className="h-3.5 w-3.5" />
                                Régler
                              </button>
                            )}
                            {!linkedSale &&
                              o.status === 'convertie' &&
                              Boolean(o.notes && /POS-[A-Z0-9-]+/i.test(o.notes)) &&
                              onSettleSale &&
                              onFindSaleForOrder && (
                                <button
                                  type="button"
                                  disabled={loadingSaleOrderId === o.id}
                                  onClick={() => void openReceiptForOrder(o, null)}
                                  className="flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition disabled:opacity-50"
                                  title="Ouvrir le reçu de caisse associé pour le régler ou l'imprimer"
                                >
                                  {loadingSaleOrderId === o.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Receipt className="h-3.5 w-3.5" />
                                  )}
                                  Reçu
                                </button>
                              )}
                            {o.status === 'brouillon' && onDelete && (
                              confirmDeleteId === o.id ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={deletingId === o.id}
                                    onClick={() => void handleDelete(o.id)}
                                    className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                                  >
                                    {deletingId === o.id ? '…' : 'Oui'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="rounded border border-gray-200 bg-white px-2 py-1 text-[11px] font-medium text-gray-600"
                                  >
                                    Non
                                  </button>
                                </span>
                              ) : (
                                <button
                                  onClick={() => setConfirmDeleteId(o.id)}
                                  className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500"
                                  title="Supprimer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )
                            )}
                            <button
                              onClick={() => onNavigate({ page: 'order-detail', id: o.id })}
                              className="rounded p-1.5 text-gray-500 hover:bg-gray-200 hover:text-gray-800"
                              title="Voir le détail"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-gray-200 bg-gray-50 px-5 py-3">
              <span className="text-xs text-gray-400">{filtered.length} commande{filtered.length > 1 ? 's' : ''}</span>
              <span className="text-xs text-gray-500">Total : <span className="font-semibold text-gray-900">{fmt(totalFiltered)}</span></span>
            </div>
          </>
        )}
      </div>

      {/* Quick printer dispatch modal directly from Orders list */}
      {dispatchOrder && (
        <KitchenDispatchModal
          order={dispatchOrder}
          products={products}
          families={families}
          settings={settings}
          onMarkItemsPrinted={onMarkItemsPrinted}
          onAllPrinted={() => setDispatchOrderId(null)}
          onClose={() => setDispatchOrderId(null)}
        />
      )}

      {/* Open caisse modal when trying to validate/convert without an open caisse */}
      {openCaissePrompt && (
        <OpenCaisseQuickModal
          reason={openCaissePrompt.reason}
          currency={currency}
          locations={locations}
          defaultLocationId={
            (openCaissePrompt.pendingAction
              ? orders.find(o => o.id === openCaissePrompt.pendingAction?.orderId)?.location_id
              : null) ?? activeLocationId
          }
          onOpenCaisse={onOpenCaisse}
          onSuccess={caisse => {
            const pending = openCaissePrompt.pendingAction;
            setOpenCaissePrompt(null);
            if (!pending) return;
            const target = orders.find(o => o.id === pending.orderId);
            if (!target) return;
            if (pending.type === 'validate') {
              void handleValidate(target, caisse);
            } else if (pending.type === 'convert') {
              setConvertOrderId(target.id);
            }
          }}
          onClose={() => setOpenCaissePrompt(null)}
        />
      )}

      {/* Convert validated order to POS cash receipt modal */}
      {convertOrder && (
        <ConvertOrderToReceiptModal
          order={convertOrder}
          activeCaisse={activeCaisse}
          openCaisses={getOpenCaissesForOrder(convertOrder)}
          settings={settings}
          products={products}
          onConvert={onConvertToReceipt}
          onSettleSale={onSettleSale}
          onUpdatePaymentMethod={onUpdateSalePaymentMethod}
          onOpenPos={() => onNavigate({ page: 'pos' })}
          onClose={() => setConvertOrderId(null)}
        />
      )}

      {/* Automatically created or unpaid cash receipt modal */}
      {autoReceiptModal && (
        <ConvertOrderToReceiptModal
          order={autoReceiptModal.order}
          activeCaisse={activeCaisse}
          openCaisses={getOpenCaissesForOrder(autoReceiptModal.order)}
          settings={settings}
          products={products}
          initialSale={autoReceiptModal.sale}
          onConvert={onConvertToReceipt}
          onSettleSale={onSettleSale}
          onUpdatePaymentMethod={onUpdateSalePaymentMethod}
          onOpenPos={() => onNavigate({ page: 'pos' })}
          onClose={() => setAutoReceiptModal(null)}
        />
      )}
    </div>
  );
}
