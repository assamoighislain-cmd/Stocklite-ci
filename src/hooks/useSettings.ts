import { useState, useEffect, useCallback } from 'react';
import { supabase, ensureValidSession } from '../lib/supabase';
import type { CompanySettings } from '../types';
import { translateError } from '../lib/translateError';
import { cacheSettings, getCachedSettings, queueOp, broadcastTabSync, type QueuedOp } from '../lib/offlineDb';

const defaults: Omit<CompanySettings, 'id'> = {
  name: 'Mon Entreprise',
  address: '',
  city: '',
  phone: '',
  email: '',
  tax_id: '',
  invoice_footer: 'Merci pour votre confiance.',
  delivery_notice: null,
  currency: 'FCFA',
  logo_url: null,
  fne_ncc: null,
  fne_api_key: null,
  fne_point_of_sale: null,
  fne_establishment: null,
  fne_api_url: null,
  fne_bank_reference: null,
  fne_tax_regime: null,
  fne_tax_center: null,
  fne_rne: null,
};

export function useSettings(tenantId?: string | null) {
  const [settings, setSettings] = useState<CompanySettings | null>(null);
  const [loading, setLoading] = useState(true);

  const fetch = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = await getCachedSettings<CompanySettings>();
      setSettings(cached ?? ({ id: '', ...defaults } as CompanySettings));
      setLoading(false);
      return;
    }

    try {
      let query = supabase.from('company_settings').select('*');
      if (tenantId) query = query.eq('tenant_id', tenantId);
      const { data, error } = await query.limit(1);
      if (error) {
        const cached = await getCachedSettings<CompanySettings>();
        setSettings(cached ?? ({ id: '', ...defaults } as CompanySettings));
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as CompanySettings[];
      const s = rows.length ? rows[0] : ({ id: '', ...defaults } as CompanySettings);
      setSettings(s);
      await cacheSettings(s);
    } catch {
      const cached = await getCachedSettings<CompanySettings>();
      setSettings(cached ?? ({ id: '', ...defaults } as CompanySettings));
    }
    setLoading(false);
  }, [tenantId]);

  useEffect(() => { void fetch(); }, [fetch]);

  async function save(updates: Omit<CompanySettings, 'id'>) {
    const now = new Date().toISOString();
    let targetId = settings?.id && settings.id !== 'default' ? settings.id : '';
    if (!navigator.onLine) {
      const queued: QueuedOp = {
        localId: crypto.randomUUID(),
        op: 'settings',
        payload: { ...updates, ...(tenantId ? { tenant_id: tenantId } : {}) },
        createdAt: now,
        status: 'pending',
        tenantId: tenantId ?? null,
      };
      await queueOp(queued);
      const next = { ...(settings ?? { id: 'default' }), ...updates } as CompanySettings;
      setSettings(next);
      await cacheSettings(next);
      broadcastTabSync({ type: 'data-mutated', domains: ['settings'], timestamp: Date.now() });
      return;
    }

    await ensureValidSession();

    if (!targetId) {
      let existingQuery = supabase.from('company_settings').select('id');
      if (tenantId) existingQuery = existingQuery.eq('tenant_id', tenantId);
      const { data: existingRow } = await existingQuery.limit(1).maybeSingle();
      if (existingRow?.id) targetId = existingRow.id;
    }

    if (!targetId) {
      const { data, error } = await supabase
        .from('company_settings')
        .insert({
          ...updates,
          ...(tenantId ? { tenant_id: tenantId } : {}),
          created_at: now,
          updated_at: now,
        })
        .select()
        .single();
      if (error) throw new Error(translateError(error.message));
      setSettings(data as CompanySettings);
      await cacheSettings(data);
    } else {
      const { data, error } = await supabase
        .from('company_settings')
        .update({ ...updates, updated_at: now })
        .eq('id', targetId)
        .select()
        .single();
      if (error) throw new Error(translateError(error.message));
      setSettings(data as CompanySettings);
      await cacheSettings(data);
    }
    broadcastTabSync({ type: 'data-mutated', domains: ['settings'], timestamp: Date.now() });
  }

  return { settings: settings ?? null, loading, refetch: fetch, save };
}
