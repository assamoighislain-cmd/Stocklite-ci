import { useMemo, useState } from 'react';
import { Printer, CheckCircle2, X, AlertCircle, Layers, Loader2 } from 'lucide-react';
import type { CompanySettings, Order, OrderItem, Product, ProductFamily } from '../types';
import {
  groupOrderItemsByPrinter,
  printAllKitchenTickets,
  printKitchenTicketForPrinter,
  type RoutedOrderItem,
} from '../lib/orderKitchenPrint';

interface KitchenDispatchModalProps {
  order: Order;
  /** Items to dispatch — defaults to all unprinted items (!item.printed_at). */
  itemsToPrint?: OrderItem[];
  products: Product[];
  families: ProductFamily[];
  settings: CompanySettings | null;
  onMarkItemsPrinted?: (itemIds: string[]) => Promise<void>;
  onClose: () => void;
  /** Optional title override when reprinting an entire order */
  reprintAll?: boolean;
}

export function KitchenDispatchModal({
  order,
  itemsToPrint,
  products,
  families,
  settings,
  onMarkItemsPrinted,
  onClose,
  reprintAll = false,
}: KitchenDispatchModalProps) {
  const [sentKeys, setSentKeys] = useState<Record<string, boolean>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const allItems = order.items ?? [];
  const previouslyPrintedCount = useMemo(
    () => (reprintAll ? 0 : allItems.filter(i => Boolean(i.printed_at)).length),
    [allItems, reprintAll],
  );
  const isComplement = !reprintAll && previouslyPrintedCount > 0;

  const targetItems = useMemo(
    () => itemsToPrint ?? (reprintAll ? allItems : allItems.filter(i => !i.printed_at)),
    [itemsToPrint, reprintAll, allItems],
  );

  const routing = useMemo(
    () => groupOrderItemsByPrinter(targetItems, products, families),
    [targetItems, products, families],
  );

  const pendingGroups = useMemo(
    () => routing.groups.filter(g => !sentKeys[g.printerName]),
    [routing.groups, sentKeys],
  );

  const unassignedSent = Boolean(sentKeys['__default']);
  const totalStations = routing.groups.length + (routing.unassigned.length > 0 ? 1 : 0);
  const remainingStations =
    pendingGroups.length + (routing.unassigned.length > 0 && !unassignedSent ? 1 : 0);

  async function handlePrintSingleStation(printerName: string, items: RoutedOrderItem[], key: string) {
    setBusyKey(key);
    try {
      printKitchenTicketForPrinter(order, settings, printerName, items, isComplement);
      if (onMarkItemsPrinted && !reprintAll) {
        const ids = items.map(r => r.item.id).filter(Boolean);
        if (ids.length > 0) await onMarkItemsPrinted(ids);
      }
      setSentKeys(prev => ({ ...prev, [key]: true }));
    } finally {
      setBusyKey(null);
    }
  }

  async function handlePrintAllPending() {
    const batch: { printerName: string; items: RoutedOrderItem[]; key: string }[] = [
      ...pendingGroups.map(g => ({ printerName: g.printerName, items: g.items, key: g.printerName })),
      ...(routing.unassigned.length > 0 && !unassignedSent
        ? [{ printerName: 'COMMANDE (PAR DÉFAUT)', items: routing.unassigned, key: '__default' }]
        : []),
    ];
    if (batch.length === 0) return;

    setBusyKey('__all');
    try {
      printAllKitchenTickets(order, settings, batch, isComplement);
      if (onMarkItemsPrinted && !reprintAll) {
        const allIds = batch.flatMap(b => b.items.map(r => r.item.id)).filter(Boolean);
        if (allIds.length > 0) await onMarkItemsPrinted(allIds);
      }
      setSentKeys(prev => {
        const next = { ...prev };
        for (const b of batch) next[b.key] = true;
        return next;
      });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="flex w-full max-w-xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl max-h-[90vh]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Envoi aux imprimantes
              </h2>
              <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                {order.order_number}
              </span>
              {isComplement && (
                <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  Complément (+ ajout)
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {order.customer?.name ? `Client / Table : ${order.customer.name} · ` : ''}
              {routing.totalNewItems} nouvel{routing.totalNewItems > 1 ? 's' : ''} article{routing.totalNewItems > 1 ? 's' : ''} ({routing.totalNewQty} qté) à envoyer
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
            title="Fermer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {isComplement && (
            <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                <strong>{previouslyPrintedCount}</strong> article{previouslyPrintedCount > 1 ? 's' : ''} déjà envoyé{previouslyPrintedCount > 1 ? 's' : ''} précédemment ne {previouslyPrintedCount > 1 ? 'seront' : 'sera'} pas réimprimé{previouslyPrintedCount > 1 ? 's' : ''}. Seuls les articles nouvellement ajoutés ci-dessous sont envoyés.
              </span>
            </div>
          )}

          {targetItems.length === 0 ? (
            <div className="rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
              Tous les articles de cette commande ont déjà été envoyés aux imprimantes.
            </div>
          ) : (
            <div className="space-y-3">
              {/* Linked printer groups (Bar, Cuisine, Pâtisserie, etc.) */}
              {routing.groups.map(group => {
                const isSent = Boolean(sentKeys[group.printerName]);
                const isBusy = busyKey === group.printerName || busyKey === '__all';
                return (
                  <div
                    key={group.printerName}
                    className={`rounded-xl border p-4 transition ${
                      isSent ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
                          <Printer className="h-3.5 w-3.5" />
                        </span>
                        <div>
                          <p className="text-sm font-bold text-slate-900 uppercase tracking-wide">
                            {group.printerName}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {group.items.length} ligne{group.items.length > 1 ? 's' : ''} · {group.totalQty} unité{group.totalQty > 1 ? 's' : ''}
                          </p>
                        </div>
                      </div>

                      {isSent ? (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Envoyé
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handlePrintSingleStation(group.printerName, group.items, group.printerName)
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition active:scale-95 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Printer className="h-3.5 w-3.5" />
                          )}
                          Envoyer à {group.printerName}
                        </button>
                      )}
                    </div>

                    <ul className="mt-2.5 divide-y divide-slate-100 text-xs">
                      {group.items.map(r => (
                        <li key={r.item.id} className="flex items-center justify-between gap-3 py-1.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="inline-flex min-w-[28px] justify-center rounded bg-slate-100 px-1.5 py-0.5 font-mono font-bold text-slate-900">
                              {r.item.quantity}x
                            </span>
                            <span className="font-medium text-slate-800 truncate">
                              {r.item.description}
                            </span>
                          </div>
                          {r.familyName && (
                            <span className="shrink-0 text-[11px] text-slate-400">
                              {r.familyName}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}

              {/* Items whose family has no printer linked */}
              {routing.unassigned.length > 0 && (
                <div
                  className={`rounded-xl border p-4 ${
                    unassignedSent ? 'border-emerald-200 bg-emerald-50/40' : 'border-amber-200 bg-amber-50/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-amber-100">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                      <div>
                        <p className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                          Imprimante par défaut (famille sans imprimante)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Liez une imprimante à la famille dans Articles → Familles pour un routage dédié.
                        </p>
                      </div>
                    </div>

                    {unassignedSent ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Envoyé
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busyKey === '__default' || busyKey === '__all'}
                        onClick={() =>
                          void handlePrintSingleStation(
                            'COMMANDE (PAR DÉFAUT)',
                            routing.unassigned,
                            '__default',
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition disabled:opacity-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        Imprimer (par défaut)
                      </button>
                    )}
                  </div>

                  <ul className="mt-2.5 divide-y divide-amber-100/70 text-xs">
                    {routing.unassigned.map(r => (
                      <li key={r.item.id} className="flex items-center justify-between gap-3 py-1.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="inline-flex min-w-[28px] justify-center rounded bg-white border border-amber-200 px-1.5 py-0.5 font-mono font-bold text-slate-900">
                            {r.item.quantity}x
                          </span>
                          <span className="font-medium text-slate-800 truncate">
                            {r.item.description}
                          </span>
                        </div>
                        <span className="shrink-0 text-[11px] text-slate-400">
                          {r.familyName ?? 'Sans famille'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5 rounded-b-2xl">
          <div className="text-xs text-slate-500">
            {totalStations > 0 && remainingStations === 0
              ? 'Tous les bons de commande ont été envoyés.'
              : remainingStations > 0
              ? `${remainingStations} poste${remainingStations > 1 ? 's' : ''} en attente d’impression`
              : ''}
          </div>
          <div className="flex items-center gap-2">
            {remainingStations > 0 && (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handlePrintAllPending()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition active:scale-95 disabled:opacity-50"
              >
                {busyKey === '__all' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Layers className="h-3.5 w-3.5" />
                )}
                {remainingStations > 1
                  ? `Tout envoyer (${remainingStations} bons)`
                  : 'Envoyer le bon'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
            >
              {remainingStations === 0 ? 'Terminer' : 'Fermer'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
