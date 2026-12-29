import { useState, useCallback, useEffect, useRef } from 'react';
import { supabase, ensureValidSession } from '../lib/supabase';
import type { PriceType, ProductPriceType } from '../types';
import { translateError } from '../lib/translateError';
import { cachePriceTypes, getCachedPriceTypes, queueOp, broadcastTabSync, type QueuedOp } from '../lib/offlineDb';
import {
  enrichPriceTypeWithLocation,
  setLocalPriceTypeLocation,
  removeLocalPriceTypeLocation,
  isMissingPriceTypeLocationColumnError,
} from '../lib/priceTypeLocations';

function isRemovedMiniMaxi(name?: string | null): boolean {
  const n = (name ?? '').trim().toLowerCase();
  return n === 'prix mini' || n === 'prix maxi';
}

export function usePriceTypes(tenantId?: string | null) {
  const [priceTypes, setPriceTypes] = useState<PriceType[]>([]);
  const [loading, setLoading] = useState(false);
  const hasLoadedRef = useRef(false);

  const fetch = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = await getCachedPriceTypes<PriceType>();
      setPriceTypes(cached.filter(pt => !isRemovedMiniMaxi(pt.name)).map(enrichPriceTypeWithLocation));
      hasLoadedRef.current = true;
      setLoading(false);
      return;
    }

    if (!hasLoadedRef.current) setLoading(true);
    try {
      let query = supabase.from('price_types').select('*').order('sort_order');
      if (tenantId) query = query.eq('tenant_id', tenantId);
      const { data, error } = await query;
      if (error) {
        const cached = await getCachedPriceTypes<PriceType>();
        setPriceTypes(cached.filter(pt => !isRemovedMiniMaxi(pt.name)).map(enrichPriceTypeWithLocation));
        hasLoadedRef.current = true;
        setLoading(false);
        return;
      }

      const rawList = (data ?? []) as PriceType[];
      const obsolete = rawList.filter(pt => isRemovedMiniMaxi(pt.name));
      const cleanList = rawList
        .filter(pt => !isRemovedMiniMaxi(pt.name))
        .map(enrichPriceTypeWithLocation);

      setPriceTypes(cleanList);
      await cachePriceTypes(cleanList);

      // Clean up auto-seeded "Prix mini" and "Prix maxi" from database if present
      if (obsolete.length > 0 && navigator.onLine) {
        try {
          await ensureValidSession();
          const ids = obsolete.map(pt => pt.id);
          await supabase.from('location_product_price_types').delete().in('price_type_id', ids);
          await supabase.from('product_price_types').delete().in('price_type_id', ids);
          await supabase.from('price_types').delete().in('id', ids);
          broadcastTabSync({ type: 'data-mutated', domains: ['priceTypes', 'products'], timestamp: Date.now() });
        } catch {
          // ignore cleanup permission errors; filtered out in UI
        }
      }
    } catch {
      const cached = await getCachedPriceTypes<PriceType>();
      setPriceTypes(cached.filter(pt => !isRemovedMiniMaxi(pt.name)).map(enrichPriceTypeWithLocation));
    }
    hasLoadedRef.current = true;
    setLoading(false);
  }, [tenantId]);

  useEffect(() => { void fetch(); }, [fetch]);

  async function resolveTenantForProduct(productId: string): Promise<string | null> {
    if (tenantId) return tenantId;
    const { data } = await supabase
      .from('products')
      .select('tenant_id')
      .eq('id', productId)
      .maybeSingle();
    return ((data as { tenant_id?: string | null } | null)?.tenant_id) ?? null;
  }

  async function save(payload: Omit<PriceType, 'id' | 'created_at'> & { id?: string }) {
    const { id, location_id, ...restFields } = payload;
    const normalizedLocationId = location_id || null;
    const fieldsWithLoc = { ...restFields, location_id: normalizedLocationId };
    const now = new Date().toISOString();
    const recordId = id ?? crypto.randomUUID();
    const tenantField = tenantId ? { tenant_id: tenantId } : {};

    setLocalPriceTypeLocation(recordId, normalizedLocationId);

    if (!navigator.onLine) {
      const queued: QueuedOp = {
        localId: recordId,
        op: 'priceType',
        payload: { ...fieldsWithLoc, _id: recordId, _isUpdate: !!id },
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
      };
      await queueOp(queued);
      setPriceTypes(prev => {
        const next = id
          ? prev.map(pt => pt.id === id ? { ...pt, ...fieldsWithLoc } : pt)
          : [...prev, { ...fieldsWithLoc, id: recordId, created_at: now }];
        void cachePriceTypes(next);
        return next;
      });
      broadcastTabSync({ type: 'data-mutated', domains: ['priceTypes', 'products'], timestamp: Date.now() });
      return;
    }

    await ensureValidSession();
    if (id) {
      let { data: updatedRows, error } = await supabase
        .from('price_types')
        .update({ ...fieldsWithLoc, ...tenantField, updated_at: now })
        .eq('id', id)
        .select('id');
      if (error && isMissingPriceTypeLocationColumnError(error.message)) {
        const retry = await supabase
          .from('price_types')
          .update({ ...restFields, ...tenantField, updated_at: now })
          .eq('id', id)
          .select('id');
        updatedRows = retry.data;
        error = retry.error;
      }
      if (error) throw new Error(translateError(error.message));
      if (!updatedRows || updatedRows.length === 0) {
        const { data: exists } = await supabase.from('price_types').select('id').eq('id', id).maybeSingle();
        if (exists) {
          throw new Error('Modification refusée : permissions insuffisantes pour modifier ce type de prix.');
        }
      }
    } else {
      let { error } = await supabase.from('price_types').insert({
        ...fieldsWithLoc,
        ...tenantField,
        id: recordId,
        created_at: now,
        updated_at: now,
      });
      if (error && isMissingPriceTypeLocationColumnError(error.message)) {
        const retry = await supabase.from('price_types').insert({
          ...restFields,
          ...tenantField,
          id: recordId,
          created_at: now,
          updated_at: now,
        });
        error = retry.error;
      }
      if (error) throw new Error(translateError(error.message));
    }
    broadcastTabSync({ type: 'data-mutated', domains: ['priceTypes', 'products'], timestamp: Date.now() });
    await fetch();
  }

  async function remove(id: string) {
    removeLocalPriceTypeLocation(id);

    if (!navigator.onLine) {
      const now = new Date().toISOString();
      const queued: QueuedOp = {
        localId: id,
        op: 'priceType',
        payload: { _id: id, _isUpdate: false, _isDelete: true },
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
      };
      await queueOp(queued);
      setPriceTypes(prev => {
        const next = prev.filter(pt => pt.id !== id);
        void cachePriceTypes(next);
        return next;
      });
      broadcastTabSync({ type: 'data-mutated', domains: ['priceTypes', 'products'], timestamp: Date.now() });
      return;
    }

    // Clean dependent article prices first before deleting the price type itself
    const { error: locErr } = await supabase
      .from('location_product_price_types')
      .delete()
      .eq('price_type_id', id);
    if (locErr) throw new Error(translateError(locErr.message));

    const { error: prodErr } = await supabase
      .from('product_price_types')
      .delete()
      .eq('price_type_id', id);
    if (prodErr) throw new Error(translateError(prodErr.message));

    const { data: deleted, error } = await supabase
      .from('price_types')
      .delete()
      .eq('id', id)
      .select('id');
    if (error) throw new Error(translateError(error.message));

    if (!deleted || deleted.length === 0) {
      const { data: stillExists } = await supabase
        .from('price_types')
        .select('id')
        .eq('id', id)
        .maybeSingle();
      if (stillExists) {
        throw new Error('Suppression refusée : vous ne disposez pas des permissions nécessaires pour supprimer ce type de prix.');
      }
    }

    setPriceTypes(prev => {
      const next = prev.filter(pt => pt.id !== id);
      void cachePriceTypes(next);
      return next;
    });
    broadcastTabSync({ type: 'data-mutated', domains: ['priceTypes', 'products'], timestamp: Date.now() });
    await fetch();
  }

  async function fetchProductPrices(productId: string): Promise<ProductPriceType[]> {
    const { data } = await supabase.from('product_price_types').select('*, price_type:price_types(*)').eq('product_id', productId);
    return (data ?? []) as ProductPriceType[];
  }

  async function saveProductPrices(productId: string, prices: { price_type_id: string; price: number }[], removedTypeIds?: string[]) {
    if (!navigator.onLine) return;
    await ensureValidSession();
    const resolvedTid = await resolveTenantForProduct(productId);
    const tenantField = resolvedTid ? { tenant_id: resolvedTid } : {};
    const now = new Date().toISOString();
    const upsertRows = prices
      .filter(p => p.price >= 0)
      .map(p => ({
        product_id: productId,
        price_type_id: p.price_type_id,
        price: p.price,
        updated_at: now,
        ...tenantField,
      }));
    if (upsertRows.length > 0) {
      const { error } = await supabase
        .from('product_price_types')
        .upsert(upsertRows, { onConflict: 'product_id,price_type_id' });
      if (error) throw new Error(translateError(error.message));
    }
    if (removedTypeIds && removedTypeIds.length > 0) {
      const { error } = await supabase
        .from('product_price_types')
        .delete()
        .eq('product_id', productId)
        .in('price_type_id', removedTypeIds);
      if (error) throw new Error(translateError(error.message));
    }
    broadcastTabSync({ type: 'data-mutated', domains: ['products'], timestamp: Date.now() });
  }

  async function deleteProductPrice(productId: string, priceTypeId: string) {
    await ensureValidSession();
    const { error } = await supabase.from('product_price_types')
      .delete()
      .eq('product_id', productId)
      .eq('price_type_id', priceTypeId);
    if (error) throw new Error(translateError(error.message));
    broadcastTabSync({ type: 'data-mutated', domains: ['products'], timestamp: Date.now() });
  }

  async function fetchLocationProductPrices(productId: string): Promise<{
    location_id: string; price_type_id: string; price: number;
  }[]> {
    const { data } = await supabase.from('location_product_price_types').select('location_id, price_type_id, price').eq('product_id', productId);
    return (data ?? []) as { location_id: string; price_type_id: string; price: number }[];
  }

  async function saveLocationProductPrices(
    productId: string,
    entries: { location_id: string; price_type_id: string; price: number }[],
    removedIds: string[],
    cleanupGlobal?: boolean,
  ): Promise<void> {
    if (!navigator.onLine) return;
    await ensureValidSession();
    const resolvedTid = await resolveTenantForProduct(productId);
    const tenantField = resolvedTid ? { tenant_id: resolvedTid } : {};
    const now = new Date().toISOString();

    if (entries.length > 0) {
      const { data: existingRows } = await supabase
        .from('location_product_price_types')
        .select('id, location_id, price_type_id')
        .eq('product_id', productId);
      const existingIdByKey = new Map<string, string>();
      for (const row of (existingRows ?? []) as { id: string; location_id: string; price_type_id: string }[]) {
        existingIdByKey.set(`${row.location_id}_${row.price_type_id}`, row.id);
      }

      const upsertRows = entries
        .filter(e => e.price >= 0)
        .map(e => ({
          id: existingIdByKey.get(`${e.location_id}_${e.price_type_id}`) ?? `${productId}_${e.location_id}_${e.price_type_id}`,
          product_id: productId,
          location_id: e.location_id,
          price_type_id: e.price_type_id,
          price: e.price,
          updated_at: now,
          ...tenantField,
        }));
      if (upsertRows.length > 0) {
        const { error } = await supabase
          .from('location_product_price_types')
          .upsert(upsertRows, { onConflict: 'product_id,location_id,price_type_id' });
        if (error) throw new Error(translateError(error.message));
      }
    }

    for (const rawKey of removedIds) {
      // rawKey format: `${productId}_${locationId}_${priceTypeId}`
      const prefix = `${productId}_`;
      if (rawKey.startsWith(prefix)) {
        const rest = rawKey.slice(prefix.length);
        const sepIdx = rest.indexOf('_');
        if (sepIdx > 0) {
          const locId = rest.slice(0, sepIdx);
          const ptId = rest.slice(sepIdx + 1);
          const { error } = await supabase
            .from('location_product_price_types')
            .delete()
            .eq('product_id', productId)
            .eq('location_id', locId)
            .eq('price_type_id', ptId);
          if (error) throw new Error(translateError(error.message));
          continue;
        }
      }
      const { error } = await supabase.from('location_product_price_types').delete().eq('id', rawKey);
      if (error) throw new Error(translateError(error.message));
    }

    if (cleanupGlobal) {
      const { error: cleanErr } = await supabase
        .from('product_price_types')
        .delete()
        .eq('product_id', productId);
      if (cleanErr) throw new Error(translateError(cleanErr.message));
    }

    broadcastTabSync({ type: 'data-mutated', domains: ['products'], timestamp: Date.now() });
  }

  return { priceTypes, loading, fetch, save, remove, fetchProductPrices, saveProductPrices, deleteProductPrice, fetchLocationProductPrices, saveLocationProductPrices };
}
