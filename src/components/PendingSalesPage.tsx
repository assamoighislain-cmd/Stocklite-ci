import { useState, useMemo } from 'react';
import {
  RefreshCw, Trash2, ShoppingCart, WifiOff, CheckCircle2, AlertCircle,
  Clock, CloudOff, Users, Layers, RotateCcw, CheckCheck,
} from 'lucide-react';
import type { QueuedSale, QueuedCustomer, QueuedOp, OpType } from '../lib/offlineDb';
import type { CreateSaleInput } from '../hooks/usePosSales';

function fmt(n: number, currency: string): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n) + ' ' + currency;
}

const OP_LABELS: Record<OpType, string> = {
  invoice: 'Facture client',
  order: 'Commande client',
  deliveryNote: 'Bon de réception fournisseur',
  validateDeliveryNote: 'Validation de réception',
  deleteDeliveryNote: 'Suppression de réception',
  stockTransfer: 'Transfert inter-boutiques',
  dotation: 'Dotation interne',
  supplier: 'Fiche fournisseur',
  supplierPayment: 'Règlement fournisseur',
  commercial: 'Fiche commercial',
  productFamily: 'Famille d’articles',
  priceType: 'Type de prix',
  salesLocation: 'Boutique / Point de vente',
  customUnit: 'Unité de mesure',
  caisseClosing: 'Clôture / Point de caisse',
  cashOp: 'Opération de trésorerie',
  settings: 'Paramètres entreprise',
  product: 'Fiche article',
  stockMovement: 'Mouvement de stock',
  payment: 'Règlement client',
  deconditioning: 'Déconditionnement',
  accountingEntry: 'Écriture comptable',
  heldCart: 'Panier en attente',
  caisse: 'Ouverture / Fermeture caisse',
};

function describeOpPayload(op: OpType, payload: unknown, currency: string): string {
  if (!payload || typeof payload !== 'object') return OP_LABELS[op] ?? op;
  const p = payload as Record<string, unknown>;

  switch (op) {
    case 'invoice': {
      const inv = p.invoice as Record<string, unknown> | undefined;
      if (inv) {
        const num = typeof inv.invoice_number === 'string' ? inv.invoice_number : 'Facture';
        const total = typeof inv.total === 'number' ? ` · ${fmt(inv.total, currency)}` : '';
        return `${num}${total}`;
      }
      break;
    }
    case 'order': {
      const ord = p.order as Record<string, unknown> | undefined;
      if (ord) {
        const num = typeof ord.order_number === 'string' ? ord.order_number : 'Commande';
        const total = typeof ord.total === 'number' ? ` · ${fmt(ord.total, currency)}` : '';
        return `${num}${total}`;
      }
      break;
    }
    case 'product': {
      const name = typeof p.name === 'string' ? p.name : typeof (p.data as Record<string, unknown> | undefined)?.name === 'string' ? String((p.data as Record<string, unknown>).name) : '';
      return name ? `Article : ${name}` : 'Création / Modification article';
    }
    case 'stockMovement': {
      const qty = typeof p.quantity === 'number' ? p.quantity : null;
      const reason = typeof p.reason === 'string' && p.reason ? ` (${p.reason})` : '';
      return qty !== null ? `Quantité : ${qty > 0 ? `+${qty}` : qty}${reason}` : 'Ajustement de stock';
    }
    case 'payment':
    case 'supplierPayment': {
      const amount = typeof p.amount === 'number' ? fmt(p.amount, currency) : '';
      const method = typeof p.method === 'string' ? ` · ${p.method}` : '';
      return amount ? `Montant : ${amount}${method}` : OP_LABELS[op];
    }
    case 'deliveryNote': {
      const note = p.note as Record<string, unknown> | undefined;
      if (note) {
        const num = typeof note.note_number === 'string' ? note.note_number : 'Bon';
        const total = typeof note.total_amount === 'number' ? ` · ${fmt(note.total_amount, currency)}` : '';
        return `${num}${total}`;
      }
      break;
    }
    case 'supplier':
    case 'commercial':
    case 'productFamily':
    case 'priceType':
    case 'salesLocation': {
      const name = typeof p.name === 'string' ? p.name : '';
      return name || OP_LABELS[op];
    }
    case 'cashOp': {
      const label = typeof p.label === 'string' ? p.label : typeof p.description === 'string' ? p.description : '';
      const amount = typeof p.amount === 'number' ? ` · ${fmt(p.amount, currency)}` : '';
      return `${label || 'Opération caisse'}${amount}`;
    }
    case 'caisse': {
      const action = typeof p.action === 'string' ? p.action : '';
      return action === 'close' ? 'Fermeture de session caisse' : 'Ouverture de session caisse';
    }
    default:
      break;
  }
  return OP_LABELS[op] ?? op;
}

