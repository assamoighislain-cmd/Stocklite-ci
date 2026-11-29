import { useState, useCallback, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import type { Commercial } from '../types';
import { translateError } from '../lib/translateError';
import {
  cacheCommerciaux, getCachedCommerciaux, cacheCommercialLocally,
  queueOp, broadcastTabSync, type QueuedOp,
} from '../lib/offlineDb';

export function useCommerciaux(locationId?: string | null, tenantId?: string | null) {
  const [commerciaux, setCommerciaux] = useState<Commercial[]>([]);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = await getCachedCommerciaux<Commercial>();
      const filtered = locationId ? cached.filter(c => !c.location_id || c.location_id === locationId) : cached;
      setCommerciaux(filtered);
      setLoading(false);
      return;
    }

    try {
      let query = supabase.from('commerciaux').select('*').order('name');
      if (locationId) query = query.eq('location_id', locationId);
      const { data, error } = await query;
      if (error) {
        const cached = await getCachedCommerciaux<Commercial>();
        const filtered = locationId ? cached.filter(c => !c.location_id || c.location_id === locationId) : cached;
        setCommerciaux(filtered);
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as Commercial[];
      setCommerciaux(rows);
      await cacheCommerciaux(rows);
    } catch {
      const cached = await getCachedCommerciaux<Commercial>();
      const filtered = locationId ? cached.filter(c => !c.location_id || c.location_id === locationId) : cached;
      setCommerciaux(filtered);
    }
    setLoading(false);
  }, [locationId]);

  useEffect(() => { void fetch(); }, [fetch]);

  async function save(payload: Omit<Commercial, 'id' | 'created_at'> & { id?: string }) {
    const { id, ...fields } = payload;
    const now = new Date().toISOString();
    const recordId = id ?? crypto.randomUUID();
    if (!navigator.onLine) {
      const queued: QueuedOp = {
        localId: recordId,
        op: 'commercial',
        payload: { ...fields, _id: recordId, _isUpdate: !!id },
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
        locationId: locationId ?? null,
      };
      await queueOp(queued);
      const localComm: Commercial = { ...fields, id: recordId, created_at: now };
      await cacheCommercialLocally(localComm);
      setCommerciaux(prev => {
        const exists = prev.some(c => c.id === recordId);
        return exists ? prev.map(c => c.id === recordId ? localComm : c) : [...prev, localComm];
      });
      broadcastTabSync({ type: 'data-mutated', domains: ['commerciaux'], timestamp: Date.now() });
      return;
    }
    if (id) {
      const { error } = await supabase.from('commerciaux').update({ ...fields, updated_at: now }).eq('id', id);
      if (error) throw new Error(translateError(error.message));
    } else {
      const { error } = await supabase.from('commerciaux').insert({ ...fields, id: recordId, created_at: now, updated_at: now });
      if (error) throw new Error(translateError(error.message));
    }
    broadcastTabSync({ type: 'data-mutated', domains: ['commerciaux'], timestamp: Date.now() });
    await fetch();
  }

  async function remove(id: string) {
    const { error } = await supabase.from('commerciaux').delete().eq('id', id);
    if (error) throw new Error(translateError(error.message));
    broadcastTabSync({ type: 'data-mutated', domains: ['commerciaux'], timestamp: Date.now() });
    await fetch();
  }

  return { commerciaux, loading, fetch, save, remove };
}
