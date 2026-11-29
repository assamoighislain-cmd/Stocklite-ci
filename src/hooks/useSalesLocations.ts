import { useState, useEffect, useCallback } from 'react';
import { supabase, ensureValidSession } from '../lib/supabase';
import type { SalesLocation } from '../types';
import { translateError } from '../lib/translateError';
import { cacheLocations, getCachedLocations, queueOp, broadcastTabSync, type QueuedOp } from '../lib/offlineDb';

export function useSalesLocations(tenantId?: string | null) {
  const [locations, setLocations] = useState<SalesLocation[]>([]);
  const [loading, setLoading] = useState(true);

  const fetch = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = await getCachedLocations<SalesLocation>();
      setLocations(cached);
      setLoading(false);
      return;
    }

    try {
      let query = supabase.from('sales_locations').select('*').order('sort_order');
      if (tenantId) query = query.eq('tenant_id', tenantId);
      const { data, error } = await query;
      if (error) {
        const cached = await getCachedLocations<SalesLocation>();
        setLocations(cached);
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as SalesLocation[];
      setLocations(rows);
      await cacheLocations(rows);
    } catch {
      const cached = await getCachedLocations<SalesLocation>();
      setLocations(cached);
    }
    setLoading(false);
  }, [tenantId]);

  useEffect(() => { void fetch(); }, [fetch]);

  async function save(payload: Omit<SalesLocation, 'id' | 'created_at'>, id?: string) {
    const now = new Date().toISOString();
    const recordId = id ?? crypto.randomUUID();
    if (!navigator.onLine) {
      const queued: QueuedOp = {
        localId: recordId,
        op: 'salesLocation',
        payload: { ...payload, _id: recordId, _isUpdate: !!id, ...(tenantId ? { tenant_id: tenantId } : {}) },
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
      };
      await queueOp(queued);
      setLocations(prev => {
        const localLoc: SalesLocation = { ...payload, id: recordId, created_at: now };
        const next = id ? prev.map(l => l.id === id ? localLoc : l) : [...prev, localLoc];
        void cacheLocations(next);
        return next;
      });
      broadcastTabSync({ type: 'data-mutated', domains: ['locations'], timestamp: Date.now() });
      return;
    }
    await ensureValidSession();
    if (id) {
      const { error } = await supabase.from('sales_locations').update({ ...payload, updated_at: now }).eq('id', id);
      if (error) throw new Error(translateError(error.message));
    } else {
      const { error } = await supabase.from('sales_locations').insert({
        ...payload,
        ...(tenantId ? { tenant_id: tenantId } : {}),
        id: recordId,
        created_at: now,
        updated_at: now,
      });
      if (error) throw new Error(translateError(error.message));
    }
    broadcastTabSync({ type: 'data-mutated', domains: ['locations'], timestamp: Date.now() });
    await fetch();
  }

  async function remove(id: string) {
    await ensureValidSession();
    const { error } = await supabase.from('sales_locations').delete().eq('id', id);
    if (error) throw new Error(translateError(error.message));
    broadcastTabSync({ type: 'data-mutated', domains: ['locations'], timestamp: Date.now() });
    await fetch();
  }

  return { locations, loading, refetch: fetch, save, remove };
}
