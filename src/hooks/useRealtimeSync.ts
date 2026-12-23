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
  refetchTenantInfo?: () => void;
  refetchProfile?: () => void;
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
  | 'closings'
  | 'license'
  | 'profile';

const TABLE_TO_DOMAINS: Record<string, SyncDomain[]> = {
  products: ['products'],
  product_variants: ['products'],
  location_stock: ['products'],
  location_stock_variants: ['products'],
  product_families: ['families', 'products'],
  price_types: ['priceTypes', 'products'],
  product_price_types: ['products'],
  location_product_price_types: ['products'],
  custom_units: ['products'],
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
  sales_locations: ['locations', 'license'],
  company_settings: ['settings'],
  sales_contracts: ['settings'],
  stock_movements: ['movements', 'products'],
  stock_transfers: ['transfers', 'products'],
  stock_transfer_items: ['transfers'],
  suppliers: ['approvisionnement', 'products'],
  supplier_payments: ['approvisionnement'],
  delivery_notes: ['approvisionnement'],
  delivery_note_items: ['approvisionnement'],
  dotations: ['dotations', 'products'],
  deconditionings: ['deconditionings', 'products'],
  tenants: ['license'],
  subscriptions: ['license'],
  license_payments: ['license'],
  license_plans: ['license'],
  user_profiles: ['profile'],
};

const FALLBACK_POLL_INTERVAL_MS = 30_000;
const VISIBILITY_REFRESH_THRESHOLD_MS = 10_000;

/**
 * Synchronisation temps réel multi-appareils (Supabase Realtime) et multi-onglets (BroadcastChannel).
 * Fonctionne intégralement en arrière-plan sans jamais recharger la page :
 * - Reconnextion automatique sur CHANNEL_ERROR, TIMED_OUT et CLOSED
 * - Filet de sécurité silencieux toutes les 30s si le canal WebSocket est indisponible
 * - Couverture complète des tables métiers, licences et profil utilisateur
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

    const scheduleDomains = (domains: SyncDomain[], delayMs = 300) => {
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
              case 'license':
                h.refetchTenantInfo?.();
                window.dispatchEvent(new CustomEvent('stocklite:license-updated'));
                break;
              case 'profile':
                h.refetchProfile?.();
                break;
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
        'closings',
        'license',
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

    // 3. Refresh silently when returning online or focusing tab
    let lastHiddenAt = 0;
    let lastFocusRefreshAt = 0;

    const triggerFocusRefresh = () => {
      if (!isOnline || document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastFocusRefreshAt < VISIBILITY_REFRESH_THRESHOLD_MS) return;
      lastFocusRefreshAt = now;
      refreshAllCore();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAt = Date.now();
      } else if (document.visibilityState === 'visible' && isOnline) {
        if (lastHiddenAt > 0 && Date.now() - lastHiddenAt > VISIBILITY_REFRESH_THRESHOLD_MS) {
          triggerFocusRefresh();
        }
      }
    };

    const onWindowOnline = () => {
      refreshAllCore();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', triggerFocusRefresh);
    window.addEventListener('online', onWindowOnline);

    // 4. Supabase Realtime WebSocket subscription with resilient auto-reconnect
    let activeChannel: ReturnType<typeof supabase.channel> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;
    let isSubscribed = false;
    let unmounted = false;

    const scheduleReconnect = () => {
      if (unmounted || !isOnline) return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const delay = Math.min(30_000, 2_000 * Math.pow(1.5, Math.min(reconnectAttempt, 6)));
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => {
        if (unmounted || !isOnline) return;
        if (activeChannel) {
          void supabase.removeChannel(activeChannel);
          activeChannel = null;
        }
        subscribeRealtime();
      }, delay);
    };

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
              scheduleDomains(domains, 250);
            }
          },
        )
        .subscribe((status) => {
          if (unmounted) return;
          if (status === 'SUBSCRIBED') {
            isSubscribed = true;
            reconnectAttempt = 0;
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            isSubscribed = false;
            scheduleReconnect();
          }
        });

      activeChannel = ch;
    };

    if (isOnline) {
      subscribeRealtime();
    }

    // 5. Silent background fallback poll when WebSocket is not subscribed
    const fallbackPollId = window.setInterval(() => {
      if (!isOnline || document.visibilityState !== 'visible' || isSubscribed) return;
      refreshAllCore();
    }, FALLBACK_POLL_INTERVAL_MS);

    return () => {
      unmounted = true;
      window.clearInterval(fallbackPollId);
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (activeChannel) {
        void supabase.removeChannel(activeChannel);
        activeChannel = null;
      }
      window.removeEventListener(SYNC_COMPLETE_EVENT, onSyncComplete);
      window.removeEventListener('focus', triggerFocusRefresh);
      window.removeEventListener('online', onWindowOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      bc?.close();
    };
  }, [enabled, isOnline]);
}
