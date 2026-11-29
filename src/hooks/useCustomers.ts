import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import type { Customer, CustomerContact } from '../types';
import { translateError } from '../lib/translateError';
import { cacheCustomers, getCachedCustomers, cacheCustomerLocally, queueCustomer, broadcastTabSync, type QueuedCustomer } from '../lib/offlineDb';

export function useCustomers(locationId?: string | null, tenantId?: string | null) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);

  const fetch = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = await getCachedCustomers<Customer>();
      let filtered = cached;
      if (locationId) filtered = filtered.filter(c => !c.location_id || c.location_id === locationId);
      setCustomers(filtered);
      setLoading(false);
      return;
    }

    try {
      const { data, error } = await supabase.from('customers').select('*').order('name');
      if (error) {
        const cached = await getCachedCustomers<Customer>();
        let filtered = cached;
        if (locationId) filtered = filtered.filter(c => !c.location_id || c.location_id === locationId);
        setCustomers(filtered);
        setLoading(false);
        return;
      }
      const allRows = (data ?? []) as Customer[];
      let filtered = allRows;
      if (locationId) filtered = filtered.filter(c => c.location_id === locationId);
      setCustomers(filtered);
      await cacheCustomers(allRows);
    } catch {
      const cached = await getCachedCustomers<Customer>();
      let filtered = cached;
      if (locationId) filtered = filtered.filter(c => !c.location_id || c.location_id === locationId);
      setCustomers(filtered);
    }
    setLoading(false);
  }, [locationId]);

  useEffect(() => { void fetch(); }, [fetch]);

  async function generateCustomerCode(): Promise<string> {
    const { data, error } = await supabase.rpc('next_customer_code');
    if (error || !data) return `CLI-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    return data as string;
  }

  async function save(payload: Omit<Customer, 'id' | 'created_at'> & { location_id?: string | null }, id?: string): Promise<Customer> {
    const now = new Date().toISOString();
    const resolvedLocationId = locationId ?? payload.location_id ?? null;
    const dataPayload = { ...payload, location_id: resolvedLocationId || null } as Omit<Customer, 'id' | 'created_at'>;

    const saveOfflineCustomer = async (targetId?: string) => {
      const code = (dataPayload.code && dataPayload.code.trim()) || `CLI-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const localId = targetId ?? crypto.randomUUID();
      const localCustomer: Customer = {
        ...dataPayload,
        id: localId,
        code,
        created_at: now,
      };
      await cacheCustomerLocally(localCustomer);
      const queued: QueuedCustomer = {
        localId,
        payload: { ...dataPayload, code },
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
      };
      await queueCustomer(queued);
      setCustomers(prev => {
        const exists = prev.some(c => c.id === localId);
        const next = exists ? prev.map(c => c.id === localId ? localCustomer : c) : [...prev, localCustomer];
        return next.sort((a, b) => a.name.localeCompare(b.name));
      });
      broadcastTabSync({ type: 'data-mutated', domains: ['customers'], timestamp: Date.now() });
      return localCustomer;
    };

    if (!navigator.onLine) {
      return saveOfflineCustomer(id);
    }

    if (id) {
      try {
        const { data, error } = await supabase.from('customers').update({ ...dataPayload, updated_at: now }).eq('id', id).select().single();
        if (error) {
          if (/network|fetch|Failed to fetch|ERR_|Load failed/i.test(error.message)) {
            return saveOfflineCustomer(id);
          }
          throw new Error(translateError(error.message));
        }
        broadcastTabSync({ type: 'data-mutated', domains: ['customers'], timestamp: Date.now() });
        await fetch();
        return data as Customer;
      } catch (err) {
        if (err instanceof TypeError) return saveOfflineCustomer(id);
        throw err;
      }
    }

    try {
      const code = (dataPayload.code && dataPayload.code.trim()) || await generateCustomerCode();
      const newId = crypto.randomUUID();
      const { data, error } = await supabase.from('customers').insert({
        ...dataPayload, id: newId, code, created_at: now, updated_at: now,
      }).select().single();
      if (error) {
        if (/network|fetch|Failed to fetch|ERR_|Load failed/i.test(error.message)) {
          return saveOfflineCustomer(newId);
        }
        throw new Error(translateError(error.message));
      }
      broadcastTabSync({ type: 'data-mutated', domains: ['customers'], timestamp: Date.now() });
      await fetch();
      return data as Customer;
    } catch (err) {
      if (err instanceof TypeError) return saveOfflineCustomer();
      throw err;
    }
  }

  async function remove(id: string) {
    const { error } = await supabase.from('customers').delete().eq('id', id);
    if (error) throw new Error(translateError(error.message));
    broadcastTabSync({ type: 'data-mutated', domains: ['customers'], timestamp: Date.now() });
    await fetch();
  }

  async function fetchContacts(customerId: string): Promise<CustomerContact[]> {
    const { data, error } = await supabase
      .from('customer_contacts')
      .select('*')
      .eq('customer_id', customerId)
      .order('is_default', { ascending: false })
      .order('name', { ascending: true });
    if (error) throw new Error(translateError(error.message));
    return (data ?? []) as CustomerContact[];
  }

  async function saveContact(
    payload: Omit<CustomerContact, 'id' | 'created_at' | 'updated_at'>,
    id?: string
  ): Promise<CustomerContact> {
    const now = new Date().toISOString();
    if (payload.is_default) {
      await supabase
        .from('customer_contacts')
        .update({ is_default: false, updated_at: now })
        .eq('customer_id', payload.customer_id)
        .neq('id', id ?? '00000000-0000-0000-0000-000000000000');
    }
    if (id) {
      const { data, error } = await supabase
        .from('customer_contacts')
        .update({ ...payload, updated_at: now })
        .eq('id', id)
        .select()
        .single();
      if (error) throw new Error(translateError(error.message));
      return data as CustomerContact;
    }
    const { data, error } = await supabase
      .from('customer_contacts')
      .insert({ ...payload, created_at: now, updated_at: now })
      .select()
      .single();
    if (error) throw new Error(translateError(error.message));
    return data as CustomerContact;
  }

  async function removeContact(id: string): Promise<void> {
    const { error } = await supabase.from('customer_contacts').delete().eq('id', id);
    if (error) throw new Error(translateError(error.message));
  }

  return { customers, loading, save, remove, refetch: fetch, fetchContacts, saveContact, removeContact };
}
