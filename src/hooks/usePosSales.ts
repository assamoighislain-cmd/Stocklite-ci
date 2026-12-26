import { useState, useCallback, useEffect } from 'react';
import { supabase, ensureValidSession } from '../lib/supabase';
import { isAppOnline } from '../lib/offlineMode';
import type { PosSale, PosSaleItem, PosPayment, PaymentMethod, Customer, Commercial } from '../types';
import { translateError } from '../lib/translateError';
import {
  queueSale, getQueuedSales, getQueuedSalesForTenant, removeQueuedSale,
  decrementCachedStock, restoreCachedStock, cacheSales, getCachedSales, cacheSaleLocally,
  getCachedCustomers, getCachedCommerciaux,
  OFFLINE_QUEUE_EVENT, broadcastTabSync, type QueuedSale,
} from '../lib/offlineDb';
import { syncPendingSales } from '../lib/syncManager';

export interface CartItemInput {
  product_id: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  unit_cost: number;
}

export interface TenderInput {
  method: PaymentMethod;
  amount: number;
  reference: string;
}

export interface CreateSaleInput {
  customer_id: string | null;
  commercial_id: string | null;
  caisse_id: string | null;
  location_id?: string | null;
  items: CartItemInput[];
  tenders: TenderInput[];
  discount_pct: number;
  discount_amount?: number;
  tax_rate: number;
  notes: string;
}

