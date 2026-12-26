import { useState, useCallback, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import type { Order, OrderItem, OrderStatus, Customer, Commercial, PosSale, Product } from '../types';
import type { CreateInvoiceInput } from './useInvoices';
import type { CreateSaleInput, TenderInput } from './usePosSales';
import { translateError } from '../lib/translateError';
import {
  cacheOrders, getCachedOrders, cacheOrderLocally,
  getCachedCustomers, getCachedCommerciaux,
  queueOp, broadcastTabSync, type QueuedOp,
} from '../lib/offlineDb';
import { isAppOnline } from '../lib/offlineMode';

function sortOrdersDesc(list: Order[]): Order[] {
  return [...list].sort((a, b) => {
    const tA = new Date(a.created_at || a.date || 0).getTime() || 0;
    const tB = new Date(b.created_at || b.date || 0).getTime() || 0;
    if (tB !== tA) return tB - tA;
    const dA = new Date(a.date || 0).getTime() || 0;
    const dB = new Date(b.date || 0).getTime() || 0;
    if (dB !== dA) return dB - dA;
    return (b.order_number ?? '').localeCompare(a.order_number ?? '');
  });
}

export interface LineItemInput {
  id?: string;
  product_id: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  sort_order: number;
}

export interface CreateOrderInput {
  customer_id: string;
  commercial_id: string | null;
  date: string;
  tax_rate: number;
  notes: string;
  items: LineItemInput[];
  contact_name?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
}

function calcTotals(items: LineItemInput[], taxRate: number) {
  const subtotal = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  const tax_amount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
  const total = Math.round((subtotal + tax_amount) * 100) / 100;
  return { subtotal: Math.round(subtotal * 100) / 100, tax_amount, total };
}

export function useOrders(locationId?: string | null, tenantId?: string | null) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchAll = useCallback(async () => {
    if (!isAppOnline()) {
      const cached = await getCachedOrders<Order>();
      const filtered = locationId ? cached.filter(o => !o.location_id || o.location_id === locationId) : cached;
      setOrders(sortOrdersDesc(filtered));
      setLoading(false);
      return;
    }

    try {
      let query = supabase.from('orders').select('*').order('created_at', { ascending: false }).limit(200);
      if (locationId) query = query.eq('location_id', locationId);
      const { data: rows, error } = await query;
      if (error) {
        const cached = await getCachedOrders<Order>();
        const filtered = locationId ? cached.filter(o => !o.location_id || o.location_id === locationId) : cached;
        setOrders(sortOrdersDesc(filtered));
        setLoading(false);
        return;
      }
      const orderRows = (rows ?? []) as Order[];

      const customerIds = [...new Set(orderRows.map(o => o.customer_id).filter(Boolean) as string[])];
      const commercialIds = [...new Set(orderRows.map(o => o.commercial_id).filter(Boolean) as string[])];
      const custMap = new Map<string, Customer>();
      const commMap = new Map<string, Commercial>();
      if (customerIds.length) {
        const { data: custs } = await supabase.from('customers').select('*').in('id', customerIds);
        for (const c of (custs ?? []) as Customer[]) custMap.set(c.id, c);
      }
      if (commercialIds.length) {
        const { data: comms } = await supabase.from('commerciaux').select('*').in('id', commercialIds);
        for (const c of (comms ?? []) as Commercial[]) commMap.set(c.id, c);
      }

      const orderIds = orderRows.map(o => o.id);
      const itemsMap = new Map<string, OrderItem[]>();
      if (orderIds.length) {
        const { data: allItems } = await supabase.from('order_items').select('*').in('order_id', orderIds);
        for (const it of (allItems ?? []) as OrderItem[]) {
          const arr = itemsMap.get(it.order_id) ?? [];
          arr.push(it); itemsMap.set(it.order_id, arr);
        }
      }

      const enriched = orderRows.map(o => ({
        ...o,
        customer: o.customer_id ? custMap.get(o.customer_id) : undefined,
        commercial: o.commercial_id ? commMap.get(o.commercial_id) : undefined,
        items: (itemsMap.get(o.id) ?? []).sort((a, b) => a.sort_order - b.sort_order),
      }));
      const sorted = sortOrdersDesc(enriched);
      setOrders(sorted);
      await cacheOrders(sorted);
    } catch {
      const cached = await getCachedOrders<Order>();
      const filtered = locationId ? cached.filter(o => !o.location_id || o.location_id === locationId) : cached;
      setOrders(sortOrdersDesc(filtered));
    }
    setLoading(false);
  }, [locationId]);

  useEffect(() => { void fetchAll(); }, [fetchAll]);

  async function fetchOne(id: string): Promise<Order | null> {
    if (!isAppOnline()) {
      const localMatch = orders.find(o => o.id === id);
      if (localMatch) return localMatch;
      const cached = await getCachedOrders<Order>();
      return cached.find(o => o.id === id) ?? null;
    }

    try {
      const { data: ord, error } = await supabase.from('orders').select('*').eq('id', id).maybeSingle();
      if (error || !ord) {
        const cached = await getCachedOrders<Order>();
        return cached.find(o => o.id === id) ?? null;
      }
      const order = ord as Order;
      const { data: items } = await supabase.from('order_items').select('*').eq('order_id', id).order('sort_order');
      let customer: Customer | undefined;
      if (order.customer_id) {
        const { data: c } = await supabase.from('customers').select('*').eq('id', order.customer_id).maybeSingle();
        if (c) customer = c as Customer;
      }
      let commercial: Commercial | undefined;
      if (order.commercial_id) {
        const { data: c } = await supabase.from('commerciaux').select('*').eq('id', order.commercial_id).maybeSingle();
        if (c) commercial = c as Commercial;
      }
      return { ...order, customer, commercial, items: (items ?? []) as OrderItem[] };
    } catch {
      const cached = await getCachedOrders<Order>();
      return cached.find(o => o.id === id) ?? null;
    }
  }

  async function create(input: CreateOrderInput): Promise<Order> {
    const { subtotal, tax_amount, total } = calcTotals(input.items, input.tax_rate);
    const now = new Date().toISOString();
    const ordId = crypto.randomUUID();
    const ordNumber = `CMD-${ordId.slice(0, 8).toUpperCase()}`;

    const enqueueOfflineOrder = async () => {
      const queued: QueuedOp = {
        localId: ordId,
        op: 'order',
        payload: { ...input, _id: ordId, _number: ordNumber, _location_id: locationId ?? null },
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
        locationId: locationId ?? null,
      };
      await queueOp(queued);
      const localItems: OrderItem[] = input.items.map(i => ({
        id: crypto.randomUUID(),
        order_id: ordId,
        product_id: i.product_id || null,
        description: i.description,
        quantity: i.quantity,
        unit_price: i.unit_price,
        total: Math.round(i.quantity * i.unit_price * 100) / 100,
        sort_order: i.sort_order,
        printed_at: null,
        created_at: now,
      }));
      const [cachedCusts, cachedComms] = await Promise.all([
        getCachedCustomers<Customer>().catch(() => [] as Customer[]),
        getCachedCommerciaux<Commercial>().catch(() => [] as Commercial[]),
      ]);
      const customer = input.customer_id
        ? (cachedCusts.find(c => c.id === input.customer_id) ?? orders.find(o => o.customer_id === input.customer_id)?.customer)
        : undefined;
      const commercial = input.commercial_id
        ? (cachedComms.find(c => c.id === input.commercial_id) ?? orders.find(o => o.commercial_id === input.commercial_id)?.commercial)
        : undefined;
      const localOrder = {
        id: ordId, order_number: ordNumber, customer_id: input.customer_id,
        commercial_id: input.commercial_id, location_id: locationId ?? null,
        customer, commercial,
        date: input.date, status: 'brouillon', tax_rate: input.tax_rate,
        subtotal, tax_amount, total, notes: input.notes, created_by: null,
        contact_name: input.contact_name ?? null, contact_email: input.contact_email ?? null, contact_phone: input.contact_phone ?? null,
        items: localItems,
        created_at: now, updated_at: now,
      } as Order;
      setOrders(prev => sortOrdersDesc([localOrder, ...prev]));
      await cacheOrderLocally(localOrder);
      broadcastTabSync({ type: 'data-mutated', domains: ['orders'], timestamp: Date.now() });
      return localOrder;
    };

    if (!isAppOnline()) {
      return enqueueOfflineOrder();
    }

    try {
      const { error } = await supabase.from('orders').insert({
        id: ordId, order_number: ordNumber, customer_id: input.customer_id,
        commercial_id: input.commercial_id, location_id: locationId ?? null,
        date: input.date, status: 'brouillon', tax_rate: input.tax_rate,
        subtotal, tax_amount, total, notes: input.notes,
        contact_name: input.contact_name ?? null, contact_email: input.contact_email ?? null, contact_phone: input.contact_phone ?? null,
        created_by: null, created_at: now, updated_at: now,
      });
      if (error) {
        if (/network|fetch|Failed to fetch|ERR_|Load failed/i.test(error.message)) return enqueueOfflineOrder();
        throw new Error(translateError(error.message));
      }
    } catch (err) {
      if (err instanceof TypeError) return enqueueOfflineOrder();
      throw err;
    }

    const itemRows = input.items.map(i => ({
      id: crypto.randomUUID(), order_id: ordId, product_id: i.product_id || null,
      description: i.description, quantity: i.quantity, unit_price: i.unit_price,
      sort_order: i.sort_order, printed_at: null as string | null,
      created_at: now, updated_at: now,
    }));
    if (itemRows.length) await supabase.from('order_items').insert(itemRows);

    broadcastTabSync({ type: 'data-mutated', domains: ['orders'], timestamp: Date.now() });
    await fetchAll();
    const fresh = await fetchOne(ordId);
    if (fresh) return fresh;
    return {
      id: ordId, order_number: ordNumber, customer_id: input.customer_id,
      commercial_id: input.commercial_id, location_id: locationId ?? null,
      date: input.date, status: 'brouillon', tax_rate: input.tax_rate,
      subtotal, tax_amount, total, notes: input.notes, created_by: null,
      contact_name: input.contact_name ?? null, contact_email: input.contact_email ?? null, contact_phone: input.contact_phone ?? null,
      items: itemRows.map(r => ({
        ...r,
        total: Math.round(r.quantity * r.unit_price * 100) / 100,
      })),
      created_at: now, updated_at: now,
    } as Order;
  }

  async function update(id: string, input: Partial<CreateOrderInput> & { status?: OrderStatus }): Promise<Order | null> {
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = { updated_at: now };
    if (input.customer_id !== undefined) patch.customer_id = input.customer_id;
    if (input.commercial_id !== undefined) patch.commercial_id = input.commercial_id;
    if (input.date !== undefined) patch.date = input.date;
    if (input.notes !== undefined) patch.notes = input.notes;
    if (input.status !== undefined) patch.status = input.status;
    if (input.contact_name !== undefined) patch.contact_name = input.contact_name;
    if (input.contact_email !== undefined) patch.contact_email = input.contact_email;
    if (input.contact_phone !== undefined) patch.contact_phone = input.contact_phone;

    const enqueueOfflineUpdate = async (): Promise<Order | null> => {
      let base = orders.find(o => o.id === id) ?? null;
      if (!base) {
        const cached = await getCachedOrders<Order>();
        base = cached.find(o => o.id === id) ?? null;
      }
      if (!base) return null;

      const existingById = new Map((base.items ?? []).map(it => [it.id, it]));
      const nextTaxRate = input.tax_rate ?? base.tax_rate ?? 0;
      const nextItems: OrderItem[] = input.items !== undefined
        ? input.items.map(i => {
            const itemId = i.id || crypto.randomUUID();
            const prev = i.id ? existingById.get(i.id) : undefined;
            return {
              id: itemId,
              order_id: id,
              product_id: i.product_id || null,
              description: i.description,
              quantity: i.quantity,
              unit_price: i.unit_price,
              total: Math.round(i.quantity * i.unit_price * 100) / 100,
              sort_order: i.sort_order,
              printed_at: prev?.printed_at ?? null,
            } as OrderItem;
          })
        : (base.items ?? []);

      const totals = input.items !== undefined || input.tax_rate !== undefined
        ? calcTotals(
            nextItems.map(it => ({
              id: it.id,
              product_id: it.product_id,
              description: it.description,
              quantity: Number(it.quantity),
              unit_price: Number(it.unit_price),
              sort_order: it.sort_order,
            })),
            nextTaxRate,
          )
        : { subtotal: base.subtotal, tax_amount: base.tax_amount, total: base.total };

      const updatedOrder: Order = {
        ...base,
        customer_id: input.customer_id ?? base.customer_id,
        commercial_id: input.commercial_id !== undefined ? input.commercial_id : base.commercial_id,
        date: input.date ?? base.date,
        status: input.status ?? base.status,
        notes: input.notes ?? base.notes,
        contact_name: input.contact_name !== undefined ? input.contact_name : base.contact_name,
        contact_email: input.contact_email !== undefined ? input.contact_email : base.contact_email,
        contact_phone: input.contact_phone !== undefined ? input.contact_phone : base.contact_phone,
        tax_rate: nextTaxRate,
        subtotal: totals.subtotal,
        tax_amount: totals.tax_amount,
        total: totals.total,
        items: nextItems,
        updated_at: now,
      };

      const queued: QueuedOp = {
        localId: crypto.randomUUID(),
        op: 'order',
        payload: {
          _id: id,
          _number: updatedOrder.order_number,
          _location_id: updatedOrder.location_id ?? locationId ?? null,
          _isUpdate: true,
          _status: updatedOrder.status,
          customer_id: updatedOrder.customer_id,
          commercial_id: updatedOrder.commercial_id,
          date: updatedOrder.date,
          tax_rate: updatedOrder.tax_rate,
          notes: updatedOrder.notes,
          contact_name: updatedOrder.contact_name ?? null,
          contact_email: updatedOrder.contact_email ?? null,
          contact_phone: updatedOrder.contact_phone ?? null,
          items: nextItems.map(it => ({
            id: it.id,
            product_id: it.product_id,
            description: it.description,
            quantity: Number(it.quantity),
            unit_price: Number(it.unit_price),
            sort_order: it.sort_order,
            printed_at: it.printed_at ?? null,
          })),
        },
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
        locationId: updatedOrder.location_id ?? locationId ?? null,
      };
      await queueOp(queued);
      setOrders(prev => prev.map(o => (o.id === id ? updatedOrder : o)));
      await cacheOrderLocally(updatedOrder);
      broadcastTabSync({ type: 'data-mutated', domains: ['orders'], timestamp: Date.now() });
      return updatedOrder;
    };

    if (!isAppOnline()) {
      return enqueueOfflineUpdate();
    }

    if (input.items !== undefined) {
      const taxRate = input.tax_rate ?? 0;
      const { subtotal, tax_amount, total } = calcTotals(input.items, taxRate);
      patch.tax_rate = taxRate; patch.subtotal = subtotal; patch.tax_amount = tax_amount; patch.total = total;

      const { data: existing } = await supabase.from('order_items').select('*').eq('order_id', id);
      const existingMap = new Map((existing ?? []).map(e => [e.id, e]));
      const inputIds = new Set(input.items.map(i => i.id).filter(Boolean) as string[]);

      for (const it of existing ?? []) {
        if (!inputIds.has(it.id)) {
          const { error: delErr } = await supabase.from('order_items').delete().eq('id', it.id);
          if (delErr) throw new Error(translateError(delErr.message));
        }
      }

      for (const i of input.items) {
        if (i.id && existingMap.has(i.id)) {
          const { error: updErr } = await supabase.from('order_items').update({
            product_id: i.product_id || null, description: i.description,
            quantity: i.quantity, unit_price: i.unit_price,
            sort_order: i.sort_order, updated_at: now,
          }).eq('id', i.id);
          if (updErr) throw new Error(translateError(updErr.message));
        } else {
          const newId = i.id ?? crypto.randomUUID();
          const { error: insErr } = await supabase.from('order_items').insert({
            id: newId, order_id: id, product_id: i.product_id || null,
            description: i.description, quantity: i.quantity, unit_price: i.unit_price,
            sort_order: i.sort_order, printed_at: null,
            created_at: now, updated_at: now,
          });
          if (insErr) throw new Error(translateError(insErr.message));
        }
      }
    }

    const { error: ordErr } = await supabase.from('orders').update(patch).eq('id', id);
    if (ordErr) throw new Error(translateError(ordErr.message));
    broadcastTabSync({ type: 'data-mutated', domains: ['orders'], timestamp: Date.now() });
    await fetchAll();
    return fetchOne(id);
  }

  async function removeItem(orderId: string, itemId: string): Promise<Order | null> {
    if (!isAppOnline()) {
      const base = orders.find(o => o.id === orderId) ?? (await getCachedOrders<Order>()).find(o => o.id === orderId);
      if (!base) return null;
      const remaining = (base.items ?? [])
        .filter(it => it.id !== itemId)
        .map((r, idx) => ({
          id: r.id,
          product_id: r.product_id,
          description: r.description,
          quantity: Number(r.quantity),
          unit_price: Number(r.unit_price),
          sort_order: idx,
        }));
      return update(orderId, { tax_rate: base.tax_rate, items: remaining });
    }
    const now = new Date().toISOString();
    const { data: deleted, error: delErr } = await supabase
      .from('order_items')
      .delete()
      .eq('id', itemId)
      .eq('order_id', orderId)
      .select('id');
    if (delErr) throw new Error(translateError(delErr.message));
    if (!deleted || deleted.length === 0) {
      throw new Error('Suppression refusée : permissions insuffisantes ou article déjà supprimé.');
    }

    const [{ data: ordRow, error: ordReadErr }, { data: remaining, error: remErr }] = await Promise.all([
      supabase.from('orders').select('tax_rate').eq('id', orderId).maybeSingle(),
      supabase.from('order_items').select('*').eq('order_id', orderId).order('sort_order'),
    ]);
    if (ordReadErr) throw new Error(translateError(ordReadErr.message));
    if (remErr) throw new Error(translateError(remErr.message));

    const taxRate = Number((ordRow as { tax_rate?: number } | null)?.tax_rate ?? 0);
    const remainingItems = ((remaining ?? []) as OrderItem[]).map((r, idx) => ({
      id: r.id,
      product_id: r.product_id,
      description: r.description,
      quantity: Number(r.quantity),
      unit_price: Number(r.unit_price),
      sort_order: idx,
    }));
    const { subtotal, tax_amount, total } = calcTotals(remainingItems, taxRate);

    const { error: updErr } = await supabase
      .from('orders')
      .update({ subtotal, tax_amount, total, updated_at: now })
      .eq('id', orderId);
    if (updErr) throw new Error(translateError(updErr.message));

    broadcastTabSync({ type: 'data-mutated', domains: ['orders'], timestamp: Date.now() });
    await fetchAll();
    return fetchOne(orderId);
  }

  async function markItemsPrinted(itemIds: string[]) {
    if (itemIds.length === 0) return;
    const now = new Date().toISOString();
    const idSet = new Set(itemIds);
    // Optimistically update local state immediately
    const affected: Order[] = [];
    setOrders(prev =>
      prev.map(o => {
        const hasMatch = (o.items ?? []).some(it => idSet.has(it.id));
        if (!hasMatch) return o;
        const nextOrder = {
          ...o,
          items: (o.items ?? []).map(it => (idSet.has(it.id) ? { ...it, printed_at: now } : it)),
        };
        affected.push(nextOrder);
        return nextOrder;
      }),
    );
    if (isAppOnline()) {
      await supabase.from('order_items').update({ printed_at: now }).in('id', itemIds);
      broadcastTabSync({ type: 'data-mutated', domains: ['orders'], timestamp: Date.now() });
      await fetchAll();
    } else {
      const toCache = affected.length > 0
        ? affected
        : (await getCachedOrders<Order>())
            .filter(o => (o.items ?? []).some(it => idSet.has(it.id)))
            .map(o => ({
              ...o,
              items: (o.items ?? []).map(it => (idSet.has(it.id) ? { ...it, printed_at: now } : it)),
            }));
      for (const ord of toCache) {
        await cacheOrderLocally(ord);
      }
      broadcastTabSync({ type: 'data-mutated', domains: ['orders'], timestamp: Date.now() });
    }
  }

  async function remove(id: string) {
    if (!isAppOnline()) {
      throw new Error('La suppression définitive d’une commande nécessite le mode en ligne.');
    }
    await supabase.from('order_items').delete().eq('order_id', id);
    const { error } = await supabase.from('orders').delete().eq('id', id);
    if (error) throw new Error(translateError(error.message));
    await fetchAll();
  }

  async function convertToInvoice(
    orderId: string,
    createInvoice: (input: CreateInvoiceInput) => Promise<{ id: string }>,
  ): Promise<{ id: string } | null> {
    const ord = await fetchOne(orderId);
    if (!ord) return null;
    const invoiceInput: CreateInvoiceInput = {
      customer_id: ord.customer_id, date: ord.date, due_date: null,
      tax_rate: ord.tax_rate, notes: ord.notes,
      items: (ord.items ?? []).map(i => ({
        product_id: i.product_id, description: i.description,
        quantity: i.quantity, unit_price: i.unit_price, unit_cost: 0, discount: 0, sort_order: i.sort_order,
      })),
    };
    const invoice = await createInvoice(invoiceInput);
    await update(orderId, { status: 'convertie' });
    return invoice;
  }

  async function convertToCashReceipt(
    orderId: string,
    createSale: (input: CreateSaleInput) => Promise<PosSale>,
    options: {
      caisse_id: string;
      tenders?: TenderInput[];
      products?: Product[];
      location_id?: string | null;
      notes?: string;
      validateFirst?: boolean;
    },
  ): Promise<PosSale | null> {
    if (!options.caisse_id) {
      throw new Error('Une caisse doit être ouverte avant de valider une commande et de la convertir en reçu de caisse.');
    }
    const ord = await fetchOne(orderId);
    if (!ord) return null;
    if (ord.status !== 'validee' && !(options.validateFirst && ord.status === 'brouillon')) {
      throw new Error('Seule une commande brouillon ou validée peut être convertie en reçu de caisse.');
    }

    const productCostMap = new Map((options.products ?? []).map(p => [p.id, Number(p.purchase_price ?? 0)]));
    const noteParts = [
      `Commande ${ord.order_number}`,
      options.notes?.trim() || ord.notes?.trim() || '',
    ].filter(Boolean);

    const tenders: TenderInput[] =
      options.tenders !== undefined
        ? options.tenders.filter(t => Number(t.amount) > 0)
        : [];

    const saleInput: CreateSaleInput = {
      customer_id: ord.customer_id || null,
      commercial_id: ord.commercial_id || null,
      caisse_id: options.caisse_id,
      location_id: options.location_id ?? ord.location_id ?? locationId ?? null,
      items: (ord.items ?? []).map(i => ({
        product_id: i.product_id,
        description: i.description,
        quantity: i.quantity,
        unit_price: i.unit_price,
        unit_cost: i.product_id ? (productCostMap.get(i.product_id) ?? 0) : 0,
      })),
      tenders,
      discount_pct: 0,
      discount_amount: 0,
      tax_rate: ord.tax_rate,
      notes: noteParts.join(' · '),
    };

    const sale = await createSale(saleInput);
    const receiptNote = [
      ord.notes?.trim() || '',
      `Reçu de caisse : ${sale.sale_number}`,
    ].filter(Boolean).join('\n');
    await update(orderId, { status: 'convertie', notes: receiptNote });
    return {
      ...sale,
      customer: ord.customer ?? sale.customer,
      commercial: ord.commercial ?? sale.commercial,
      commercial_id: sale.commercial_id ?? ord.commercial_id ?? null,
    };
  }

  return {
    orders,
    loading,
    fetchOne,
    create,
    update,
    remove,
    removeItem,
    convertToInvoice,
    convertToCashReceipt,
    markItemsPrinted,
    refetch: fetchAll,
  };
}
