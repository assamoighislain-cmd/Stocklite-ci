import { useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { SYNC_COMPLETE_EVENT, TAB_SYNC_CHANNEL, type TabSyncMessage } from '../lib/offlineDb';

export interface RealtimeRefetchHandlers {
  refetchProducts: () => void;
  refetchFamilies: () => void;
  refetchPriceTypes: () => void;
  refetchCustomers: () => void;
  refetchInvoices: () => void;
  refetchOrders: () => void;
  refetchPosSales: () => void;
  refetchCaisses: () => void;
  refetchHeldCarts: () => void;
  refetchCommerciaux: () => void;
  refetchLocations: () => void;
  refetchSettings: () => void;
  refetchMovements: () => void;
  refetchTransfers: () => void;
  refetchApprovisionnement: () => void;
  refetchDotations: () => void;
  refetchDeconditionings: () => void;
  refetchClosings: () => void;
}

type SyncDomain =
  | 'products'
  | 'families'
  | 'priceTypes'
  | 'customers'
  | 'invoices'
  | 'orders'
  | 'posSales'
  | 'caisses'
  | 'heldCarts'
  | 'commerciaux'
  | 'locations'
  | 'settings'
  | 'movements'
  | 'transfers'
  | 'approvisionnement'
  | 'dotations'
  | 'deconditionings'
  | 'closings';

const TABLE_TO_DOMAINS: Record<string, SyncDomain[]> = {
  products: ['products'],
  location_stock: ['products'],
  product_families: ['families', 'products'],
  price_types: ['priceTypes', 'products'],
  product_price_types: ['products'],
  location_product_price_types: ['products'],
  customers: ['customers'],
  customer_contacts: ['customers'],
  invoices: ['invoices'],
  invoice_items: ['invoices'],
  payments: ['invoices'],
  orders: ['orders'],
  order_items: ['orders'],
  pos_sales: ['posSales'],
  pos_sale_items: ['posSales'],
  pos_payments: ['posSales'],
  caisses: ['caisses'],
  caisse_closings: ['closings'],
  held_carts: ['heldCarts'],
  commerciaux: ['commerciaux'],
  sales_locations: ['locations'],
  company_settings: ['settings'],
  stock_movements: ['movements', 'products'],
  stock_transfers: ['transfers', 'products'],
  stock_transfer_items: ['transfers'],
  suppliers: ['approvisionnement', 'products'],
  delivery_notes: ['approvisionnement'],
  delivery_note_items: ['approvisionnement'],
  dotations: ['dotations', 'products'],
  deconditionings: ['deconditionings', 'products'],
};

/**
 * Synchronisation temps réel multi-appareils (Supabase Realtime) et multi-onglets (BroadcastChannel).
 * Utilise un nom de canal unique par montage pour éviter toute collision React 19 StrictMode.
 * Regroupe (debounce 350ms) les rafraîchissements par domaine pour absorber les imports en masse.
 */
export function useRealtimeSync(
  enabled: boolean,
  isOnline: boolean,
  handlers: RealtimeRefetchHandlers,
) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled) return;

    const timers = new Map<SyncDomain, ReturnType<typeof setTimeout>>();

    const scheduleDomains = (domains: SyncDomain[], delayMs = 350) => {
      for (const domain of domains) {
        const prev = timers.get(domain);
        if (prev) clearTimeout(prev);
        timers.set(
          domain,
          setTimeout(() => {
            timers.delete(domain);
            const h = handlersRef.current;
            switch (domain) {
              case 'products': h.refetchProducts(); break;
              case 'families': h.refetchFamilies(); break;
              case 'priceTypes': h.refetchPriceTypes(); break;
              case 'customers': h.refetchCustomers(); break;
              case 'invoices': h.refetchInvoices(); break;
              case 'orders': h.refetchOrders(); break;
              case 'posSales': h.refetchPosSales(); break;
              case 'caisses': h.refetchCaisses(); break;
              case 'heldCarts': h.refetchHeldCarts(); break;
              case 'commerciaux': h.refetchCommerciaux(); break;
              case 'locations': h.refetchLocations(); break;
              case 'settings': h.refetchSettings(); break;
              case 'movements': h.refetchMovements(); break;
              case 'transfers': h.refetchTransfers(); break;
              case 'approvisionnement': h.refetchApprovisionnement(); break;
              case 'dotations': h.refetchDotations(); break;
              case 'deconditionings': h.refetchDeconditionings(); break;
              case 'closings': h.refetchClosings(); break;
            }
          }, delayMs),
        );
      }
    };

    const refreshAllCore = () => {
      scheduleDomains([
        'products',
        'families',
        'priceTypes',
        'customers',
        'invoices',
        'orders',
        'posSales',
        'caisses',
        'heldCarts',
        'commerciaux',
        'locations',
        'settings',
        'movements',
        'transfers',
        'approvisionnement',
        'dotations',
        'deconditionings',
      ], 200);
    };

    // 1. Cross-tab BroadcastChannel listener (works even offline across browser tabs)
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(TAB_SYNC_CHANNEL);
        bc.onmessage = (ev: MessageEvent<TabSyncMessage>) => {
          if (ev.data?.type === 'sync-completed') {
            refreshAllCore();
          } else if (ev.data?.type === 'data-mutated') {
            scheduleDomains(ev.data.domains as SyncDomain[], 150);
          }
        };
      } catch {
        bc = null;
      }
    }

    // 2. Refresh all domains after offline queue finishes syncing
    const onSyncComplete = () => {
      refreshAllCore();
    };
    window.addEventListener(SYNC_COMPLETE_EVENT, onSyncComplete);

    // 3. Refresh stale views when user returns to tab after > 20s
    let lastHiddenAt = 0;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAt = Date.now();
      } else if (document.visibilityState === 'visible' && isOnline) {
        if (lastHiddenAt > 0 && Date.now() - lastHiddenAt > 20_000) {
          refreshAllCore();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // 4. Supabase Realtime WebSocket subscription when online
    let activeChannel: ReturnType<typeof supabase.channel> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let unmounted = false;

    const subscribeRealtime = () => {
      if (unmounted || !isOnline) return;
      const channelName = `stocklite-realtime-${crypto.randomUUID()}`;
      const ch = supabase
        .channel(channelName)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public' },
          (payload) => {
            const table = payload.table;
            const domains = TABLE_TO_DOMAINS[table];
            if (domains && domains.length > 0) {
              scheduleDomains(domains, 350);
            }
          },
        )
        .subscribe((status) => {
          if (unmounted) return;
          if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && isOnline) {
            if (reconnectTimer) clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(() => {
              if (unmounted || !isOnline) return;
              if (activeChannel) {
                void supabase.removeChannel(activeChannel);
                activeChannel = null;
              }
              subscribeRealtime();
            }, 4000);
          }
        });

      activeChannel = ch;
    };

    if (isOnline) {
      subscribeRealtime();
    }

    return () => {
      unmounted = true;
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (activeChannel) {
        void supabase.removeChannel(activeChannel);
        activeChannel = null;
      }
      window.removeEventListener(SYNC_COMPLETE_EVENT, onSyncComplete);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      bc?.close();
    };
  }, [enabled, isOnline]);
}
