import { useState, useEffect, useCallback, useRef } from 'react';
import {
  getOfflineQueueSnapshot,
  removeQueuedSale,
  removeQueuedCustomer,
  removeQueuedOp,
  updateQueuedSale,
  updateQueuedCustomer,
  updateQueuedOp,
  restoreCachedStock,
  getMeta,
  OFFLINE_QUEUE_EVENT,
  SYNC_COMPLETE_EVENT,
  TAB_SYNC_CHANNEL,
  type QueuedSale,
  type QueuedCustomer,
  type QueuedOp,
  type TabSyncMessage,
} from '../lib/offlineDb';
import { syncAllPendingData, type SyncRunSummary } from '../lib/syncManager';
import type { CreateSaleInput } from './usePosSales';

export function useOfflineQueue(
  tenantId: string | null | undefined,
  locationId: string | null | undefined,
  isOnline: boolean,
  onAfterSync?: (summary: SyncRunSummary) => void,
) {
  const [queuedSales, setQueuedSales] = useState<QueuedSale[]>([]);
  const [queuedCustomers, setQueuedCustomers] = useState<QueuedCustomer[]>([]);
  const [queuedOps, setQueuedOps] = useState<QueuedOp[]>([]);
  const [totalPendingCount, setTotalPendingCount] = useState(0);
  const [errorCount, setErrorCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const onAfterSyncRef = useRef(onAfterSync);
  onAfterSyncRef.current = onAfterSync;

  const refreshQueue = useCallback(async () => {
    try {
      const [snapshot, lastSync] = await Promise.all([
        getOfflineQueueSnapshot(tenantId ?? null),
        getMeta<string>('last_synced_at'),
      ]);
      setQueuedSales(snapshot.sales);
      setQueuedCustomers(snapshot.customers);
      setQueuedOps(snapshot.ops);
      setTotalPendingCount(snapshot.totalCount);
      setErrorCount(snapshot.errorCount);
      if (lastSync) setLastSyncedAt(lastSync);
    } catch {
      // Ignore transient IndexedDB read errors
    }
  }, [tenantId]);

  const syncNow = useCallback(async (): Promise<SyncRunSummary> => {
    if (!isOnline) return { syncedCount: 0, failedCount: 0 };
    setSyncing(true);
    try {
      const summary = await syncAllPendingData({
        locationId: locationId ?? null,
        tenantId: tenantId ?? null,
      });
      await refreshQueue();
      if (summary.syncedCount > 0) {
        onAfterSyncRef.current?.(summary);
      }
      return summary;
    } finally {
      setSyncing(false);
    }
  }, [isOnline, locationId, tenantId, refreshQueue]);

  // Listen to local queue changes, sync completions, and cross-tab BroadcastChannel updates
  useEffect(() => {
    void refreshQueue();

    const handleQueueChange = () => { void refreshQueue(); };
    window.addEventListener(OFFLINE_QUEUE_EVENT, handleQueueChange);
    window.addEventListener(SYNC_COMPLETE_EVENT, handleQueueChange);

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(TAB_SYNC_CHANNEL);
        bc.onmessage = (ev: MessageEvent<TabSyncMessage>) => {
          if (ev.data?.type === 'queue-changed' || ev.data?.type === 'sync-completed') {
            void refreshQueue();
          }
        };
      } catch {
        bc = null;
      }
    }

    return () => {
      window.removeEventListener(OFFLINE_QUEUE_EVENT, handleQueueChange);
      window.removeEventListener(SYNC_COMPLETE_EVENT, handleQueueChange);
      bc?.close();
    };
  }, [refreshQueue]);

  // Auto-sync immediately when connection comes back online and items are waiting
  const prevOnlineRef = useRef(isOnline);
  useEffect(() => {
    const justReconnected = !prevOnlineRef.current && isOnline;
    prevOnlineRef.current = isOnline;

    if (justReconnected && totalPendingCount > 0) {
      void syncNow();
    }
  }, [isOnline, totalPendingCount, syncNow]);

  // Auto-flush newly queued 'pending' items if connection is currently online
  const hasUnattemptedPending =
    queuedSales.some(s => s.status === 'pending') ||
    queuedCustomers.some(c => c.status === 'pending') ||
    queuedOps.some(o => o.status === 'pending');

  useEffect(() => {
    if (!isOnline || !hasUnattemptedPending || syncing) return;
    const timer = setTimeout(() => {
      void syncNow();
    }, 1500);
    return () => clearTimeout(timer);
  }, [isOnline, hasUnattemptedPending, syncing, syncNow]);

  const cancelSale = useCallback(async (localId: string) => {
    const target = queuedSales.find(q => q.localId === localId);
    if (target) {
      const payload = target.payload as CreateSaleInput;
      if (payload?.items?.length) {
        await restoreCachedStock(payload.items.map(i => ({ product_id: i.product_id, quantity: i.quantity })));
      }
    }
    await removeQueuedSale(localId);
    await refreshQueue();
  }, [queuedSales, refreshQueue]);

  const cancelCustomer = useCallback(async (localId: string) => {
    await removeQueuedCustomer(localId);
    await refreshQueue();
  }, [refreshQueue]);

  const cancelOp = useCallback(async (localId: string) => {
    await removeQueuedOp(localId);
    await refreshQueue();
  }, [refreshQueue]);

  const retryItem = useCallback(async (kind: 'sale' | 'customer' | 'op', localId: string) => {
    if (kind === 'sale') {
      await updateQueuedSale(localId, { status: 'pending', error: undefined });
    } else if (kind === 'customer') {
      await updateQueuedCustomer(localId, { status: 'pending', error: undefined });
    } else {
      await updateQueuedOp(localId, { status: 'pending', error: undefined });
    }
    if (isOnline) {
      await syncNow();
    } else {
      await refreshQueue();
    }
  }, [isOnline, syncNow, refreshQueue]);

  return {
    queuedSales,
    queuedCustomers,
    queuedOps,
    totalPendingCount,
    errorCount,
    lastSyncedAt,
    syncing,
    syncNow,
    cancelSale,
    cancelCustomer,
    cancelOp,
    retryItem,
    refreshQueue,
  };
}
