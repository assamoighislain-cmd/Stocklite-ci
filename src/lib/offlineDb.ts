const DB_NAME = 'stocklite-offline';
const DB_VERSION = 5;

export const OFFLINE_QUEUE_EVENT = 'stocklite:offline-queue-changed';
export const SYNC_COMPLETE_EVENT = 'stocklite:sync-completed';
export const TAB_SYNC_CHANNEL = 'stocklite-tab-sync';

const STORES = {
  products: 'products',
  customers: 'customers',
  pendingSales: 'pending_sales',
  pendingCustomers: 'pending_customers',
  pendingOps: 'pending_ops',
  locations: 'locations',
  settings: 'settings',
  families: 'families',
  sales: 'sales',
  priceTypes: 'price_types',
  invoices: 'invoices',
  orders: 'orders',
  caisses: 'caisses',
  heldCarts: 'held_carts',
  commerciaux: 'commerciaux',
  suppliers: 'suppliers',
  deliveryNotes: 'delivery_notes',
  stockTransfers: 'stock_transfers',
  stockMovements: 'stock_movements',
  dotations: 'dotations',
  meta: 'meta',
} as const;

let tabChannel: BroadcastChannel | null = null;

function getTabChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!tabChannel) {
    try {
      tabChannel = new BroadcastChannel(TAB_SYNC_CHANNEL);
    } catch {
      tabChannel = null;
    }
  }
  return tabChannel;
}

export type TabSyncMessage =
  | { type: 'queue-changed'; timestamp: number }
  | { type: 'data-mutated'; domains: string[]; timestamp: number }
  | { type: 'sync-completed'; syncedCount: number; timestamp: number };

export function broadcastTabSync(msg: TabSyncMessage): void {
  const ch = getTabChannel();
  if (ch) {
    try {
      ch.postMessage(msg);
    } catch {
      // Ignore BroadcastChannel cloning/closed errors
    }
  }
}

function notifyQueueChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
  }
  broadcastTabSync({ type: 'queue-changed', timestamp: Date.now() });
}

const ALL_KEYED_STORES = [
  STORES.products,
  STORES.customers,
  STORES.locations,
  STORES.settings,
  STORES.families,
  STORES.sales,
  STORES.priceTypes,
  STORES.invoices,
  STORES.orders,
  STORES.caisses,
  STORES.heldCarts,
  STORES.commerciaux,
  STORES.suppliers,
  STORES.deliveryNotes,
  STORES.stockTransfers,
  STORES.stockMovements,
  STORES.dotations,
];

let dbInstance: IDBDatabase | null = null;
let dbOpenPromise: Promise<IDBDatabase> | null = null;

function attachDbLifecycle(db: IDBDatabase): IDBDatabase {
  db.onversionchange = () => {
    try { db.close(); } catch { /* ignore */ }
    if (dbInstance === db) {
      dbInstance = null;
      dbOpenPromise = null;
    }
  };
  db.onclose = () => {
    if (dbInstance === db) {
      dbInstance = null;
      dbOpenPromise = null;
    }
  };
  return db;
}

function openExistingDbFallback(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponible'));
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME);
      req.onsuccess = () => {
        const db = attachDbLifecycle(req.result);
        dbInstance = db;
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB indisponible'));
  }
  if (dbInstance) return Promise.resolve(dbInstance);
  if (dbOpenPromise) return dbOpenPromise;

  dbOpenPromise = new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      dbOpenPromise = null;
      openExistingDbFallback().then(resolve).catch(reject);
    }, 2000);

    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      settled = true;
      clearTimeout(timer);
      dbOpenPromise = null;
      reject(err);
      return;
    }

    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ALL_KEYED_STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      }
      if (!db.objectStoreNames.contains(STORES.pendingSales)) {
        db.createObjectStore(STORES.pendingSales, { keyPath: 'localId' });
      }
      if (!db.objectStoreNames.contains(STORES.pendingCustomers)) {
        db.createObjectStore(STORES.pendingCustomers, { keyPath: 'localId' });
      }
      if (!db.objectStoreNames.contains(STORES.pendingOps)) {
        db.createObjectStore(STORES.pendingOps, { keyPath: 'localId' });
      }
      if (!db.objectStoreNames.contains(STORES.meta)) {
        db.createObjectStore(STORES.meta);
      }
    };

    req.onblocked = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      dbOpenPromise = null;
      openExistingDbFallback().then(resolve).catch(reject);
    };

    req.onsuccess = () => {
      if (settled) {
        try { req.result.close(); } catch { /* ignore */ }
        return;
      }
      settled = true;
      clearTimeout(timer);
      const db = attachDbLifecycle(req.result);
      dbInstance = db;
      resolve(db);
    };

    req.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      dbOpenPromise = null;
      reject(req.error);
    };
  });

  return dbOpenPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(db => new Promise<T>((resolve, reject) => {
    if (!db.objectStoreNames.contains(store)) {
      resolve(undefined as unknown as T);
      return;
    }
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

async function bulkCache(store: string, items: unknown[]): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(store)) return;
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    s.clear();
    for (const item of items) {
      if (item && typeof item === 'object' && 'id' in item) {
        s.put(item);
      }
    }
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

async function putOne(store: string, item: unknown): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(store)) return;
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).put(item);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

