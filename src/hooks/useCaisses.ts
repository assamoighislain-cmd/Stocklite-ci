import { useState, useCallback, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import type { Caisse, CaisseStatus } from '../types';
import { translateError } from '../lib/translateError';
import {
  cacheCaisses, getCachedCaisses, cacheCaisseLocally,
  setMeta, getMeta, queueOp, broadcastTabSync,
} from '../lib/offlineDb';

export interface CaisseWithUser extends Caisse {
  user?: { full_name: string; email: string } | null;
}

export function useCaisses(locationId?: string | null) {
  const [caisses, setCaisses] = useState<CaisseWithUser[]>([]);
  const [activeCaisse, setActiveCaisse] = useState<Caisse | null>(null);
  const [loading, setLoading] = useState(false);

  const fetchCaisses = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = await getCachedCaisses<CaisseWithUser>();
      const filtered = locationId ? cached.filter(c => !c.location_id || c.location_id === locationId) : cached;
      setCaisses(filtered);
      return;
    }

    try {
      let query = supabase.from('caisses').select('*').order('opened_at', { ascending: false });
      if (locationId) query = query.eq('location_id', locationId);
      const { data: rows, error } = await query;
      if (error) {
        const cached = await getCachedCaisses<CaisseWithUser>();
        const filtered = locationId ? cached.filter(c => !c.location_id || c.location_id === locationId) : cached;
        setCaisses(filtered);
        return;
      }
      const caisseRows = (rows ?? []) as Caisse[];

      const userIds = [...new Set(caisseRows.map(c => c.user_id).filter(Boolean) as string[])];
      const userMap = new Map<string, { full_name: string; email: string }>();
      if (userIds.length) {
        const { data: profiles } = await supabase.from('user_profiles').select('id, full_name, email').in('id', userIds);
        for (const p of (profiles ?? []) as { id: string; full_name: string; email: string }[]) {
          userMap.set(p.id, { full_name: p.full_name, email: p.email });
        }
      }

      const enriched = caisseRows.map(c => ({
        ...c,
        user: c.user_id ? userMap.get(c.user_id) ?? null : null,
      }));
      setCaisses(enriched);
      await cacheCaisses(enriched);
    } catch {
      const cached = await getCachedCaisses<CaisseWithUser>();
      const filtered = locationId ? cached.filter(c => !c.location_id || c.location_id === locationId) : cached;
      setCaisses(filtered);
    }
  }, [locationId]);

  const fetchActive = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cachedActive = await getMeta<Caisse | null>('active_caisse');
      setActiveCaisse(cachedActive ?? null);
      return;
    }

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setActiveCaisse(null);
        return;
      }
      const { data, error } = await supabase
        .from('caisses')
        .select('*')
        .eq('user_id', user.id)
        .eq('status', 'ouverte')
        .order('opened_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) {
        const cachedActive = await getMeta<Caisse | null>('active_caisse');
        setActiveCaisse(cachedActive ?? null);
        return;
      }
      const active = data ? (data as Caisse) : null;
      setActiveCaisse(active);
      await setMeta('active_caisse', active);
    } catch {
      const cachedActive = await getMeta<Caisse | null>('active_caisse');
      setActiveCaisse(cachedActive ?? null);
    }
  }, []);

  const refetch = useCallback(async () => {
    await Promise.all([fetchCaisses(), fetchActive()]);
  }, [fetchCaisses, fetchActive]);

  useEffect(() => { void refetch(); }, [refetch]);

  const openCaisse = useCallback(async (input: {
    opening_amount?: number;
    notes?: string;
    location_id?: string | null;
  }): Promise<Caisse> => {
    setLoading(true);
    try {
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const resolvedLocationId = input.location_id !== undefined ? input.location_id : (locationId ?? null);

      if (!navigator.onLine) {
        let userId: string | null = null;
        try {
          const { data: { user } } = await supabase.auth.getUser();
          userId = user?.id ?? null;
        } catch { /* ignore */ }
        await queueOp({
          localId: id,
          op: 'caisse',
          createdAt: now,
          status: 'pending',
          locationId: resolvedLocationId,
          payload: {
            opening_amount: input.opening_amount ?? 0,
            notes: input.notes ?? '',
            opened_at: now,
            _id: id,
            _isClose: false,
            _user_id: userId,
            _location_id: resolvedLocationId,
          },
        });
        const localCaisse = {
          id,
          user_id: userId,
          ...(resolvedLocationId ? { location_id: resolvedLocationId } : {}),
          status: 'ouverte' as const,
          opened_at: now,
          opening_amount: input.opening_amount ?? 0,
          notes: input.notes ?? '',
          created_at: now,
          updated_at: now,
          closed_at: null,
          closing_amount: null,
        } as unknown as Caisse;
        setActiveCaisse(localCaisse);
        setCaisses(prev => [localCaisse, ...prev]);
        await cacheCaisseLocally(localCaisse);
        await setMeta('active_caisse', localCaisse);
        broadcastTabSync({ type: 'data-mutated', domains: ['caisses'], timestamp: Date.now() });
        return localCaisse;
      }

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Session expirée — reconnectez-vous.');
      const payload = {
        id, user_id: user.id,
        ...(resolvedLocationId ? { location_id: resolvedLocationId } : {}),
        status: 'ouverte' as const, opened_at: now,
        opening_amount: input.opening_amount ?? 0, notes: input.notes ?? '',
        created_at: now, updated_at: now,
      };
      const { error } = await supabase.from('caisses').insert(payload);
      if (error) throw new Error(translateError(error.message));
      broadcastTabSync({ type: 'data-mutated', domains: ['caisses'], timestamp: Date.now() });
      await refetch();
      return { ...payload, closed_at: null, closing_amount: null } as Caisse;
    } finally { setLoading(false); }
  }, [locationId, refetch]);

  const closeCaisse = useCallback(async (id: string, input: {
    closing_amount?: number;
    notes?: string;
  }): Promise<void> => {
    setLoading(true);
    try {
      const now = new Date().toISOString();
      const patch = {
        status: 'cloturee' as CaisseStatus, closed_at: now,
        closing_amount: input.closing_amount ?? null, notes: input.notes ?? '',
        updated_at: now,
      };

      if (!navigator.onLine) {
        await queueOp({
          localId: `${id}_close`,
          op: 'caisse',
          createdAt: now,
          status: 'pending',
          locationId: locationId ?? null,
          payload: { ...patch, _id: id, _isClose: true, _user_id: null, _location_id: locationId ?? null },
        });
        setCaisses(prev => prev.map(c => c.id === id ? { ...c, ...patch } : c));
        if (activeCaisse?.id === id) {
          setActiveCaisse(null);
          await setMeta('active_caisse', null);
        }
        broadcastTabSync({ type: 'data-mutated', domains: ['caisses'], timestamp: Date.now() });
        return;
      }

      const { error } = await supabase.from('caisses').update(patch).eq('id', id);
      if (error) throw new Error(translateError(error.message));
      broadcastTabSync({ type: 'data-mutated', domains: ['caisses'], timestamp: Date.now() });
      await refetch();
    } finally { setLoading(false); }
  }, [locationId, activeCaisse, refetch]);

  const deleteCaisse = useCallback(async (id: string): Promise<void> => {
    if (!navigator.onLine) throw new Error('Suppression impossible hors ligne.');
    await supabase.from('pos_sales').update({ caisse_id: null }).eq('caisse_id', id);
    await supabase.from('caisse_closings').update({ caisse_id: null }).eq('caisse_id', id);
    await supabase.from('accounting_entries').update({ caisse_id: null }).eq('caisse_id', id);
    const { error } = await supabase.from('caisses').delete().eq('id', id);
    if (error) throw new Error(translateError(error.message));
    broadcastTabSync({ type: 'data-mutated', domains: ['caisses'], timestamp: Date.now() });
    await refetch();
  }, [refetch]);

  return { caisses, activeCaisse, loading, refetch, openCaisse, closeCaisse, deleteCaisse };
}
