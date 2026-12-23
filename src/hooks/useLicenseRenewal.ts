import { useState, useCallback, useEffect, useRef } from 'react';
import { supabase, ensureValidSession } from '../lib/supabase';
import type { LicensePayment, LicensePlan, Subscription } from '../types';
import { BOUTIQUE_LICENSE_TIERS, type BoutiquePlanKey, type GlobalMonnaieProvider } from '../lib/license';
import { translateError } from '../lib/translateError';

export interface InitiateLicensePaymentInput {
  tenantId: string;
  scope: 'location' | 'tenant';
  locationId?: string | null;
  boutiquePlan?: BoutiquePlanKey;
  tenantPlanId?: string | null;
  paymentMethod: GlobalMonnaieProvider;
  payerPhone: string;
  paymentReference?: string;
}

export interface InitiateLicensePaymentResult {
  payment: LicensePayment;
  mode: 'gateway' | 'mobile_money_pending';
  paymentUrl: string | null;
}

export function useLicenseRenewal(tenantId: string | null | undefined) {
  const [payments, setPayments] = useState<LicensePayment[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [plans, setPlans] = useState<LicensePlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const hasLoadedRef = useRef(false);

  const fetchAll = useCallback(async () => {
    if (!tenantId) {
      setPayments([]);
      setSubscriptions([]);
      hasLoadedRef.current = true;
      setLoading(false);
      return;
    }
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const [payRes, subRes, planRes] = await Promise.all([
        supabase
          .from('license_payments')
          .select('*')
          .eq('tenant_id', tenantId)
          .order('created_at', { ascending: false })
          .limit(50),
        supabase
          .from('subscriptions')
          .select('*')
          .eq('tenant_id', tenantId)
          .order('created_at', { ascending: false })
          .limit(50),
        supabase
          .from('license_plans')
          .select('*')
          .eq('active', true)
          .order('sort_order', { ascending: true }),
      ]);
      setPayments((payRes.data ?? []) as LicensePayment[]);
      setSubscriptions((subRes.data ?? []) as Subscription[]);
      setPlans((planRes.data ?? []) as LicensePlan[]);
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // Live updates when a payment is validated (webhook or super_admin) without reloading the page
  useEffect(() => {
    if (!tenantId) return;
    let activeChannel: ReturnType<typeof supabase.channel> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let unmounted = false;

    const notifyLicenseUpdate = () => {
      void fetchAll();
      window.dispatchEvent(new CustomEvent('stocklite:license-updated'));
    };

    const subscribe = () => {
      if (unmounted) return;
      const ch = supabase
        .channel(`license-sync-${tenantId}-${crypto.randomUUID()}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'license_payments', filter: `tenant_id=eq.${tenantId}` },
          notifyLicenseUpdate,
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'subscriptions', filter: `tenant_id=eq.${tenantId}` },
          notifyLicenseUpdate,
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'tenants', filter: `id=eq.${tenantId}` },
          notifyLicenseUpdate,
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'sales_locations', filter: `tenant_id=eq.${tenantId}` },
          notifyLicenseUpdate,
        )
        .subscribe((status) => {
          if (unmounted) return;
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (reconnectTimer) clearTimeout(reconnectTimer);
            reconnectTimer = setTimeout(() => {
              if (unmounted) return;
              if (activeChannel) {
                void supabase.removeChannel(activeChannel);
                activeChannel = null;
              }
              subscribe();
            }, 4000);
          }
        });
      activeChannel = ch;
    };

    subscribe();

    return () => {
      unmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (activeChannel) {
        void supabase.removeChannel(activeChannel);
        activeChannel = null;
      }
    };
  }, [tenantId, fetchAll]);

  async function initiatePayment(input: InitiateLicensePaymentInput): Promise<InitiateLicensePaymentResult> {
    setSubmitting(true);
    try {
      const session = await ensureValidSession();
      if (!session) throw new Error('Votre session a expiré. Reconnectez-vous.');

      const cleanedPhone = input.payerPhone.trim();
      if (!cleanedPhone || cleanedPhone.length < 8) {
        throw new Error('Veuillez saisir un numéro Mobile Money valide.');
      }

      if (input.scope === 'location' && !input.locationId) {
        throw new Error('Veuillez sélectionner la boutique à renouveler.');
      }

      // 1. Try Edge Function first (handles real payment gateway checkout + server-side validation)
      const fnUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/license-payment-init`;
      try {
        const res = await fetch(fnUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
            'apikey': import.meta.env.VITE_SUPABASE_ANON_KEY,
          },
          body: JSON.stringify({
            tenant_id: input.tenantId,
            scope: input.scope,
            location_id: input.scope === 'location' ? input.locationId : null,
            plan: input.boutiquePlan ?? 'monthly',
            plan_id: input.scope === 'tenant' ? input.tenantPlanId : null,
            payment_method: input.paymentMethod,
            payer_phone: cleanedPhone,
            payment_reference: input.paymentReference?.trim() || undefined,
          }),
        });
        if (res.ok) {
          const json = await res.json();
          const payment = json.payment as LicensePayment;
          setPayments(prev => [payment, ...prev]);
          return {
            payment,
            mode: json.mode === 'gateway' ? 'gateway' : 'mobile_money_pending',
            paymentUrl: json.payment_url ?? null,
          };
        }
        // If Edge Function returned an explicit 4xx business error, surface it
        if (res.status >= 400 && res.status < 500 && res.status !== 404) {
          const errJson = await res.json().catch(() => ({}));
          if (errJson?.error) throw new Error(translateError(errJson.error));
        }
      } catch (edgeErr) {
        // Re-throw explicit business errors; fall through to direct Supabase insert if Edge Function isn't deployed yet
        if (edgeErr instanceof Error && !/failed to fetch|network|404/i.test(edgeErr.message)) {
          throw edgeErr;
        }
      }

      // 2. Direct Supabase insert into license_payments (protected by RLS + BEFORE INSERT integrity trigger)
      let amount = 10000;
      let durationDays = 30;
      let planKey: string = input.boutiquePlan ?? 'monthly';
      let planId: string | null = null;

      if (input.scope === 'location') {
        const tier = BOUTIQUE_LICENSE_TIERS.find(t => t.key === (input.boutiquePlan ?? 'monthly')) ?? BOUTIQUE_LICENSE_TIERS[0];
        amount = tier.price;
        durationDays = tier.duration_days;
        planKey = tier.key;
        const dbPlan = plans.find(p => p.scope === 'location' && p.duration_days === tier.duration_days);
        planId = dbPlan?.id ?? null;
      } else {
        const dbPlan = plans.find(p => p.id === input.tenantPlanId);
        if (!dbPlan || dbPlan.price <= 0) {
          throw new Error('Veuillez sélectionner un forfait entreprise payant.');
        }
        amount = dbPlan.price;
        durationDays = dbPlan.duration_days;
        planKey = durationDays >= 360 ? 'annual' : durationDays >= 170 ? 'semiannual' : 'monthly';
        planId = dbPlan.id;
      }

      const ref = input.paymentReference?.trim()
        || `SL-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

      const { data, error } = await supabase
        .from('license_payments')
        .insert({
          tenant_id: input.tenantId,
          location_id: input.scope === 'location' ? input.locationId : null,
          scope: input.scope,
          plan_id: planId,
          amount,
          currency: 'XOF',
          plan: planKey,
          duration_days: durationDays,
          geniuspay_reference: ref,
          status: 'pending',
          payment_method: input.paymentMethod,
          provider: input.paymentMethod,
          payer_phone: cleanedPhone,
          created_by: session.user.id,
          license_created: false,
        })
        .select('*')
        .single();

      if (error) {
        if (/column.*does not exist/i.test(error.message)) {
          throw new Error('Appliquez la dernière migration SQL Supabase (licences par boutique) puis réessayez.');
        }
        throw new Error(translateError(error.message));
      }

      const payment = data as LicensePayment;
      setPayments(prev => [payment, ...prev]);

      // Notify super admins via push (best effort)
      supabase.functions.invoke('send-push', {
        body: {
          title: 'Nouveau règlement licence Mobile Money',
          body: `Montant : ${new Intl.NumberFormat('fr-FR').format(amount)} FCFA · Réf : ${ref}`,
          url: '/',
        },
      }).catch(() => {});

      return {
        payment,
        mode: 'mobile_money_pending',
        paymentUrl: null,
      };
    } finally {
      setSubmitting(false);
    }
  }

  return {
    payments,
    subscriptions,
    plans,
    loading,
    submitting,
    refetch: fetchAll,
    initiatePayment,
  };
}