async function deleteOne(store: string, id: string): Promise<void> {
  await tx(store, 'readwrite', s => s.delete(id));
}

async function getAll<T>(store: string): Promise<T[]> {
  const res = await tx<T[]>(store, 'readonly', s => s.getAll());
  return Array.isArray(res) ? res : [];
}

// ── Products ──
export async function cacheProducts(products: unknown[]): Promise<void> {
  await bulkCache(STORES.products, products);
}

export async function getCachedProducts<T>(): Promise<T[]> {
  return getAll<T>(STORES.products);
}

export async function cacheProductLocally(product: unknown): Promise<void> {
  await putOne(STORES.products, product);
}

export async function removeCachedProduct(id: string): Promise<void> {
  await deleteOne(STORES.products, id);
}

export async function decrementCachedStock(items: { product_id: string | null; quantity: number }[]): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(STORES.products)) return;
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORES.products, 'readwrite');
    const store = t.objectStore(STORES.products);
    const productIds = items.map(i => i.product_id).filter(Boolean) as string[];
    const gets = productIds.map(id => {
      const req = store.get(id);
      return new Promise<{ id: string; data: Record<string, unknown> | undefined }>((res, rej) => {
        req.onsuccess = () => res({ id, data: req.result as Record<string, unknown> | undefined });
        req.onerror = () => rej(req.error);
      });
    });
    Promise.all(gets).then(results => {
      for (const { id, data } of results) {
        if (!data) continue;
        const totalDecrement = items
          .filter(i => i.product_id === id)
          .reduce((sum, i) => sum + Number(i.quantity || 0), 0);
        if (totalDecrement <= 0) continue;
        const newQty = Math.max(0, Number(data.stock_quantity ?? 0) - totalDecrement);
        store.put({ ...data, stock_quantity: newQty });
      }
    }).catch(reject);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function restoreCachedStock(items: { product_id: string | null; quantity: number }[]): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(STORES.products)) return;
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORES.products, 'readwrite');
    const store = t.objectStore(STORES.products);
    const productIds = items.map(i => i.product_id).filter(Boolean) as string[];
    const gets = productIds.map(id => {
      const req = store.get(id);
      return new Promise<{ id: string; data: Record<string, unknown> | undefined }>((res, rej) => {
        req.onsuccess = () => res({ id, data: req.result as Record<string, unknown> | undefined });
        req.onerror = () => rej(req.error);
      });
    });
    Promise.all(gets).then(results => {
      for (const { id, data } of results) {
        if (!data) continue;
        const totalRestore = items
          .filter(i => i.product_id === id)
          .reduce((sum, i) => sum + Number(i.quantity || 0), 0);
        if (totalRestore <= 0) continue;
        const newQty = Number(data.stock_quantity ?? 0) + totalRestore;
        store.put({ ...data, stock_quantity: newQty });
      }
    }).catch(reject);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

// ── Customers ──
export async function cacheCustomers(customers: unknown[]): Promise<void> {
  await bulkCache(STORES.customers, customers);
}

export async function getCachedCustomers<T>(): Promise<T[]> {
  return getAll<T>(STORES.customers);
}

export async function cacheCustomerLocally(customer: import('../types').Customer): Promise<void> {
  await putOne(STORES.customers, customer);
}

