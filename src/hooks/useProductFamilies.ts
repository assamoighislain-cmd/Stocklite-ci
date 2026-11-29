import { useState, useEffect, useCallback } from 'react';
import { supabase, ensureValidSession } from '../lib/supabase';
import type { ProductFamily } from '../types';
import { translateError } from '../lib/translateError';
import { cacheFamilies, getCachedFamilies, cacheFamilyLocally, queueOp, broadcastTabSync, type QueuedOp } from '../lib/offlineDb';

export function useProductFamilies(tenantId?: string | null) {
  const [families, setFamilies] = useState<ProductFamily[]>([]);
  const [loading, setLoading] = useState(true);

  const fetch = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = await getCachedFamilies<ProductFamily>();
      setFamilies(cached);
      setLoading(false);
      return;
    }

    try {
      let query = supabase.from('product_families').select('*').order('sort_order');
      if (tenantId) query = query.eq('tenant_id', tenantId);
      const { data, error } = await query;
      if (error) {
        const cached = await getCachedFamilies<ProductFamily>();
        setFamilies(cached);
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as ProductFamily[];
      setFamilies(rows);
      await cacheFamilies(rows);
    } catch {
      const cached = await getCachedFamilies<ProductFamily>();
      setFamilies(cached);
    }
    setLoading(false);
  }, [tenantId]);

  useEffect(() => { void fetch(); }, [fetch]);

  async function saveFamily(payload: { name: string; color: string; sort_order: number; printer_name: string | null }, id?: string) {
    const now = new Date().toISOString();
    const recordId = id ?? crypto.randomUUID();
    if (!navigator.onLine) {
      const queued: QueuedOp = {
        localId: recordId,
        op: 'productFamily',
        payload: { ...payload, _id: recordId, _isUpdate: !!id, ...(tenantId ? { tenant_id: tenantId } : {}) },
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
      };
      await queueOp(queued);
      const localFam: ProductFamily = {
        ...payload,
        id: recordId,
        created_at: now,
      };
      await cacheFamilyLocally(localFam);
      setFamilies(prev => {
        const exists = prev.some(f => f.id === recordId);
        return exists ? prev.map(f => f.id === recordId ? localFam : f) : [...prev, localFam];
      });
      broadcastTabSync({ type: 'data-mutated', domains: ['families', 'products'], timestamp: Date.now() });
      return;
    }
    await ensureValidSession();
    if (id) {
      const { error } = await supabase.from('product_families').update({ ...payload, updated_at: now }).eq('id', id);
      if (error) throw new Error(translateError(error.message));
    } else {
      const { error } = await supabase.from('product_families').insert({
        ...payload,
        ...(tenantId ? { tenant_id: tenantId } : {}),
        id: recordId,
        created_at: now,
        updated_at: now,
      });
      if (error) throw new Error(translateError(error.message));
    }
    broadcastTabSync({ type: 'data-mutated', domains: ['families', 'products'], timestamp: Date.now() });
    await fetch();
  }

  async function removeFamily(id: string) {
    await ensureValidSession();
    const { error } = await supabase.from('product_families').delete().eq('id', id);
    if (error) throw new Error(translateError(error.message));
    broadcastTabSync({ type: 'data-mutated', domains: ['families', 'products'], timestamp: Date.now() });
    await fetch();
  }

  return { families, loading, refetch: fetch, saveFamily, removeFamily };
}