export function usePosSales(locationId?: string | null, tenantId?: string | null) {
  const [sales, setSales] = useState<PosSale[]>([]);
  const [loading, setLoading] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [queuedSales, setQueuedSales] = useState<QueuedSale[]>([]);

  const refreshPendingCount = useCallback(async () => {
    const queue = await getQueuedSalesForTenant(tenantId ?? null);
    setPendingCount(queue.length);
    setQueuedSales(queue);
  }, [tenantId]);

  const fetchSales = useCallback(async () => {
    if (!isAppOnline()) {
      const cached = await getCachedSales<PosSale>();
      const filtered = locationId ? cached.filter(s => !s.location_id || s.location_id === locationId) : cached;
      setSales(filtered);
      setLoading(false);
      return;
    }

    try {
      let query = supabase.from('pos_sales').select('*').order('created_at', { ascending: false }).limit(300);
      if (locationId) query = query.eq('location_id', locationId);
      const { data: rows, error } = await query;
      if (error) {
        const cached = await getCachedSales<PosSale>();
        const filtered = locationId ? cached.filter(s => !s.location_id || s.location_id === locationId) : cached;
        setSales(filtered);
        setLoading(false);
        return;
      }
      const saleRows = (rows ?? []) as PosSale[];

      const customerIds = [...new Set(saleRows.map(s => s.customer_id).filter(Boolean) as string[])];
      const commercialIds = [...new Set(saleRows.map(s => s.commercial_id).filter(Boolean) as string[])];
      const custMap = new Map<string, Customer>();
      const commMap = new Map<string, Commercial>();
      if (customerIds.length || commercialIds.length) {
        const [custsRes, commsRes] = await Promise.all([
          customerIds.length ? supabase.from('customers').select('*').in('id', customerIds) : Promise.resolve({ data: [] }),
          commercialIds.length ? supabase.from('commerciaux').select('*').in('id', commercialIds) : Promise.resolve({ data: [] }),
        ]);
        for (const c of (custsRes.data ?? []) as Customer[]) custMap.set(c.id, c);
        for (const c of (commsRes.data ?? []) as Commercial[]) commMap.set(c.id, c);
      }

      const saleIds = saleRows.map(s => s.id);
      const itemsMap = new Map<string, PosSaleItem[]>();
      const payMap = new Map<string, PosPayment[]>();
      if (saleIds.length) {
        const [itemsRes, paysRes] = await Promise.all([
          supabase.from('pos_sale_items').select('*').in('sale_id', saleIds),
          supabase.from('pos_payments').select('*').in('sale_id', saleIds),
        ]);
        for (const it of (itemsRes.data ?? []) as PosSaleItem[]) {
          const arr = itemsMap.get(it.sale_id) ?? [];
          arr.push(it); itemsMap.set(it.sale_id, arr);
        }
        for (const p of (paysRes.data ?? []) as PosPayment[]) {
          const arr = payMap.get(p.sale_id) ?? [];
          arr.push(p); payMap.set(p.sale_id, arr);
        }
      }

      const enriched = saleRows.map(s => ({
        ...s,
        customer: s.customer_id ? custMap.get(s.customer_id) : undefined,
        commercial: s.commercial_id ? commMap.get(s.commercial_id) : undefined,
        items: itemsMap.get(s.id) ?? [],
        payments: payMap.get(s.id) ?? [],
      }));
      setSales(enriched);
      await cacheSales(enriched);
    } catch {
      const cached = await getCachedSales<PosSale>();
      const filtered = locationId ? cached.filter(s => !s.location_id || s.location_id === locationId) : cached;
      setSales(filtered);
    }
    setLoading(false);
  }, [locationId]);

  const runSync = useCallback(async () => {
    await syncPendingSales(locationId ?? null, tenantId ?? null);
    await refreshPendingCount();
    await fetchSales();
  }, [locationId, tenantId, refreshPendingCount, fetchSales]);

  useEffect(() => {
    void refreshPendingCount();
    const onQueueChange = () => { void refreshPendingCount(); };
    window.addEventListener(OFFLINE_QUEUE_EVENT, onQueueChange);
    return () => window.removeEventListener(OFFLINE_QUEUE_EVENT, onQueueChange);
  }, [refreshPendingCount]);

  useEffect(() => { void fetchSales(); }, [fetchSales]);

  async function createSale(input: CreateSaleInput): Promise<PosSale> {
    const effectiveLocationId = input.location_id ?? locationId ?? null;
    if (!effectiveLocationId) throw new Error('Aucune boutique rattachée. Une vente doit obligatoirement être effectuée dans une boutique.');
    const subtotal = input.items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    const discount_amount = Math.min(Math.round((input.discount_amount ?? 0) * 100) / 100, subtotal);
    const afterDiscount = subtotal - discount_amount;
    const tax_amount = Math.round(afterDiscount * (input.tax_rate / 100) * 100) / 100;
    const total = Math.round((afterDiscount + tax_amount) * 100) / 100;

    const now = new Date().toISOString();
    const saleId = crypto.randomUUID();
    const saleNumber = `POS-${saleId.slice(0, 8).toUpperCase()}`;

    const enqueueOfflineSale = async (): Promise<PosSale> => {
      const queued: QueuedSale = {
        localId: saleId,
        saleNumber,
        payload: input,
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
        locationId: effectiveLocationId,
      };
      await queueSale(queued);
      await decrementCachedStock(input.items.map(i => ({ product_id: i.product_id, quantity: i.quantity })));
      await refreshPendingCount();

      const itemRows = input.items.map(i => ({
        id: crypto.randomUUID(), sale_id: saleId, product_id: i.product_id,
        description: i.description, quantity: i.quantity, unit_price: i.unit_price,
        unit_cost: i.unit_cost ?? 0,
        total: Math.round(i.quantity * i.unit_price * 100) / 100,
        created_at: now, updated_at: now,
      }));
      const payRows = input.tenders.map(t => ({
        id: crypto.randomUUID(), sale_id: saleId, method: t.method,
        amount: t.amount, reference: t.reference, created_at: now, updated_at: now,
      }));

      const [cachedCusts, cachedComms] = await Promise.all([
        getCachedCustomers<Customer>().catch(() => [] as Customer[]),
        getCachedCommerciaux<Commercial>().catch(() => [] as Commercial[]),
      ]);
      const customer = input.customer_id
        ? (cachedCusts.find(c => c.id === input.customer_id) ?? sales.find(s => s.customer_id === input.customer_id)?.customer)
        : undefined;
      const commercial = input.commercial_id
        ? (cachedComms.find(c => c.id === input.commercial_id) ?? sales.find(s => s.commercial_id === input.commercial_id)?.commercial)
        : undefined;

      const localSale = {
        id: saleId, sale_number: saleNumber, customer_id: input.customer_id,
        commercial_id: input.commercial_id,
        customer, commercial,
        user_id: null, caisse_id: input.caisse_id ?? null, location_id: effectiveLocationId,
        subtotal, discount_pct: input.discount_pct, discount_amount,
        tax_rate: input.tax_rate, tax_amount, total, notes: input.notes,
        created_at: now,
        items: itemRows,
        payments: payRows,
      } as PosSale;

      setSales(prev => [localSale, ...prev]);
      await cacheSaleLocally(localSale);
      broadcastTabSync({ type: 'data-mutated', domains: ['posSales', 'products'], timestamp: Date.now() });
      return localSale;
    };

    if (!isAppOnline()) {
      return enqueueOfflineSale();
    }

    let userId: string | null = null;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      userId = user?.id ?? null;
    } catch {
      return enqueueOfflineSale();
    }

    let insertErrMsg: string | null = null;
    try {
      const { error } = await supabase.from('pos_sales').insert({
        id: saleId, sale_number: saleNumber, customer_id: input.customer_id,
        commercial_id: input.commercial_id, user_id: userId,
        caisse_id: input.caisse_id ?? null, location_id: effectiveLocationId,
        subtotal, discount_pct: input.discount_pct, discount_amount,
        tax_rate: input.tax_rate, tax_amount, total, notes: input.notes,
        created_at: now, updated_at: now,
      });
      if (error) insertErrMsg = error.message;
    } catch {
      return enqueueOfflineSale();
    }

    if (insertErrMsg) {
      if (/network|fetch|Failed to fetch|ERR_|Load failed/i.test(insertErrMsg)) {
        return enqueueOfflineSale();
      }
      throw new Error(translateError(insertErrMsg));
    }

    const itemRows = input.items.map(i => ({
      id: crypto.randomUUID(), sale_id: saleId, product_id: i.product_id,
      description: i.description, quantity: i.quantity, unit_price: i.unit_price,
      unit_cost: i.unit_cost ?? 0,
      created_at: now, updated_at: now,
    }));
    if (itemRows.length) {
      const { error: itemErr } = await supabase.from('pos_sale_items').insert(itemRows);
      if (itemErr) throw new Error(itemErr.message);
    }

    const payRows = input.tenders.map(t => ({
      id: crypto.randomUUID(), sale_id: saleId, method: t.method,
      amount: t.amount, reference: t.reference, created_at: now, updated_at: now,
    }));
    if (payRows.length) {
      const { error: payErr } = await supabase.from('pos_payments').insert(payRows);
      if (payErr) throw new Error(payErr.message);
    }

    for (const item of input.items) {
      if (!item.product_id) continue;
      const { data: prod } = await supabase.from('products').select('track_stock').eq('id', item.product_id).maybeSingle();
      if (!prod?.track_stock) continue;

      const { data: ls } = await supabase
        .from('location_stock')
        .select('*')
        .eq('product_id', item.product_id)
        .eq('location_id', effectiveLocationId)
        .maybeSingle();
      const lsId = (ls?.id as string | undefined) ?? `${item.product_id}_${effectiveLocationId}`;
      const current = Number(ls?.stock_quantity ?? 0);
      const newQty = Math.max(0, current - item.quantity);
      await supabase.from('location_stock').upsert({
        id: lsId, product_id: item.product_id, location_id: effectiveLocationId,
        stock_quantity: newQty, stock_min: ls?.stock_min ?? 0,
        price: ls?.price ?? null, updated_at: now,
      }, { onConflict: 'product_id,location_id' });

      const mvId = crypto.randomUUID();
      await supabase.from('stock_movements').insert({
        id: mvId, product_id: item.product_id, type: 'vente',
        quantity: item.quantity, unit_cost: item.unit_price,
        reference: saleNumber, notes: '', location_id: effectiveLocationId,
        created_at: now, updated_at: now,
      });
    }

    const [cachedCusts, cachedComms] = await Promise.all([
      getCachedCustomers<Customer>().catch(() => [] as Customer[]),
      getCachedCommerciaux<Commercial>().catch(() => [] as Commercial[]),
    ]);
    const customer = input.customer_id
      ? (cachedCusts.find(c => c.id === input.customer_id) ?? sales.find(s => s.customer_id === input.customer_id)?.customer)
      : undefined;
    const commercial = input.commercial_id
      ? (cachedComms.find(c => c.id === input.commercial_id) ?? sales.find(s => s.commercial_id === input.commercial_id)?.commercial)
      : undefined;

    broadcastTabSync({ type: 'data-mutated', domains: ['posSales', 'products', 'movements'], timestamp: Date.now() });
    await fetchSales();
    return {
      id: saleId, sale_number: saleNumber, customer_id: input.customer_id,
      commercial_id: input.commercial_id,
      customer, commercial,
      user_id: userId, caisse_id: input.caisse_id ?? null, location_id: effectiveLocationId,
      subtotal, discount_pct: input.discount_pct, discount_amount,
      tax_rate: input.tax_rate, tax_amount, total, notes: input.notes,
      created_at: now,
      items: itemRows.map(r => ({ ...r, total: r.quantity * r.unit_price })),
      payments: payRows,
    } as PosSale;
  }

  async function cancelQueuedSale(localId: string): Promise<void> {
    const queued = queuedSales.find(q => q.localId === localId);
    if (queued) {
      const payload = queued.payload as CreateSaleInput;
      await restoreCachedStock(payload.items.map(i => ({ product_id: i.product_id, quantity: i.quantity })));
    }
    await removeQueuedSale(localId);
    setSales(prev => prev.filter(s => s.id !== localId));
    await refreshPendingCount();
  }

  async function manualSync(): Promise<void> {
    await runSync();
  }

  async function returnSaleItems(saleId: string, returns: { item_id: string; product_id: string | null; quantity: number }[], reason: string): Promise<void> {
    if (!isAppOnline()) throw new Error('Retour impossible hors ligne.');
    const { data: sale } = await supabase.from('pos_sales').select('*').eq('id', saleId).maybeSingle();
    if (!sale) throw new Error('Vente introuvable.');
    const saleLocationId = (sale as { location_id: string }).location_id ?? locationId;
    if (!saleLocationId) throw new Error('Aucune boutique rattachée à cette vente.');

    const saleRef = (sale as { sale_number: string }).sale_number;
    const now = new Date().toISOString();

    for (const r of returns) {
      if (!r.product_id || r.quantity <= 0) continue;
      const { data: ls } = await supabase
        .from('location_stock')
        .select('*')
        .eq('product_id', r.product_id)
        .eq('location_id', saleLocationId)
        .maybeSingle();
      const lsId = (ls?.id as string | undefined) ?? `${r.product_id}_${saleLocationId}`;
      const current = Number(ls?.stock_quantity ?? 0);
      const newQty = current + r.quantity;
      await supabase.from('location_stock').upsert({
        id: lsId, product_id: r.product_id, location_id: saleLocationId,
        stock_quantity: newQty, stock_min: ls?.stock_min ?? 0,
        price: ls?.price ?? null, updated_at: now,
      }, { onConflict: 'product_id,location_id' });

      await supabase.from('stock_movements').insert({
        id: crypto.randomUUID(), product_id: r.product_id, type: 'retour',
        quantity: r.quantity, unit_cost: 0,
        reference: saleRef, notes: reason || 'Retour vente caisse',
        location_id: saleLocationId, created_at: now, updated_at: now,
      });
    }

    await fetchSales();
  }

  async function deleteSale(saleId: string): Promise<void> {
    if (!isAppOnline()) throw new Error('Suppression impossible hors ligne.');

    const { data: sale } = await supabase.from('pos_sales').select('*').eq('id', saleId).maybeSingle();
    if (!sale) throw new Error('Vente introuvable.');

    const { data: items } = await supabase.from('pos_sale_items').select('*').eq('sale_id', saleId);

    for (const item of (items ?? []) as PosSaleItem[]) {
      if (!item.product_id) continue;
      const { data: ls } = await supabase
        .from('location_stock')
        .select('*')
        .eq('product_id', item.product_id)
        .eq('location_id', sale.location_id)
        .maybeSingle();
      if (ls) {
        const current = Number(ls.stock_quantity ?? 0);
        const newQty = current + item.quantity;
        await supabase.from('location_stock').upsert({
          id: ls.id, product_id: item.product_id, location_id: sale.location_id,
          stock_quantity: newQty, stock_min: ls.stock_min ?? 0,
          price: ls.price ?? null, updated_at: new Date().toISOString(),
        }, { onConflict: 'product_id,location_id' });
      }
      await supabase.from('stock_movements').delete()
        .eq('reference', sale.sale_number).eq('product_id', item.product_id);
    }

    await supabase.from('pos_sale_items').delete().eq('sale_id', saleId);
    await supabase.from('pos_payments').delete().eq('sale_id', saleId);
    const { error } = await supabase.from('pos_sales').delete().eq('id', saleId);
    if (error) throw new Error(translateError(error.message));

    await fetchSales();
  }

  const fetchSaleById = useCallback(async (saleId: string): Promise<PosSale | null> => {
    const localMatch = sales.find(s => s.id === saleId) ?? null;
    if (!isAppOnline()) {
      if (localMatch) return localMatch;
      const cached = await getCachedSales<PosSale>();
      return cached.find(s => s.id === saleId) ?? null;
    }
    try {
      const { data: row, error } = await supabase.from('pos_sales').select('*').eq('id', saleId).maybeSingle();
      if (error || !row) return localMatch;
      const saleRow = row as PosSale;
      const [itemsRes, paysRes, custRes, commRes] = await Promise.all([
        supabase.from('pos_sale_items').select('*').eq('sale_id', saleId),
        supabase.from('pos_payments').select('*').eq('sale_id', saleId),
        saleRow.customer_id
          ? supabase.from('customers').select('*').eq('id', saleRow.customer_id).maybeSingle()
          : Promise.resolve({ data: null }),
        saleRow.commercial_id
          ? supabase.from('commerciaux').select('*').eq('id', saleRow.commercial_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      return {
        ...saleRow,
        customer: (custRes.data as Customer | null) ?? undefined,
        commercial: (commRes.data as Commercial | null) ?? undefined,
        items: (itemsRes.data ?? []) as PosSaleItem[],
        payments: (paysRes.data ?? []) as PosPayment[],
      };
    } catch {
      return localMatch;
    }
  }, [sales]);

  const fetchSaleForOrder = useCallback(
    async (orderNumber: string, orderNotes?: string | null): Promise<PosSale | null> => {
      const inMemory = sales.find(
        s =>
          (s.notes && s.notes.includes(orderNumber)) ||
          (orderNotes && orderNotes.includes(s.sale_number)),
      );
      if (inMemory) return inMemory;

      const receiptMatch = orderNotes?.match(/POS-[A-Z0-9-]+/i);
      const saleNumberFromNotes = receiptMatch?.[0]?.toUpperCase() ?? null;

      if (!isAppOnline()) {
        const cached = await getCachedSales<PosSale>();
        return (
          cached.find(
            s =>
              (saleNumberFromNotes && s.sale_number.toUpperCase() === saleNumberFromNotes) ||
              (s.notes && s.notes.includes(orderNumber)),
          ) ?? null
        );
      }

      try {
        let row: PosSale | null = null;
        if (saleNumberFromNotes) {
          const { data } = await supabase
            .from('pos_sales')
            .select('*')
            .eq('sale_number', saleNumberFromNotes)
            .maybeSingle();
          if (data) row = data as PosSale;
        }
        if (!row && orderNumber) {
          const { data } = await supabase
            .from('pos_sales')
            .select('*')
            .ilike('notes', `%${orderNumber}%`)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (data) row = data as PosSale;
        }
        if (!row) return null;

        const [itemsRes, paysRes, custRes, commRes] = await Promise.all([
          supabase.from('pos_sale_items').select('*').eq('sale_id', row.id),
          supabase.from('pos_payments').select('*').eq('sale_id', row.id),
          row.customer_id
            ? supabase.from('customers').select('*').eq('id', row.customer_id).maybeSingle()
            : Promise.resolve({ data: null }),
          row.commercial_id
            ? supabase.from('commerciaux').select('*').eq('id', row.commercial_id).maybeSingle()
            : Promise.resolve({ data: null }),
        ]);

        const enriched: PosSale = {
          ...row,
          customer: (custRes.data as Customer | null) ?? undefined,
          commercial: (commRes.data as Commercial | null) ?? undefined,
          items: (itemsRes.data ?? []) as PosSaleItem[],
          payments: (paysRes.data ?? []) as PosPayment[],
        };
        setSales(prev => (prev.some(s => s.id === enriched.id) ? prev : [enriched, ...prev]));
        await cacheSaleLocally(enriched);
        return enriched;
      } catch {
        return null;
      }
    },
    [sales],
  );

  async function settleSale(saleId: string, tenders: TenderInput[]): Promise<PosSale | null> {
    const validTenders = tenders
      .map(t => ({
        method: t.method,
        amount: Math.round((Number(t.amount) || 0) * 100) / 100,
        reference: (t.reference ?? '').trim(),
      }))
      .filter(t => t.amount > 0);

    if (validTenders.length === 0) {
      throw new Error('Veuillez saisir au moins un montant de règlement supérieur à 0.');
    }

    const now = new Date().toISOString();
    const payRows: PosPayment[] = validTenders.map(t => ({
      id: crypto.randomUUID(),
      sale_id: saleId,
      method: t.method,
      amount: t.amount,
      reference: t.reference,
      created_at: now,
    }));

    // Check if this sale is still queued offline (not yet pushed to Supabase)
    const allQueued = await getQueuedSales();
    const queuedMatch = allQueued.find(q => q.localId === saleId);
    if (queuedMatch) {
      const payload = queuedMatch.payload as CreateSaleInput;
      const updatedQueued: QueuedSale = {
        ...queuedMatch,
        payload: {
          ...payload,
          tenders: [...(payload.tenders ?? []), ...validTenders],
        },
      };
      await queueSale(updatedQueued);
      const existing = sales.find(s => s.id === saleId) ?? null;
      const updatedSale: PosSale | null = existing
        ? { ...existing, payments: [...(existing.payments ?? []), ...payRows] }
        : null;
      if (updatedSale) {
        setSales(prev => prev.map(s => (s.id === saleId ? updatedSale : s)));
        await cacheSaleLocally(updatedSale);
      }
      broadcastTabSync({ type: 'data-mutated', domains: ['posSales'], timestamp: Date.now() });
      return updatedSale;
    }

    const existingBefore = sales.find(s => s.id === saleId) ?? null;
    const saleTenantId =
      (existingBefore as (PosSale & { tenant_id?: string | null }) | null)?.tenant_id ??
      tenantId ??
      null;

    if (isAppOnline()) {
      await ensureValidSession();

      const buildPayload = (includeUpdatedAt: boolean, includeTenantId: boolean) =>
        payRows.map(p => ({
          id: p.id,
          sale_id: p.sale_id,
          method: p.method,
          amount: p.amount,
          reference: p.reference,
          created_at: now,
          ...(includeUpdatedAt ? { updated_at: now } : {}),
          ...(includeTenantId && saleTenantId ? { tenant_id: saleTenantId } : {}),
        }));

      let { error } = await supabase.from('pos_payments').insert(buildPayload(true, Boolean(saleTenantId)));

      // Fallback if schema differs (e.g. updated_at or tenant_id column absent/restricted)
      if (error && /column .* does not exist|schema cache/i.test(error.message)) {
        const retry = await supabase.from('pos_payments').insert(buildPayload(false, false));
        error = retry.error;
      }

      if (error) {
        throw new Error(translateError(error.message));
      }
    }

    const optimisticSale: PosSale | null = existingBefore
      ? {
          ...existingBefore,
          payments: [...(existingBefore.payments ?? []), ...payRows],
        }
      : null;

    if (optimisticSale) {
      setSales(prev => prev.map(s => (s.id === saleId ? optimisticSale : s)));
      await cacheSaleLocally(optimisticSale);
    }

    let authoritativeSale: PosSale | null = optimisticSale;
    if (isAppOnline()) {
      broadcastTabSync({ type: 'data-mutated', domains: ['posSales'], timestamp: Date.now() });
      const fetched = await fetchSaleById(saleId);
      if (fetched && (fetched.payments?.length ?? 0) > 0) {
        authoritativeSale = fetched;
        setSales(prev =>
          prev.some(s => s.id === fetched.id)
            ? prev.map(s => (s.id === fetched.id ? fetched : s))
            : [fetched, ...prev],
        );
        await cacheSaleLocally(fetched);
      }
      void fetchSales();
    }

    return authoritativeSale;
  }

  async function updateSalePaymentMethod(
    saleId: string,
    method: PaymentMethod,
    reference = '',
    amount?: number,
  ): Promise<void> {
    const now = new Date().toISOString();
    const hasAmount = typeof amount === 'number' && Number.isFinite(amount) && amount >= 0;
    const currentSale = sales.find(s => s.id === saleId);
    const hasExistingPayment = (currentSale?.payments?.length ?? 0) > 0;

    if (!hasExistingPayment) {
      if (hasAmount && amount > 0) {
        await settleSale(saleId, [{ method, amount, reference }]);
      }
      return;
    }

    setSales(prev =>
      prev.map(s =>
        s.id === saleId
          ? {
              ...s,
              payments: (s.payments ?? []).map((p, idx) =>
                idx === 0 ? { ...p, method, reference, ...(hasAmount ? { amount } : {}) } : p,
              ),
            }
          : s,
      ),
    );
    if (isAppOnline()) {
      await ensureValidSession();
      const firstPaymentId = currentSale?.payments?.[0]?.id;
      const patch: Record<string, unknown> = { method, reference, updated_at: now };
      if (hasAmount) patch.amount = amount;
      const query = firstPaymentId
        ? supabase.from('pos_payments').update(patch).eq('id', firstPaymentId)
        : supabase.from('pos_payments').update(patch).eq('sale_id', saleId);
      const { error } = await query;
      if (error) throw new Error(translateError(error.message));
      broadcastTabSync({ type: 'data-mutated', domains: ['posSales'], timestamp: Date.now() });
      await fetchSales();
    }
  }

  return {
    sales,
    loading,
    fetchSales,
    fetchSaleForOrder,
    createSale,
    settleSale,
    updateSalePaymentMethod,
    pendingCount,
    queuedSales,
    manualSync,
    cancelQueuedSale,
    deleteSale,
    returnSaleItems,
  };
}

export type PosSalePaymentStatus = 'regle' | 'partiel' | 'non_regle';

export function getPosSalePaymentStatus(sale: Pick<PosSale, 'total' | 'payments'>): {
  status: PosSalePaymentStatus;
  total: number;
  totalPaid: number;
  remaining: number;
  change: number;
} {
  const total = Math.max(0, Math.round(Number(sale.total) || 0));
  const totalPaid = Math.round(
    (sale.payments ?? []).reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
  );
  const remaining = Math.max(0, total - totalPaid);
  const change = Math.max(0, totalPaid - total);
  const status: PosSalePaymentStatus =
    total === 0 || remaining <= 0
      ? 'regle'
      : totalPaid > 0
        ? 'partiel'
        : 'non_regle';
  return { status, total, totalPaid, remaining, change };
}