// ── Pending Customers Queue ──
export interface QueuedCustomer {
  localId: string;
  payload: Omit<import('../types').Customer, 'id' | 'created_at'>;
  createdAt: string;
  status: 'pending' | 'syncing' | 'error';
  error?: string;
  tenantId?: string | null;
}

export async function queueCustomer(c: QueuedCustomer): Promise<void> {
  await tx(STORES.pendingCustomers, 'readwrite', s => s.put(c));
  notifyQueueChanged();
}

export async function getQueuedCustomers(): Promise<QueuedCustomer[]> {
  const res = await tx<QueuedCustomer[]>(STORES.pendingCustomers, 'readonly', s => s.getAll());
  return Array.isArray(res) ? res : [];
}

export async function getQueuedCustomersForTenant(tenantId: string | null): Promise<QueuedCustomer[]> {
  const all = await getQueuedCustomers();
  if (!tenantId) return all;
  return all.filter(q => !q.tenantId || q.tenantId === tenantId);
}

export async function updateQueuedCustomer(localId: string, patch: Partial<QueuedCustomer>): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(STORES.pendingCustomers)) return;
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORES.pendingCustomers, 'readwrite');
    const store = t.objectStore(STORES.pendingCustomers);
    const getReq = store.get(localId);
    getReq.onsuccess = () => {
      const existing = getReq.result as QueuedCustomer | undefined;
      if (existing) store.put({ ...existing, ...patch });
    };
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  notifyQueueChanged();
}

export async function removeQueuedCustomer(localId: string): Promise<void> {
  await tx(STORES.pendingCustomers, 'readwrite', s => s.delete(localId));
  notifyQueueChanged();
}

// ── Generic Pending Ops Queue ──
export type OpType =
  | 'invoice' | 'order' | 'deliveryNote' | 'validateDeliveryNote' | 'deleteDeliveryNote'
  | 'stockTransfer' | 'dotation' | 'supplier' | 'supplierPayment'
  | 'commercial' | 'productFamily' | 'priceType' | 'salesLocation'
  | 'customUnit' | 'caisseClosing' | 'cashOp' | 'settings'
  | 'product' | 'stockMovement' | 'payment' | 'deconditioning'
  | 'accountingEntry' | 'heldCart' | 'caisse';

export interface QueuedOp {
  localId: string;
  op: OpType;
  payload: unknown;
  createdAt: string;
  status: 'pending' | 'syncing' | 'error';
  error?: string;
  tenantId?: string | null;
  locationId?: string | null;
}

export async function queueOp(op: QueuedOp): Promise<void> {
  await tx(STORES.pendingOps, 'readwrite', s => s.put(op));
  notifyQueueChanged();
}

export async function getQueuedOps(): Promise<QueuedOp[]> {
  const res = await tx<QueuedOp[]>(STORES.pendingOps, 'readonly', s => s.getAll());
  return Array.isArray(res) ? res : [];
}

export async function getQueuedOpsForTenant(tenantId: string | null): Promise<QueuedOp[]> {
  const all = await getQueuedOps();
  if (!tenantId) return all;
  return all.filter(q => !q.tenantId || q.tenantId === tenantId);
}

export async function updateQueuedOp(localId: string, patch: Partial<QueuedOp>): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(STORES.pendingOps)) return;
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORES.pendingOps, 'readwrite');
    const store = t.objectStore(STORES.pendingOps);
    const getReq = store.get(localId);
    getReq.onsuccess = () => {
      const existing = getReq.result as QueuedOp | undefined;
      if (existing) store.put({ ...existing, ...patch });
    };
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  notifyQueueChanged();
}

export async function removeQueuedOp(localId: string): Promise<void> {
  await tx(STORES.pendingOps, 'readwrite', s => s.delete(localId));
  notifyQueueChanged();
}

export async function getPendingOpsCount(): Promise<number> {
  const c = await tx<number>(STORES.pendingOps, 'readonly', s => s.count());
  return typeof c === 'number' ? c : 0;
}

// ── Sales Locations ──
export async function cacheLocations(locations: unknown[]): Promise<void> {
  await bulkCache(STORES.locations, locations);
}

export async function getCachedLocations<T>(): Promise<T[]> {
  return getAll<T>(STORES.locations);
}

