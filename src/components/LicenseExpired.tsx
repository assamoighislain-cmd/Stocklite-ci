import { useState } from 'react';
import { ShieldAlert, LogOut, RefreshCw, Smartphone, Store } from 'lucide-react';
import type { SalesLocation } from '../types';
import { useLicenseRenewal } from '../hooks/useLicenseRenewal';
import { GlobalMonnaieRenewalForm } from './LicensesPage';

interface LicenseExpiredProps {
  tenantId?: string | null;
  tenantName?: string;
  locationName?: string | null;
  expiresAt?: string | null;
  locations?: SalesLocation[];
  canRenew?: boolean;
  isSuspended?: boolean;
  onRefresh?: () => Promise<void> | void;
  onSignOut: () => void;
}

export function LicenseExpired({
  tenantId,
  tenantName,
  locationName,
  expiresAt,
  locations = [],
  canRenew = false,
  isSuspended = false,
  onRefresh,
  onSignOut,
}: LicenseExpiredProps) {
  const effectiveCanRenew = canRenew && !isSuspended;
  const { plans, submitting, initiatePayment } = useLicenseRenewal(effectiveCanRenew ? tenantId : null);
  const [showRenewal, setShowRenewal] = useState(effectiveCanRenew);
  const [checking, setChecking] = useState(false);

  async function handleCheckStatus() {
    if (!onRefresh) return;
    setChecking(true);
    try {
      await onRefresh();
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex items-center justify-center p-4">
      <div className={`bg-white rounded-2xl shadow-xl border border-slate-200 w-full p-6 sm:p-8 space-y-5 ${showRenewal && effectiveCanRenew ? 'max-w-2xl' : 'max-w-md text-center'}`}>
        <div className={showRenewal && effectiveCanRenew ? 'flex items-start gap-4' : 'space-y-4 text-center'}>
          <div className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 ${isSuspended ? 'bg-red-100' : 'bg-amber-100'} ${showRenewal && effectiveCanRenew ? '' : 'mx-auto'}`}>
            <ShieldAlert className={`h-7 w-7 ${isSuspended ? 'text-red-600' : 'text-amber-600'}`} />
          </div>
          <div className="space-y-1.5 flex-1">
            <h1 className="text-xl font-bold text-slate-900">
              {isSuspended
                ? (locationName ? `Licence suspendue — ${locationName}` : 'Licence d’exploitation suspendue')
                : (locationName ? `Licence expirée — ${locationName}` : 'Licence d’exploitation expirée')}
            </h1>
            {tenantName && (
              <p className="text-xs text-slate-500">
                Entreprise : <span className="font-semibold text-slate-700">{tenantName}</span>
                {locationName && (
                  <span className="ml-2 inline-flex items-center gap-1 text-blue-700 font-semibold">
                    <Store className="h-3 w-3" /> {locationName}
                  </span>
                )}
              </p>
            )}
            <p className="text-slate-600 text-sm leading-relaxed">
              {isSuspended ? (
                <>
                  {locationName
                    ? `La licence d'exploitation de la boutique « ${locationName} » a été suspendue par l'administrateur de la plateforme.`
                    : "La licence d'exploitation de votre entreprise a été suspendue par l'administrateur de la plateforme."}
                  {expiresAt && ` Date d'échéance conservée : ${new Date(expiresAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}.`}
                  {" L'accès est temporairement bloqué jusqu'à sa réactivation."}
                </>
              ) : (
                <>
                  {locationName
                    ? `La licence d'exploitation de la boutique « ${locationName} » n'est plus active`
                    : "Votre licence d'exploitation StockLite n'est plus active"}
                  {expiresAt && ` (expirée le ${new Date(expiresAt).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })})`}.
                  {effectiveCanRenew
                    ? ' Renouvelez directement ci-dessous via Global Monnaie (10 000 F / mois, 50 000 F / semestre ou 100 000 F / an).'
                    : " Contactez l'administrateur de votre entreprise pour renouveler la licence."}
                </>
              )}
            </p>
          </div>
        </div>

        {effectiveCanRenew && tenantId && showRenewal && (
          <div className="border-t border-slate-200 pt-5">
            <GlobalMonnaieRenewalForm
              tenantId={tenantId}
              locations={locations}
              plans={plans}
              submitting={submitting}
              onSubmitPayment={initiatePayment}
              compact
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {effectiveCanRenew && tenantId && !showRenewal && (
              <button
                type="button"
                onClick={() => setShowRenewal(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 transition"
              >
                <Smartphone className="h-4 w-4" /> Renouveler via Global Monnaie
              </button>
            )}
            {onRefresh && (
              <button
                type="button"
                disabled={checking}
                onClick={() => void handleCheckStatus()}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
                {checking ? 'Vérification…' : 'Vérifier mon accès'}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 transition"
          >
            <LogOut className="h-4 w-4" /> Se déconnecter
          </button>
        </div>
      </div>
    </div>
  );
}