type FilterTab = 'all' | 'sales' | 'ops' | 'customers' | 'errors';

type UnifiedQueueItem =
  | { kind: 'sale'; localId: string; createdAt: string; status: QueuedSale['status']; error?: string; sale: QueuedSale }
  | { kind: 'customer'; localId: string; createdAt: string; status: QueuedCustomer['status']; error?: string; customer: QueuedCustomer }
  | { kind: 'op'; localId: string; createdAt: string; status: QueuedOp['status']; error?: string; opItem: QueuedOp };

export interface PendingSalesPageProps {
  queuedSales: QueuedSale[];
  queuedCustomers: QueuedCustomer[];
  queuedOps: QueuedOp[];
  isOnline: boolean;
  pendingCount: number;
  errorCount: number;
  lastSyncedAt: string | null;
  syncing: boolean;
  onSync: () => Promise<unknown>;
  onCancelSale: (localId: string) => Promise<void>;
  onCancelCustomer: (localId: string) => Promise<void>;
  onCancelOp: (localId: string) => Promise<void>;
  onRetryItem: (kind: 'sale' | 'customer' | 'op', localId: string) => Promise<void>;
  currency: string;
}

export function PendingSalesPage({
  queuedSales,
  queuedCustomers,
  queuedOps,
  isOnline,
  pendingCount,
  errorCount,
  lastSyncedAt,
  syncing,
  onSync,
  onCancelSale,
  onCancelCustomer,
  onCancelOp,
  onRetryItem,
  currency,
}: PendingSalesPageProps) {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const unifiedItems = useMemo<UnifiedQueueItem[]>(() => {
    const list: UnifiedQueueItem[] = [
      ...queuedSales.map(sale => ({
        kind: 'sale' as const,
        localId: sale.localId,
        createdAt: sale.createdAt,
        status: sale.status,
        error: sale.error,
        sale,
      })),
      ...queuedOps.map(opItem => ({
        kind: 'op' as const,
        localId: opItem.localId,
        createdAt: opItem.createdAt,
        status: opItem.status,
        error: opItem.error,
        opItem,
      })),
      ...queuedCustomers.map(customer => ({
        kind: 'customer' as const,
        localId: customer.localId,
        createdAt: customer.createdAt,
        status: customer.status,
        error: customer.error,
        customer,
      })),
    ];
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [queuedSales, queuedOps, queuedCustomers]);

  const filteredItems = useMemo(() => {
    switch (filter) {
      case 'sales':
        return unifiedItems.filter(i => i.kind === 'sale');
      case 'ops':
        return unifiedItems.filter(i => i.kind === 'op');
      case 'customers':
        return unifiedItems.filter(i => i.kind === 'customer');
      case 'errors':
        return unifiedItems.filter(i => i.status === 'error');
      default:
        return unifiedItems;
    }
  }, [unifiedItems, filter]);

  const salesTotalAmount = useMemo(() => {
    return queuedSales.reduce((acc, s) => {
      const payload = s.payload as CreateSaleInput;
      const itemsSum = (payload?.items ?? []).reduce((sum, i) => sum + i.quantity * i.unit_price, 0);
      return acc + itemsSum;
    }, 0);
  }, [queuedSales]);

  async function handleCancel(item: UnifiedQueueItem) {
    setBusyId(item.localId);
    try {
      if (item.kind === 'sale') await onCancelSale(item.localId);
      else if (item.kind === 'customer') await onCancelCustomer(item.localId);
      else await onCancelOp(item.localId);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRetry(item: UnifiedQueueItem) {
    setBusyId(item.localId);
    try {
      await onRetryItem(item.kind, item.localId);
    } finally {
      setBusyId(null);
    }
  }

  const tabs: { id: FilterTab; label: string; count: number }[] = [
    { id: 'all', label: 'Tout', count: unifiedItems.length },
    { id: 'sales', label: 'Ventes caisse', count: queuedSales.length },
    { id: 'ops', label: 'Opérations métier', count: queuedOps.length },
    { id: 'customers', label: 'Clients', count: queuedCustomers.length },
    ...(errorCount > 0 ? [{ id: 'errors' as const, label: 'En erreur', count: errorCount }] : []),
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Synchronisation hors ligne</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Suivi des ventes, opérations et fiches enregistrées localement avant envoi vers le serveur
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
            isOnline
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-amber-200 bg-amber-50 text-amber-800'
          }`}>
            {isOnline ? <CheckCircle2 className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {isOnline ? 'Connexion active · Temps réel' : 'Mode hors ligne actif'}
          </div>

          {isOnline && pendingCount > 0 && (
            <button
              onClick={() => { void onSync(); }}
              disabled={syncing}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-500 disabled:opacity-50 transition"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Synchronisation…' : 'Tout synchroniser'}
            </button>
          )}
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Ventes caisse en attente</span>
            <ShoppingCart className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{queuedSales.length}</p>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
            {queuedSales.length > 0 ? fmt(salesTotalAmount, currency) : 'Aucun ticket en file'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Opérations métier</span>
            <Layers className="h-4 w-4 text-blue-500" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{queuedOps.length}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            Factures, commandes, stock, caisse
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Nouveaux clients</span>
            <Users className="h-4 w-4 text-indigo-500" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{queuedCustomers.length}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            Synchronisés avant les ventes liées
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Dernière synchronisation</span>
            <CheckCheck className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-base font-bold text-slate-900 tabular-nums">
            {lastSyncedAt
              ? new Date(lastSyncedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
              : '—'}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
            {lastSyncedAt
              ? new Date(lastSyncedAt).toLocaleDateString('fr-FR')
              : 'Automatique dès retour réseau'}
          </p>
        </div>
      </div>

      {!isOnline && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <CloudOff className="h-4 w-4 shrink-0 text-amber-600" />
          <span>
            Vous travaillez actuellement hors connexion. Vos ventes, factures, commandes et mouvements sont sauvegardés sur cet appareil et seront envoyés automatiquement dès le rétablissement d’Internet.
          </span>
        </div>
      )}

      {/* Filter Tabs */}
      {unifiedItems.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 pb-2">
          {tabs.map(tab => {
            const active = filter === tab.id;
            const isErrTab = tab.id === 'errors';
            return (
              <button
                key={tab.id}
                onClick={() => setFilter(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition whitespace-nowrap ${
                  active
                    ? isErrTab
                      ? 'bg-red-600 text-white'
                      : 'bg-slate-900 text-white'
                    : isErrTab
                      ? 'bg-red-50 text-red-700 hover:bg-red-100'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`rounded px-1.5 py-0.2 text-[11px] tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-200/70 text-slate-700'
                }`}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Queue List */}
      {filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white py-16 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 mb-3">
            <CheckCircle2 className="h-7 w-7 text-emerald-600" />
          </div>
          <h3 className="text-sm font-semibold text-slate-800">
            {unifiedItems.length === 0 ? 'Toutes vos données sont synchronisées' : 'Aucun élément dans ce filtre'}
          </h3>
          <p className="text-xs text-slate-500 mt-1 max-w-md">
            {unifiedItems.length === 0
              ? 'Aucune vente ni opération hors ligne en attente. Les mises à jour entre vos appareils s’effectuent en temps réel.'
              : 'Sélectionnez un autre onglet pour consulter les éléments restants.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredItems.map((entry) => {
            const isError = entry.status === 'error';
            const isSyncingItem = entry.status === 'syncing' || syncing;
            const isBusy = busyId === entry.localId;

            if (entry.kind === 'sale') {
              const sale = entry.sale;
              const payload = sale.payload as CreateSaleInput;
              const total = (payload?.items ?? []).reduce((s, i) => s + i.quantity * i.unit_price, 0);
              const itemCount = payload?.items?.length ?? 0;

              return (
                <div
                  key={`sale-${sale.localId}`}
                  className={`rounded-xl border bg-white p-4 transition ${
                    isError ? 'border-red-200' : entry.status === 'syncing' ? 'border-blue-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className={`flex h-10 w-10 items-center justify-center rounded-lg shrink-0 ${
                        isError ? 'bg-red-50' : entry.status === 'syncing' ? 'bg-blue-50' : 'bg-amber-50'
                      }`}>
                        {isError ? (
                          <AlertCircle className="h-5 w-5 text-red-600" />
                        ) : entry.status === 'syncing' ? (
                          <RefreshCw className="h-5 w-5 text-blue-600 animate-spin" />
                        ) : (
                          <ShoppingCart className="h-5 w-5 text-amber-600" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                            Vente caisse {sale.saleNumber ? `· ${sale.saleNumber}` : ''}
                          </span>
                          <span className="text-sm font-bold text-slate-900 tabular-nums">
                            {fmt(total, currency)}
                          </span>
                          <span className="text-xs text-slate-400">·</span>
                          <span className="text-xs text-slate-600 tabular-nums">{itemCount} article(s)</span>
                          <StatusBadge status={sale.status} />
                        </div>

                        <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-400 tabular-nums">
                          <Clock className="h-3 w-3" />
                          {new Date(sale.createdAt).toLocaleString('fr-FR')}
                        </div>

                        {isError && sale.error && (
                          <p className="mt-2 text-xs text-red-700 bg-red-50 border border-red-100 rounded-lg px-2.5 py-1.5">
                            {sale.error}
                          </p>
                        )}

                        {payload?.items?.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {payload.items.slice(0, 4).map((item, idx) => (
                              <span key={idx} className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700 truncate max-w-[180px]">
                                {item.quantity}× {item.description}
                              </span>
                            ))}
                            {payload.items.length > 4 && (
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">
                                +{payload.items.length - 4} autre(s)
                              </span>
                            )}
                          </div>
                        )}

                        {payload?.tenders?.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {payload.tenders.map((t, idx) => (
                              <span key={idx} className="rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 tabular-nums">
                                {t.method} : {fmt(t.amount, currency)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <ItemActions
                      isError={isError}
                      isOnline={isOnline}
                      disabled={isBusy || isSyncingItem}
                      onRetry={() => handleRetry(entry)}
                      onCancel={() => handleCancel(entry)}
                    />
                  </div>
                </div>
              );
            }

            if (entry.kind === 'customer') {
              const c = entry.customer;
              return (
                <div
                  key={`cust-${c.localId}`}
                  className={`rounded-xl border bg-white p-4 transition ${
                    isError ? 'border-red-200' : entry.status === 'syncing' ? 'border-blue-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className={`flex h-10 w-10 items-center justify-center rounded-lg shrink-0 ${
                        isError ? 'bg-red-50' : 'bg-indigo-50'
                      }`}>
                        {isError ? (
                          <AlertCircle className="h-5 w-5 text-red-600" />
                        ) : (
                          <Users className="h-5 w-5 text-indigo-600" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Nouveau client</span>
                          <span className="text-sm font-bold text-slate-900">{c.payload.name}</span>
                          {c.payload.phone && (
                            <span className="text-xs text-slate-500 tabular-nums">· {c.payload.phone}</span>
                          )}
                          <StatusBadge status={c.status} />
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-400 tabular-nums">
                          <Clock className="h-3 w-3" />
                          {new Date(c.createdAt).toLocaleString('fr-FR')}
                        </div>
                        {isError && c.error && (
                          <p className="mt-2 text-xs text-red-700 bg-red-50 border border-red-100 rounded-lg px-2.5 py-1.5">
                            {c.error}
                          </p>
                        )}
                      </div>
                    </div>

                    <ItemActions
                      isError={isError}
                      isOnline={isOnline}
                      disabled={isBusy || isSyncingItem}
                      onRetry={() => handleRetry(entry)}
                      onCancel={() => handleCancel(entry)}
                    />
                  </div>
                </div>
              );
            }

            const opItem = entry.opItem;
            return (
              <div
                key={`op-${opItem.localId}`}
                className={`rounded-xl border bg-white p-4 transition ${
                  isError ? 'border-red-200' : entry.status === 'syncing' ? 'border-blue-200' : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className={`flex h-10 w-10 items-center justify-center rounded-lg shrink-0 ${
                      isError ? 'bg-red-50' : 'bg-blue-50'
                    }`}>
                      {isError ? (
                        <AlertCircle className="h-5 w-5 text-red-600" />
                      ) : (
                        <Layers className="h-5 w-5 text-blue-600" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold uppercase tracking-wide text-blue-600">
                          {OP_LABELS[opItem.op] ?? opItem.op}
                        </span>
                        <span className="text-sm font-bold text-slate-900">
                          {describeOpPayload(opItem.op, opItem.payload, currency)}
                        </span>
                        <StatusBadge status={opItem.status} />
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-400 tabular-nums">
                        <Clock className="h-3 w-3" />
                        {new Date(opItem.createdAt).toLocaleString('fr-FR')}
                      </div>
                      {isError && opItem.error && (
                        <p className="mt-2 text-xs text-red-700 bg-red-50 border border-red-100 rounded-lg px-2.5 py-1.5">
                          {opItem.error}
                        </p>
                      )}
                    </div>
                  </div>

                  <ItemActions
                    isError={isError}
                    isOnline={isOnline}
                    disabled={isBusy || isSyncingItem}
                    onRetry={() => handleRetry(entry)}
                    onCancel={() => handleCancel(entry)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ItemActions({
  isError,
  isOnline,
  disabled,
  onRetry,
  onCancel,
}: {
  isError: boolean;
  isOnline: boolean;
  disabled: boolean;
  onRetry: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center gap-2 shrink-0">
      {isError && (
        <button
          onClick={onRetry}
          disabled={disabled}
          title={isOnline ? 'Relancer la synchronisation' : 'Remettre en file d’attente'}
          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 transition"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Réessayer
        </button>
      )}
      <button
        onClick={onCancel}
        disabled={disabled}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-red-50 hover:text-red-600 hover:border-red-200 disabled:opacity-50 transition"
      >
        <Trash2 className="h-3.5 w-3.5" />
        Annuler
      </button>
    </div>
  );
}

function StatusBadge({ status }: { status: 'pending' | 'syncing' | 'error' }) {
  if (status === 'syncing') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
        <RefreshCw className="h-2.5 w-2.5 animate-spin" />
        Synchronisation
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
        <AlertCircle className="h-2.5 w-2.5" />
        À vérifier
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
      <Clock className="h-2.5 w-2.5" />
      En attente
    </span>
  );
}
