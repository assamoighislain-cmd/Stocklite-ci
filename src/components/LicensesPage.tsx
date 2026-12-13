import { useMemo, useState } from 'react';
import {
  ShieldCheck, Store, Building2, Smartphone, CheckCircle2, Clock,
  AlertTriangle, XCircle, RefreshCw, CreditCard, Sparkles, ArrowRight,
  ExternalLink, Copy, Check,
} from 'lucide-react';
import type { SalesLocation, LicensePayment, LicensePlan } from '../types';
import { useLicenseRenewal } from '../hooks/useLicenseRenewal';
import {
  BOUTIQUE_LICENSE_TIERS,
  GLOBAL_MONNAIE_PROVIDERS,
  MERCHANT_MOBILE_MONEY_PHONE,
  daysUntilDate,
  formatLicenseCurrency,
  getProviderLabel,
  isCompanyLicenseActive,
  isSafeHttpsUrl,
  resolveLocationLicense,
  type BoutiquePlanKey,
  type GlobalMonnaieProvider,
  type TenantLicenseSnapshot,
} from '../lib/license';

interface RenewalFormProps {
  tenantId: string;
  locations: SalesLocation[];
  plans: LicensePlan[];
  initialScope?: 'location' | 'tenant';
  initialLocationId?: string | null;
  submitting: boolean;
  onSubmitPayment: (input: {
    tenantId: string;
    scope: 'location' | 'tenant';
    locationId?: string | null;
    boutiquePlan?: BoutiquePlanKey;
    tenantPlanId?: string | null;
    paymentMethod: GlobalMonnaieProvider;
    payerPhone: string;
    paymentReference?: string;
  }) => Promise<{ payment: LicensePayment; mode: 'gateway' | 'mobile_money_pending'; paymentUrl: string | null }>;
  compact?: boolean;
}

