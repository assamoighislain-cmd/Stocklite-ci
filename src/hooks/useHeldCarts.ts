import { useState, useCallback, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { isAppOnline } from '../lib/offlineMode';
import type { HeldCart, HeldCartItem, Commercial, Customer } from '../types';
import { translateError } from '../lib/translateError';
import {
  cacheHeldCarts, getCachedHeldCarts, cacheHeldCartLocally, removeCachedHeldCart,
  queueOp, broadcastTabSync,
} from '../lib/offlineDb';

export interface SaveHeldCartInput {
  label: string;
  commercial_id: string | null;
  customer_id: string | null;
  items: HeldCartItem[];
  discount_pct: number;
  discount_amount?: number;
  tax_rate: number;
  notes: string;
  location_id: string | null;
}

export function useHeldCarts(locationId?: string | null) {
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    if (!isAppOnline()) {
      const cached = await getCachedHeldCarts<HeldCart>();
      const filtered = locationId ? cached.filter(c => !c.location_id || c.location_id === locationId) : cached;
      setHeldCarts(filtered);
      setLoading(false);
      return;
    }

    try {
      let query = supabase.from('held_carts').select('*').order('created_at', { ascending: false });
      if (locationId) query = query.eq('location_id', locationId);
      const { data, error } = await query;
      if (error) {
        const cached = await getCachedHeldCarts<HeldCart>();
        const filtered = locationId ? cached.filter(c => !c.location_id || c.location_id === locationId) : cached;
        setHeldCarts(filtered);
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as HeldCart[];

      const commercialIds = [...new Set(rows.map(c => c.commercial_id).filter(Boolean) as string[])];
      const customerIds = [...new Set(rows.map(c => c.customer_id).filter(Boolean) as string[])];
      const comMap = new Map<string, Commercial>();
      const custMap = new Map<string, Pick<Customer, 'id' | 'name'>>();
      if (commercialIds.length) {
        const { data: coms } = await supabase.from('commerciaux').select('*').in('id', commercialIds);
        for (const c of (coms ?? []) as Commercial[]) comMap.set(c.id, c);
      }
      if (customerIds.length) {
        const { data: custs } = await supabase.from('customers').select('id, name').in('id', customerIds);
        for (const c of (custs ?? []) as Pick<Customer, 'id' | 'name'>[]) custMap.set(c.id, c);
      }

      const enriched = rows.map(c => ({
        ...c,
        commercial: c.commercial_id ? comMap.get(c.commercial_id) : undefined,
        customer: c.customer_id && custMap.get(c.customer_id)
          ? { id: custMap.get(c.customer_id)!.id, name: custMap.get(c.customer_id)!.name }
          : undefined,
      }));
      setHeldCarts(enriched);
      await cacheHeldCarts(enriched);
    } catch {
      const cached = await getCachedHeldCarts<HeldCart>();
      const filtered = locationId ? cached.filter(c => !c.location_id || c.location_id === locationId) : cached;
      setHeldCarts(filtered);
    }
    setLoading(false);
  }, [locationId]);

  useEffect(() => { void fetch(); }, [fetch]);

  async function save(input: SaveHeldCartInput): Promise<HeldCart> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    if (!isAppOnline()) {
      await queueOp({ localId: id, op: 'heldCart', createdAt: now, status: 'pending', locationId: input.location_id, payload: { ...input, _id: id, _user_id: null } });
      const localCart = { id, ...input, created_by: null, created_at: now, updated_at: now } as HeldCart;
      setHeldCarts(prev => [localCart, ...prev]);
      await cacheHeldCartLocally(localCart);
      broadcastTabSync({ type: 'data-mutated', domains: ['heldCarts'], timestamp: Date.now() });
      return localCart;
    }

    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from('held_carts').insert({
      id, label: input.label, commercial_id: input.commercial_id,
      customer_id: input.customer_id, items: input.items,
      discount_pct: input.discount_pct, discount_amount: input.discount_amount ?? 0, tax_rate: input.tax_rate,
      notes: input.notes, location_id: input.location_id,
      created_by: user?.id ?? null, created_at: now, updated_at: now,
    });
    if (error) throw new Error(translateError(error.message));
    broadcastTabSync({ type: 'data-mutated', domains: ['heldCarts'], timestamp: Date.now() });
    await fetch();
    return { id, ...input, created_by: user?.id ?? null, created_at: now, updated_at: now } as HeldCart;
  }

  async function remove(id: string) {
    if (!isAppOnline()) {
      setHeldCarts(prev => prev.filter(c => c.id !== id));
      await removeCachedHeldCart(id);
      return;
    }
    const { error } = await supabase.from('held_carts').delete().eq('id', id);
    if (error) throw new Error(translateError(error.message));
    await removeCachedHeldCart(id).catch(() => {});
    broadcastTabSync({ type: 'data-mutated', domains: ['heldCarts'], timestamp: Date.now() });
    await fetch();
  }

  return { heldCarts, loading, fetch, save, remove };
}