// ── Company Settings ──
export async function cacheSettings(settings: unknown): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(STORES.settings)) return;
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORES.settings, 'readwrite');
    const s = t.objectStore(STORES.settings);
    s.clear();
    if (settings && typeof settings === 'object') {
      const record = 'id' in settings && (settings as { id?: string }).id
        ? settings
        : { ...(settings as Record<string, unknown>), id: 'default' };
      s.put(record);
    }
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

export async function getCachedSettings<T>(): Promise<T | undefined> {
  const all = await getAll<T>(STORES.settings);
  return all.length > 0 ? all[0] : undefined;
}

// ── Product Families ──
export async function cacheFamilies(families: unknown[]): Promise<void> {
  await bulkCache(STORES.families, families);
}

export async function getCachedFamilies<T>(): Promise<T[]> {
  return getAll<T>(STORES.families);
}

export async function cacheFamilyLocally(family: unknown): Promise<void> {
  await putOne(STORES.families, family);
}

// ── Price Types ──
export async function cachePriceTypes(priceTypes: unknown[]): Promise<void> {
  await bulkCache(STORES.priceTypes, priceTypes);
}

export async function getCachedPriceTypes<T>(): Promise<T[]> {
  return getAll<T>(STORES.priceTypes);
}

// ── Invoices ──
export async function cacheInvoices(invoices: unknown[]): Promise<void> {
  await bulkCache(STORES.invoices, invoices);
}

export async function getCachedInvoices<T>(): Promise<T[]> {
  return getAll<T>(STORES.invoices);
}

export async function cacheInvoiceLocally(invoice: unknown): Promise<void> {
  await putOne(STORES.invoices, invoice);
}

// ── Orders ──
export async function cacheOrders(orders: unknown[]): Promise<void> {
  await bulkCache(STORES.orders, orders);
}

export async function getCachedOrders<T>(): Promise<T[]> {
  return getAll<T>(STORES.orders);
}

export async function cacheOrderLocally(order: unknown): Promise<void> {
  await putOne(STORES.orders, order);
}

// ── Caisses ──
export async function cacheCaisses(caisses: unknown[]): Promise<void> {
  await bulkCache(STORES.caisses, caisses);
}

export async function getCachedCaisses<T>(): Promise<T[]> {
  return getAll<T>(STORES.caisses);
}

export async function cacheCaisseLocally(caisse: unknown): Promise<void> {
  await putOne(STORES.caisses, caisse);
}

// ── Held Carts ──
export async function cacheHeldCarts(carts: unknown[]): Promise<void> {
  await bulkCache(STORES.heldCarts, carts);
}

export async function getCachedHeldCarts<T>(): Promise<T[]> {
  return getAll<T>(STORES.heldCarts);
}

export async function cacheHeldCartLocally(cart: unknown): Promise<void> {
  await putOne(STORES.heldCarts, cart);
}

export async function removeCachedHeldCart(id: string): Promise<void> {
  await deleteOne(STORES.heldCarts, id);
}

// ── Commerciaux ──
export async function cacheCommerciaux(commerciaux: unknown[]): Promise<void> {
  await bulkCache(STORES.commerciaux, commerciaux);
}

export async function getCachedCommerciaux<T>(): Promise<T[]> {
  return getAll<T>(STORES.commerciaux);
}

export async function cacheCommercialLocally(commercial: unknown): Promise<void> {
  await putOne(STORES.commerciaux, commercial);
}

// ── Suppliers & Delivery Notes ──
export async function cacheSuppliers(suppliers: unknown[]): Promise<void> {
  await bulkCache(STORES.suppliers, suppliers);
}

export async function getCachedSuppliers<T>(): Promise<T[]> {
  return getAll<T>(STORES.suppliers);
}

export async function cacheSupplierLocally(supplier: unknown): Promise<void> {
  await putOne(STORES.suppliers, supplier);
}

export async function cacheDeliveryNotes(notes: unknown[]): Promise<void> {
  await bulkCache(STORES.deliveryNotes, notes);
}

export async function getCachedDeliveryNotes<T>(): Promise<T[]> {
  return getAll<T>(STORES.deliveryNotes);
}

export async function cacheDeliveryNoteLocally(note: unknown): Promise<void> {
  await putOne(STORES.deliveryNotes, note);
}