export function GlobalMonnaieRenewalForm({
  tenantId,
  locations,
  plans,
  initialScope = 'location',
  initialLocationId,
  submitting,
  onSubmitPayment,
  compact = false,
}: RenewalFormProps) {
  const paidTenantPlans = useMemo(
    () => plans.filter(p => (p.scope ?? 'tenant') === 'tenant' && p.price > 0),
    [plans],
  );

  const [scope, setScope] = useState<'location' | 'tenant'>(
    initialScope === 'tenant' && paidTenantPlans.length > 0 ? 'tenant' : 'location',
  );
  const [selectedLocationId, setSelectedLocationId] = useState<string>(
    initialLocationId ?? locations[0]?.id ?? '',
  );
  const [boutiquePlan, setBoutiquePlan] = useState<BoutiquePlanKey>('monthly');
  const [selectedTenantPlanId, setSelectedTenantPlanId] = useState<string>(paidTenantPlans[0]?.id ?? '');
  const [provider, setProvider] = useState<GlobalMonnaieProvider>('wave');
  const [payerPhone, setPayerPhone] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [error, setError] = useState('');
  const [successInfo, setSuccessInfo] = useState<{
    reference: string;
    amount: number;
    mode: 'gateway' | 'mobile_money_pending';
    paymentUrl: string | null;
  } | null>(null);

  const activeTier = BOUTIQUE_LICENSE_TIERS.find(t => t.key === boutiquePlan) ?? BOUTIQUE_LICENSE_TIERS[0];
  const activeTenantPlan = paidTenantPlans.find(p => p.id === selectedTenantPlanId) ?? paidTenantPlans[0] ?? null;

  const totalAmount = scope === 'location' ? activeTier.price : (activeTenantPlan?.price ?? 0);
  const durationLabel = scope === 'location'
    ? activeTier.periodLabel
    : activeTenantPlan
      ? `${activeTenantPlan.duration_days} jours`
      : '';

  const effectiveLocId = selectedLocationId || locations[0]?.id || '';

  async function handleCopyMerchant() {
    try {
      await navigator.clipboard.writeText(MERCHANT_MOBILE_MONEY_PHONE.replace(/\s+/g, ''));
      setCopiedPhone(true);
      window.setTimeout(() => setCopiedPhone(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessInfo(null);

    if (scope === 'location' && !effectiveLocId) {
      setError('Aucune boutique disponible pour le renouvellement.');
      return;
    }
    if (scope === 'tenant' && !activeTenantPlan) {
      setError('Aucun forfait entreprise payant configuré.');
      return;
    }

    try {
      const res = await onSubmitPayment({
        tenantId,
        scope,
        locationId: scope === 'location' ? effectiveLocId : null,
        boutiquePlan,
        tenantPlanId: scope === 'tenant' ? activeTenantPlan?.id : null,
        paymentMethod: provider,
        payerPhone,
        paymentReference: paymentRef,
      });

      setSuccessInfo({
        reference: res.payment.geniuspay_reference ?? res.payment.id.slice(0, 8),
        amount: res.payment.amount,
        mode: res.mode,
        paymentUrl: res.paymentUrl,
      });
      setPaymentRef('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la demande de règlement.');
    }
  }

  return (
    <form onSubmit={handleSubmit} className={compact ? 'space-y-4 text-left' : 'space-y-5'}>
      {/* Scope selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => setScope('location')}
          className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition ${
            scope === 'location'
              ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-500/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${scope === 'location' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
            <Store className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900">Licence par boutique</p>
            <p className="text-xs text-slate-500 mt-0.5">10 000 F / mois · 50 000 F / semestre · 100 000 F / an</p>
          </div>
        </button>

        {paidTenantPlans.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setScope('tenant');
              if (!selectedTenantPlanId && paidTenantPlans[0]) setSelectedTenantPlanId(paidTenantPlans[0].id);
            }}
            className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition ${
              scope === 'tenant'
                ? 'border-emerald-600 bg-emerald-50/70 ring-2 ring-emerald-500/20'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${scope === 'tenant' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
              <Building2 className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900">Licence entreprise globale</p>
              <p className="text-xs text-slate-500 mt-0.5">Prime sur toutes les boutiques de l’entreprise</p>
            </div>
          </button>
        )}
      </div>

      {/* Boutique selector */}
      {scope === 'location' && (
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1.5">Boutique à renouveler *</label>
          {locations.length === 0 ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Aucune boutique configurée. Créez d’abord un lieu de vente dans Utilisateurs &gt; Lieux de vente.
            </p>
          ) : (
            <select
              value={effectiveLocId}
              onChange={e => setSelectedLocationId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              {locations.map(loc => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}{loc.city ? ` (${loc.city})` : ''}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Plan selection */}
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-2">
          {scope === 'location' ? 'Choisir la formule boutique' : 'Choisir le forfait entreprise'}
        </label>
        {scope === 'location' ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {BOUTIQUE_LICENSE_TIERS.map(tier => {
              const selected = boutiquePlan === tier.key;
              return (
                <button
                  key={tier.key}
                  type="button"
                  onClick={() => setBoutiquePlan(tier.key)}
                  className={`relative rounded-xl border p-3.5 text-left transition ${
                    selected
                      ? 'border-blue-600 bg-blue-50/80 ring-2 ring-blue-500/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  {tier.badge && (
                    <span className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold mb-1.5 ${
                      tier.key === 'annual' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                    }`}>
                      {tier.badge}
                    </span>
                  )}
                  <p className="text-sm font-bold text-slate-900">{tier.label}</p>
                  <p className="text-lg font-extrabold text-blue-700 mt-0.5 tabular-nums">
                    {formatLicenseCurrency(tier.price)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{tier.periodLabel}</p>
                  {tier.savings && (
                    <p className="text-[11px] font-semibold text-emerald-700 mt-1">{tier.savings}</p>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {paidTenantPlans.map(plan => {
              const selected = (activeTenantPlan?.id ?? '') === plan.id;
              return (
                <button
                  key={plan.id}
                  type="button"
                  onClick={() => setSelectedTenantPlanId(plan.id)}
                  className={`rounded-xl border p-3.5 text-left transition ${
                    selected
                      ? 'border-emerald-600 bg-emerald-50/80 ring-2 ring-emerald-500/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <p className="text-sm font-bold text-slate-900">{plan.name}</p>
                  <p className="text-lg font-extrabold text-emerald-700 mt-0.5 tabular-nums">
                    {formatLicenseCurrency(plan.price)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{plan.duration_days} jours · Toutes boutiques incluses</p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Global Monnaie operator selector */}
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-2">
          Opérateur Global Monnaie (Mobile Money)
        </label>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {GLOBAL_MONNAIE_PROVIDERS.map(op => {
            const active = provider === op.value;
            return (
              <button
                key={op.value}
                type="button"
                onClick={() => setProvider(op.value)}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  active ? `${op.ring} ring-2` : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <Smartphone className={`h-3.5 w-3.5 shrink-0 ${active ? op.accent : 'text-slate-400'}`} />
                  <span className={`text-xs font-bold truncate ${active ? op.accent : 'text-slate-800'}`}>
                    {op.shortLabel}
                  </span>
                </div>
                <p className="text-[10px] text-slate-500 mt-0.5 truncate">{op.ussdHint}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Merchant transfer info box */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-slate-700">Compte marchand Global Monnaie (AGASOFT)</p>
            <p className="text-sm font-extrabold font-mono text-slate-900 mt-0.5">{MERCHANT_MOBILE_MONEY_PHONE}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyMerchant()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
          >
            {copiedPhone ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedPhone ? 'Copié' : 'Copier le numéro'}
          </button>
        </div>
        <p className="text-[11px] text-slate-600 leading-relaxed">
          Effectuez le règlement de <strong className="text-slate-900">{formatLicenseCurrency(totalAmount)}</strong> ({durationLabel}) via{' '}
          <strong>{getProviderLabel(provider)}</strong>, puis renseignez votre numéro payeur et la référence de transaction ci-dessous.
          Dès validation du règlement, la licence est <strong>créée et activée automatiquement</strong>.
        </p>
      </div>

      {/* Payer phone & transaction reference */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1.5">Numéro Mobile Money payeur *</label>
          <input
            type="tel"
            required
            value={payerPhone}
            onChange={e => setPayerPhone(e.target.value)}
            placeholder="Ex : +225 07 00 00 00 00"
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1.5">Référence / ID de transaction</label>
          <input
            type="text"
            value={paymentRef}
            onChange={e => setPaymentRef(e.target.value)}
            placeholder="Ex : CI2608... (reçu par SMS / Wave)"
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successInfo && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 space-y-2 text-xs text-emerald-900">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="h-4.5 w-4.5 shrink-0 text-emerald-600 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">
                {successInfo.mode === 'gateway'
                  ? 'Paiement initialisé — finalisez sur la page sécurisée'
                  : 'Demande de renouvellement enregistrée'}
              </p>
              <p>
                Référence : <span className="font-mono font-bold">{successInfo.reference}</span> · Montant :{' '}
                <strong>{formatLicenseCurrency(successInfo.amount)}</strong>.
              </p>
              <p className="text-emerald-800">
                Dès que le règlement est validé, la licence d’exploitation sera créée et appliquée automatiquement sans aucune action supplémentaire.
              </p>
            </div>
          </div>
          {successInfo.paymentUrl && isSafeHttpsUrl(successInfo.paymentUrl) && (
            <a
              href={successInfo.paymentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500 transition"
            >
              Ouvrir la page de paiement sécurisée
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div>
          <p className="text-[11px] font-medium text-slate-500">Total à régler</p>
          <p className="text-lg font-extrabold text-slate-900 tabular-nums">{formatLicenseCurrency(totalAmount)}</p>
        </div>
        <button
          type="submit"
          disabled={submitting || (scope === 'location' && locations.length === 0)}
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-500 disabled:opacity-50 transition active:scale-95"
        >
          <CreditCard className="h-4 w-4" />
          {submitting ? 'Envoi en cours…' : 'Soumettre le règlement Global Monnaie'}
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </form>
  );
}

interface LicensesPageProps {
  tenantId: string | null;
  tenantName: string | null;
  tenantLicense: TenantLicenseSnapshot | null;
  locations: SalesLocation[];
  canRenew: boolean;
  onRefreshLicense: () => Promise<void> | void;
}

export function LicensesPage({
  tenantId,
  tenantName,
  tenantLicense,
  locations,
  canRenew,
  onRefreshLicense,
}: LicensesPageProps) {
  const { payments, subscriptions, plans, loading, submitting, refetch, initiatePayment } = useLicenseRenewal(tenantId);
  const [selectedLocForForm, setSelectedLocForForm] = useState<string | null>(locations[0]?.id ?? null);
  const [formKey, setFormKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const companyActive = isCompanyLicenseActive(tenantLicense);
  const companyDays = daysUntilDate(tenantLicense?.license_expires_at);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await Promise.all([refetch(), Promise.resolve(onRefreshLicense())]);
    } finally {
      setRefreshing(false);
    }
  }

  function focusBoutiqueRenewal(locId: string) {
    setSelectedLocForForm(locId);
    setFormKey(k => k + 1);
    const el = document.getElementById('global-monnaie-renewal-section');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const locationNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of locations) map.set(l.id, l.name);
    return map;
  }, [locations]);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Page header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Licences d’exploitation</h1>
            <p className="text-sm text-slate-500">
              {tenantName ? `${tenantName} · ` : ''}Licence entreprise, licences par boutique et renouvellement Global Monnaie
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Actualiser le statut
        </button>
      </div>

      {/* Company license hero card */}
      <div className={`rounded-2xl border p-5 shadow-xs ${
        companyActive
          ? 'border-emerald-200 bg-gradient-to-br from-emerald-50/90 via-white to-white'
          : 'border-slate-200 bg-white'
      }`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
              companyActive ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'
            }`}>
              <Building2 className="h-5.5 w-5.5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">Licence d’exploitation entreprise</h2>
                {companyActive ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                    <Sparkles className="h-3 w-3" /> Active · Prime sur toutes les boutiques
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                    <Clock className="h-3 w-3" /> {tenantLicense?.license_expires_at ? 'Expirée' : 'Non activée'}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-600 max-w-2xl leading-relaxed">
                {companyActive
                  ? `Toutes vos boutiques sont automatiquement autorisées jusqu’au ${new Date(tenantLicense!.license_expires_at!).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })} (${companyDays ?? 0} jour${(companyDays ?? 0) > 1 ? 's' : ''} restant${(companyDays ?? 0) > 1 ? 's' : ''}). La licence entreprise activée prime sur la licence par boutique.`
                  : 'La licence entreprise n’est pas active : chaque boutique fonctionne avec sa propre licence d’exploitation (10 000 F / mois, 50 000 F / semestre ou 100 000 F / an).'}
              </p>
            </div>
          </div>
          {tenantLicense?.license_expires_at && (
            <div className="text-right">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Expiration entreprise</p>
              <p className="text-sm font-bold text-slate-900">
                {new Date(tenantLicense.license_expires_at).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Boutiques license grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Store className="h-4.5 w-4.5 text-blue-600" />
            Licences par boutique ({locations.length})
          </h2>
          <span className="text-xs text-slate-500">
            10 000 F / mois · 50 000 F / semestre · 100 000 F / an
          </span>
        </div>

        {locations.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            Aucune boutique enregistrée pour cette entreprise.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {locations.map(loc => {
              const eff = resolveLocationLicense(tenantLicense, loc);
              const boutiqueDays = daysUntilDate(loc.license_expires_at);
              return (
                <div key={loc.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs flex flex-col justify-between gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{loc.name}</p>
                      {(loc.city || loc.address) && (
                        <p className="text-xs text-slate-500 truncate">{[loc.address, loc.city].filter(Boolean).join(', ')}</p>
                      )}
                    </div>
                    {eff.source === 'company' ? (
                      <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Couverte (Entreprise)
                      </span>
                    ) : eff.source === 'boutique' ? (
                      <span className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                        eff.health === 'expiring'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-blue-100 text-blue-800'
                      }`}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Active · {eff.daysLeft}j
                      </span>
                    ) : (
                      <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-[11px] font-bold text-red-700">
                        <XCircle className="h-3.5 w-3.5" /> {eff.health === 'expired' ? 'Expirée' : 'Non activée'}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
                    <div className="text-slate-600">
                      {eff.source === 'company' ? (
                        <span>
                          Licence entreprise active
                          {loc.license_expires_at && (
                            <span className="text-slate-400">
                              {' '}· Boutique : {new Date(loc.license_expires_at).toLocaleDateString('fr-FR')}
                            </span>
                          )}
                        </span>
                      ) : loc.license_expires_at ? (
                        <span>
                          Expire le <strong>{new Date(loc.license_expires_at).toLocaleDateString('fr-FR')}</strong>
                          {boutiqueDays !== null && boutiqueDays < 0 && (
                            <span className="text-red-600 font-semibold"> (expirée depuis {Math.abs(boutiqueDays)}j)</span>
                          )}
                        </span>
                      ) : (
                        <span className="text-slate-400">Aucune licence boutique enregistrée</span>
                      )}
                    </div>
                    {canRenew && (
                      <button
                        type="button"
                        onClick={() => focusBoutiqueRenewal(loc.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100 transition"
                      >
                        Renouveler
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Global Monnaie renewal panel */}
      {canRenew && tenantId && (
        <div id="global-monnaie-renewal-section" className="rounded-2xl border border-blue-200 bg-white p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Renouveler une licence via Global Monnaie</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Réglez par Wave, Orange Money, MTN Mobile Money ou Moov Money directement depuis le logiciel. La licence est créée automatiquement dès validation du règlement.
              </p>
            </div>
          </div>

          <GlobalMonnaieRenewalForm
            key={formKey}
            tenantId={tenantId}
            locations={locations}
            plans={plans}
            initialLocationId={selectedLocForForm}
            submitting={submitting}
            onSubmitPayment={initiatePayment}
          />
        </div>
      )}

      {/* Payment & subscription history */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Global Monnaie payments */}
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <div className="border-b border-slate-100 px-5 py-3.5 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Règlements Global Monnaie</h3>
            <span className="text-xs text-slate-400">{payments.length}</span>
          </div>
          {loading ? (
            <div className="p-6 text-center text-xs text-slate-400">Chargement…</div>
          ) : payments.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">Aucun règlement Mobile Money soumis.</div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {payments.map(p => (
                <div key={p.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 tabular-nums">
                      {formatLicenseCurrency(p.amount)}
                    </span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      p.status === 'paid'
                        ? 'bg-emerald-100 text-emerald-800'
                        : p.status === 'pending'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-red-100 text-red-700'
                    }`}>
                      {p.status === 'paid'
                        ? (p.license_created ? 'Validé · Licence créée' : 'Validé')
                        : p.status === 'pending'
                          ? 'En attente de validation'
                          : 'Refusé / Annulé'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">
                      {p.scope === 'location'
                        ? `Boutique : ${locationNameById.get(p.location_id ?? '') ?? 'Boutique'}`
                        : 'Licence entreprise'}
                    </span>
                    <span>·</span>
                    <span>{p.duration_days} jours</span>
                    <span>·</span>
                    <span>{getProviderLabel(p.payment_method ?? p.provider)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 text-[11px] text-slate-400">
                    {p.geniuspay_reference && <span className="font-mono">Réf: {p.geniuspay_reference}</span>}
                    {p.payer_phone && <span>Tél: {p.payer_phone}</span>}
                    <span>{new Date(p.created_at).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                  </div>
                  {p.rejection_reason && (
                    <p className="text-[11px] text-red-600">Motif : {p.rejection_reason}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Active / past licenses created */}
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
          <div className="border-b border-slate-100 px-5 py-3.5 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Licences délivrées</h3>
            <span className="text-xs text-slate-400">{subscriptions.length}</span>
          </div>
          {loading ? (
            <div className="p-6 text-center text-xs text-slate-400">Chargement…</div>
          ) : subscriptions.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">Aucune licence délivrée pour le moment.</div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {subscriptions.map(s => (
                <div key={s.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900">
                      {s.scope === 'location'
                        ? `Boutique : ${locationNameById.get(s.location_id ?? '') ?? 'Boutique'}`
                        : 'Licence entreprise'}
                    </span>
                    <span className="text-xs font-bold text-emerald-700 tabular-nums">
                      {formatLicenseCurrency(Number(s.amount))}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 text-xs text-slate-500">
                    <span>
                      Du {new Date(s.starts_at).toLocaleDateString('fr-FR')} au{' '}
                      <strong>{new Date(s.ends_at).toLocaleDateString('fr-FR')}</strong>
                    </span>
                    <span>·</span>
                    <span>{getProviderLabel(s.payment_method)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
