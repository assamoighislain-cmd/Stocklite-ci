import { useState, useCallback, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import type { StockTransfer, StockTransferItem, Product, SalesLocation } from '../types';
import {
  cacheStockTransfers, getCachedStockTransfers,
  queueOp, broadcastTabSync, type QueuedOp,
} from '../lib/offlineDb';

export interface TransferItemInput {
  product_id: string;
  quantity: number;
}

export interface CreateTransferInput {
  items: TransferItemInput[];
  from_location_id: string;
  to_location_id: string;
  notes: string;
}

export function useStockTransfers(locationId?: string | null, tenantId?: string | null) {
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = await getCachedStockTransfers<StockTransfer>();
      setTransfers(cached);
      setLoading(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('stock_transfers')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      const rows = (data ?? []) as StockTransfer[];

      const locationIds = [...new Set([
        ...rows.map(t => t.from_location_id).filter(Boolean) as string[],
        ...rows.map(t => t.to_location_id).filter(Boolean) as string[],
      ])];

      const [locsRes, itemsRes] = await Promise.all([
        locationIds.length
          ? supabase.from('sales_locations').select('id, name').in('id', locationIds)
          : Promise.resolve({ data: [] as SalesLocation[] | null }),
        rows.length
          ? supabase.from('stock_transfer_items').select('*').in('transfer_id', rows.map(r => r.id))
          : Promise.resolve({ data: [] as StockTransferItem[] | null }),
      ]);

      const rawItems = (itemsRes.data ?? []) as StockTransferItem[];
      const productIds = [...new Set([
        ...rows.map(t => t.product_id).filter((id): id is string => !!id),
        ...rawItems.map(i => i.product_id).filter((id): id is string => !!id),
      ])];

      const prodsRes = productIds.length
        ? await supabase.from('products').select('id, name, reference, unit').in('id', productIds)
        : { data: [] as Partial<Product>[] | null };

      const prodMap = new Map((prodsRes.data ?? []).map(p => [p.id as string, p as Product]));
      const locMap = new Map((locsRes.data ?? []).map(l => [l.id, l] as [string, SalesLocation]));

      const buildProductInfo = (productId: string) => {
        const base = prodMap.get(productId);
        if (!base) return undefined;
        return {
          id: base.id,
          name: base.name,
          reference: base.reference ?? null,
          unit: base.unit,
        };
      };

      const itemsByTransfer = new Map<string, StockTransferItem[]>();
      for (const it of rawItems) {
        const arr = itemsByTransfer.get(it.transfer_id) ?? [];
        arr.push({
          ...it,
          product: buildProductInfo(it.product_id),
        });
        itemsByTransfer.set(it.transfer_id, arr);
      }

      const enriched = rows.map(t => ({
        ...t,
        product: t.product_id ? buildProductInfo(t.product_id) ?? null : null,
        from_location: locMap.get(t.from_location_id)
          ? { id: t.from_location_id, name: locMap.get(t.from_location_id)!.name }
          : undefined,
        to_location: locMap.get(t.to_location_id)
          ? { id: t.to_location_id, name: locMap.get(t.to_location_id)!.name }
          : undefined,
        items: itemsByTransfer.get(t.id) ?? [],
      }));
      setTransfers(enriched);
      await cacheStockTransfers(enriched);
    } catch {
      const cached = await getCachedStockTransfers<StockTransfer>();
      setTransfers(cached);
    }
    setLoading(false);
  }, []);

  useEffect(() => { void fetch(); }, [fetch]);

  async function create(input: CreateTransferInput): Promise<void> {
    const { items, from_location_id, to_location_id, notes } = input;
    const now = new Date().toISOString();
    const transferId = crypto.randomUUID();

    if (!navigator.onLine) {
      let userId: string | null = null;
      try {
        const { data: { user } } = await supabase.auth.getUser();
        userId = user?.id ?? null;
      } catch { /* ignore */ }
      const queued: QueuedOp = {
        localId: transferId,
        op: 'stockTransfer',
        payload: { ...input, _id: transferId, _user_id: userId },
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
        locationId: locationId ?? null,
      };
      await queueOp(queued);
      const localTransfer: StockTransfer = {
        id: transferId,
        product_id: null,
        quantity: null,
        from_location_id,
        to_location_id,
        notes,
        status: 'en_attente',
        created_by: userId,
        validated_by: null,
        validated_at: null,
        created_at: now,
        items: items.map(it => ({
          id: crypto.randomUUID(),
          transfer_id: transferId,
          product_id: it.product_id,
          quantity: it.quantity,
          created_at: now,
        })),
      };
      setTransfers(prev => [localTransfer, ...prev]);
      broadcastTabSync({ type: 'data-mutated', domains: ['transfers'], timestamp: Date.now() });
      return;
    }

    const { data: { user } } = await supabase.auth.getUser();
    const tenantField = tenantId ? { tenant_id: tenantId } : {};

    const { error: transferErr } = await supabase.from('stock_transfers').insert({
      id: transferId,
      product_id: null,
      quantity: null,
      from_location_id,
      to_location_id,
      notes,
      status: 'en_attente',
      created_by: user?.id ?? null,
      created_at: now,
      updated_at: now,
      ...tenantField,
    });
    if (transferErr) throw transferErr;

    if (items.length > 0) {
      const itemRows = items.map(it => ({
        id: crypto.randomUUID(),
        transfer_id: transferId,
        product_id: it.product_id,
        quantity: it.quantity,
        created_at: now,
      }));
      const { error: itemsErr } = await supabase.from('stock_transfer_items').insert(itemRows);
      if (itemsErr) throw itemsErr;
    }

    broadcastTabSync({ type: 'data-mutated', domains: ['transfers'], timestamp: Date.now() });
    await fetch();
  }

  async function validate(transferId: string): Promise<void> {
    const now = new Date().toISOString();
    const { data: { user } } = await supabase.auth.getUser();

    // Fetch transfer + items
    const { data: transfer } = await supabase
      .from('stock_transfers')
      .select('*')
      .eq('id', transferId)
      .maybeSingle();
    if (!transfer) throw new Error('Transfert introuvable');
    if (transfer.status !== 'en_attente') throw new Error('Ce transfert a déjà été traité');

    const { data: items } = await supabase
      .from('stock_transfer_items')
      .select('*')
      .eq('transfer_id', transferId);
    if (!items || items.length === 0) throw new Error('Aucun article dans ce transfert');

    const fromLoc = transfer.from_location_id;
    const toLoc = transfer.to_location_id;
    const effectiveTenantId = (transfer as { tenant_id?: string | null }).tenant_id ?? tenantId ?? null;
    const tenantField = effectiveTenantId ? { tenant_id: effectiveTenantId } : {};

    for (const item of items) {
      const productId = item.product_id;
      const quantity = Number(item.quantity);

      const { data: prod } = await supabase.from('products').select('track_stock').eq('id', productId).maybeSingle();

      // Update source location quantity ONLY (preserve source price)
      const { data: src } = await supabase
        .from('location_stock')
        .select('*')
        .eq('product_id', productId)
        .eq('location_id', fromLoc)
        .maybeSingle();
      const srcId = (src?.id as string | undefined) ?? `${productId}_${fromLoc}`;
      const srcQty = Number(src?.stock_quantity ?? 0);
      const newSrcQty = Math.max(0, srcQty - quantity);
      const { error: srcErr } = await supabase.from('location_stock').upsert({
        id: srcId,
        product_id: productId,
        location_id: fromLoc,
        stock_quantity: newSrcQty,
        stock_min: src?.stock_min ?? 0,
        price: src?.price ?? null,
        updated_at: now,
        ...tenantField,
      }, { onConflict: 'product_id,location_id' });
      if (srcErr) throw srcErr;

      // Update destination location quantity ONLY (never copy source prices)
      const { data: dst } = await supabase
        .from('location_stock')
        .select('*')
        .eq('product_id', productId)
        .eq('location_id', toLoc)
        .maybeSingle();
      const dstId = (dst?.id as string | undefined) ?? `${productId}_${toLoc}`;
      const dstQty = Number(dst?.stock_quantity ?? 0);
      const { error: dstErr } = await supabase.from('location_stock').upsert({
        id: dstId,
        product_id: productId,
        location_id: toLoc,
        stock_quantity: dstQty + quantity,
        stock_min: dst?.stock_min ?? 0,
        price: dst?.price ?? null,
        updated_at: now,
        ...tenantField,
      }, { onConflict: 'product_id,location_id' });
      if (dstErr) throw dstErr;

      if (prod?.track_stock) {
        await supabase.from('stock_movements').insert({
          id: crypto.randomUUID(), product_id: productId, type: 'sortie', quantity, unit_cost: 0,
          reference: `Transfert → ${toLoc}`, notes: transfer.notes || 'Transfert inter-boutiques',
          location_id: fromLoc, created_at: now, updated_at: now, ...tenantField,
        });
        await supabase.from('stock_movements').insert({
          id: crypto.randomUUID(), product_id: productId, type: 'entree', quantity, unit_cost: 0,
          reference: `Transfert ← ${fromLoc}`, notes: transfer.notes || 'Transfert inter-boutiques',
          location_id: toLoc, created_at: now, updated_at: now, ...tenantField,
        });
      }
    }

    await supabase.from('stock_transfers').update({
      status: 'valide',
      validated_by: user?.id ?? null,
      validated_at: now,
      updated_at: now,
    }).eq('id', transferId);

    broadcastTabSync({ type: 'data-mutated', domains: ['transfers', 'products', 'stock'], timestamp: Date.now() });
    await fetch();
  }

  async function cancel(transferId: string): Promise<void> {
    const now = new Date().toISOString();
    const { error } = await supabase.from('stock_transfers').update({
      status: 'annule',
      updated_at: now,
    }).eq('id', transferId).eq('status', 'en_attente');
    if (error) throw error;
    await fetch();
  }

  return { transfers, loading, fetch, create, validate, cancel };
}