// ── Stock Transfers & Movements & Dotations ──
export async function cacheStockTransfers(transfers: unknown[]): Promise<void> {
  await bulkCache(STORES.stockTransfers, transfers);
}

export async function getCachedStockTransfers<T>(): Promise<T[]> {
  return getAll<T>(STORES.stockTransfers);
}

export async function cacheStockMovements(movements: unknown[]): Promise<void> {
  await bulkCache(STORES.stockMovements, movements);
}

export async function getCachedStockMovements<T>(): Promise<T[]> {
  return getAll<T>(STORES.stockMovements);
}

export async function cacheDotations(dotations: unknown[]): Promise<void> {
  await bulkCache(STORES.dotations, dotations);
}

export async function getCachedDotations<T>(): Promise<T[]> {
  return getAll<T>(STORES.dotations);
}

// ── Past Sales ──
export async function cacheSales(sales: unknown[]): Promise<void> {
  await bulkCache(STORES.sales, sales);
}

export async function getCachedSales<T>(): Promise<T[]> {
  return getAll<T>(STORES.sales);
}

export async function cacheSaleLocally(sale: unknown): Promise<void> {
  await putOne(STORES.sales, sale);
}

// ── Pending Sales Queue ──
export interface QueuedSale {
  localId: string;
  saleNumber?: string;
  payload: unknown;
  createdAt: string;
  status: 'pending' | 'syncing' | 'error';
  error?: string;
  tenantId?: string | null;
  locationId?: string | null;
}

export async function queueSale(sale: QueuedSale): Promise<void> {
  await tx(STORES.pendingSales, 'readwrite', s => s.put(sale));
  notifyQueueChanged();
}

export async function getQueuedSales(): Promise<QueuedSale[]> {
  const res = await tx<QueuedSale[]>(STORES.pendingSales, 'readonly', s => s.getAll());
  return Array.isArray(res) ? res : [];
}

export async function getQueuedSalesForTenant(tenantId: string | null): Promise<QueuedSale[]> {
  const all = await getQueuedSales();
  if (!tenantId) return all;
  return all.filter(q => !q.tenantId || q.tenantId === tenantId);
}

export async function updateQueuedSale(localId: string, patch: Partial<QueuedSale>): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(STORES.pendingSales)) return;
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORES.pendingSales, 'readwrite');
    const store = t.objectStore(STORES.pendingSales);
    const getReq = store.get(localId);
    getReq.onsuccess = () => {
      const existing = getReq.result as QueuedSale | undefined;
      if (existing) store.put({ ...existing, ...patch });
    };
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  notifyQueueChanged();
}

export async function removeQueuedSale(localId: string): Promise<void> {
  await tx(STORES.pendingSales, 'readwrite', s => s.delete(localId));
  notifyQueueChanged();
}

export async function getPendingCount(): Promise<number> {
  const c = await tx<number>(STORES.pendingSales, 'readonly', s => s.count());
  return typeof c === 'number' ? c : 0;
}

// ── Unified Queue Snapshot ──
export interface OfflineQueueSnapshot {
  sales: QueuedSale[];
  customers: QueuedCustomer[];
  ops: QueuedOp[];
  totalCount: number;
  errorCount: number;
}

export async function getOfflineQueueSnapshot(tenantId: string | null): Promise<OfflineQueueSnapshot> {
  const [sales, customers, ops] = await Promise.all([
    getQueuedSalesForTenant(tenantId),
    getQueuedCustomersForTenant(tenantId),
    getQueuedOpsForTenant(tenantId),
  ]);
  const totalCount = sales.length + customers.length + ops.length;
  const errorCount =
    sales.filter(s => s.status === 'error').length +
    customers.filter(c => c.status === 'error').length +
    ops.filter(o => o.status === 'error').length;
  return { sales, customers, ops, totalCount, errorCount };
}

// ── Meta ──
export async function setMeta(key: string, value: unknown): Promise<void> {
  await tx(STORES.meta, 'readwrite', s => s.put(value, key));
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return tx<T | undefined>(STORES.meta, 'readonly', s => s.get(key));
}

export async function removeMeta(key: string): Promise<void> {
  await tx(STORES.meta, 'readwrite', s => s.delete(key));
}
