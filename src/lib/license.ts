import type { SalesLocation } from '../types';

export type BoutiquePlanKey = 'monthly' | 'semiannual' | 'annual';

export interface BoutiqueLicenseTier {
  key: BoutiquePlanKey;
  label: string;
  periodLabel: string;
  duration_days: number;
  price: number;
  savings?: string;
  badge?: string;
}

/**
 * Canonical per-boutique operating license tiers (FCFA / XOF):
 * - 10 000 FCFA / mois (30 jours)
 * - 50 000 FCFA / semestre (180 jours)
 * - 100 000 FCFA / an (365 jours)
 */
export const BOUTIQUE_LICENSE_TIERS: BoutiqueLicenseTier[] = [
  {
    key: 'monthly',
    label: 'Mensuel',
    periodLabel: '1 mois (30 jours)',
    duration_days: 30,
    price: 10000,
  },
  {
    key: 'semiannual',
    label: 'Semestriel',
    periodLabel: '6 mois (180 jours)',
    duration_days: 180,
    price: 50000,
    savings: 'Économisez 10 000 F',
    badge: 'Populaire',
  },
  {
    key: 'annual',
    label: 'Annuel',
    periodLabel: '12 mois (365 jours)',
    duration_days: 365,
    price: 100000,
    savings: 'Économisez 20 000 F',
    badge: 'Meilleur tarif',
  },
];

export type GlobalMonnaieProvider = 'wave' | 'orange_money' | 'mtn_money' | 'moov_money';

export interface GlobalMonnaieOption {
  value: GlobalMonnaieProvider;
  label: string;
  shortLabel: string;
  accent: string;
  bg: string;
  ring: string;
  ussdHint: string;
}

export const GLOBAL_MONNAIE_PROVIDERS: GlobalMonnaieOption[] = [
  {
    value: 'wave',
    label: 'Wave',
    shortLabel: 'Wave',
    accent: 'text-sky-700',
    bg: 'bg-sky-50 border-sky-200',
    ring: 'ring-sky-500 border-sky-500 bg-sky-50',
    ussdHint: 'Application Wave',
  },
  {
    value: 'orange_money',
    label: 'Orange Money',
    shortLabel: 'Orange Money',
    accent: 'text-orange-700',
    bg: 'bg-orange-50 border-orange-200',
    ring: 'ring-orange-500 border-orange-500 bg-orange-50',
    ussdHint: '#144# ou Orange Money',
  },
  {
    value: 'mtn_money',
    label: 'MTN Mobile Money',
    shortLabel: 'MTN MoMo',
    accent: 'text-amber-800',
    bg: 'bg-amber-50 border-amber-200',
    ring: 'ring-amber-500 border-amber-500 bg-amber-50',
    ussdHint: '*133# ou MoMo App',
  },
  {
    value: 'moov_money',
    label: 'Moov Money',
    shortLabel: 'Moov Money',
    accent: 'text-indigo-700',
    bg: 'bg-indigo-50 border-indigo-200',
    ring: 'ring-indigo-500 border-indigo-500 bg-indigo-50',
    ussdHint: '*155# ou Moov Money',
  },
];

export const MERCHANT_MOBILE_MONEY_PHONE = '225 0102202062';

export function formatLicenseCurrency(amount: number): string {
  return `${new Intl.NumberFormat('fr-FR').format(Math.round(amount))} FCFA`;
}

export function daysUntilDate(dateStr: string | null | undefined): number | null {
  if (!dateStr) return null;
  const ts = new Date(dateStr).getTime();
  if (Number.isNaN(ts)) return null;
  return Math.ceil((ts - Date.now()) / 86_400_000);
}

export function isDateActive(dateStr: string | null | undefined): boolean {
  if (!dateStr) return false;
  const ts = new Date(dateStr).getTime();
  return !Number.isNaN(ts) && ts > Date.now();
}

export interface TenantLicenseSnapshot {
  active?: boolean;
  license_expires_at: string | null;
}

export type EffectiveLicenseSource = 'company' | 'boutique' | 'none';
export type LicenseHealth = 'active' | 'expiring' | 'expired' | 'suspended' | 'none';

export interface EffectiveLocationLicense {
  isLicensed: boolean;
  source: EffectiveLicenseSource;
  health: LicenseHealth;
  expiresAt: string | null;
  daysLeft: number | null;
  companyLicenseActive: boolean;
  boutiqueLicenseActive: boolean;
  boutiqueExpiresAt: string | null;
}

/**
 * Precedence rule:
 * "La licence d'exploitation de l'entreprise activée prime sur la licence par boutique."
 *
 * 0. If the company itself is suspended by the super admin (`tenant.active === false`),
 *    access is immediately suspended across all boutiques while preserving expiration dates.
 * 1. If the company license is active (tenant.active !== false && license_expires_at > now),
 *    the boutique is automatically covered regardless of its individual boutique expiration.
 * 2. Otherwise, the boutique's own `active` flag and `license_expires_at` determine access.
 */
export function resolveLocationLicense(
  tenant: TenantLicenseSnapshot | null | undefined,
  location: Pick<SalesLocation, 'active' | 'license_expires_at'> | null | undefined,
): EffectiveLocationLicense {
  const boutiqueExpiresAt = location?.license_expires_at ?? null;

  if (tenant != null && tenant.active === false) {
    return {
      isLicensed: false,
      source: 'none',
      health: 'suspended',
      expiresAt: tenant.license_expires_at,
      daysLeft: daysUntilDate(tenant.license_expires_at),
      companyLicenseActive: false,
      boutiqueLicenseActive: false,
      boutiqueExpiresAt,
    };
  }

  const companyActive = tenant != null && isDateActive(tenant.license_expires_at);
  const boutiqueActive = Boolean(location?.active !== false && isDateActive(boutiqueExpiresAt));

  if (companyActive) {
    const daysLeft = daysUntilDate(tenant!.license_expires_at);
    return {
      isLicensed: true,
      source: 'company',
      health: daysLeft !== null && daysLeft <= 30 ? 'expiring' : 'active',
      expiresAt: tenant!.license_expires_at,
      daysLeft,
      companyLicenseActive: true,
      boutiqueLicenseActive: boutiqueActive,
      boutiqueExpiresAt,
    };
  }

  if (boutiqueActive) {
    const daysLeft = daysUntilDate(boutiqueExpiresAt);
    return {
      isLicensed: true,
      source: 'boutique',
      health: daysLeft !== null && daysLeft <= 15 ? 'expiring' : 'active',
      expiresAt: boutiqueExpiresAt,
      daysLeft,
      companyLicenseActive: false,
      boutiqueLicenseActive: true,
      boutiqueExpiresAt,
    };
  }

  const daysLeft = daysUntilDate(boutiqueExpiresAt ?? tenant?.license_expires_at ?? null);
  const hasAnyDate = Boolean(boutiqueExpiresAt || tenant?.license_expires_at);
  const isBoutiqueSuspended = Boolean(location && location.active === false);
  return {
    isLicensed: false,
    source: 'none',
    health: isBoutiqueSuspended ? 'suspended' : (hasAnyDate ? 'expired' : 'none'),
    expiresAt: boutiqueExpiresAt ?? tenant?.license_expires_at ?? null,
    daysLeft,
    companyLicenseActive: false,
    boutiqueLicenseActive: false,
    boutiqueExpiresAt,
  };
}

export function isCompanyLicenseActive(tenant: TenantLicenseSnapshot | null | undefined): boolean {
  return Boolean(tenant && tenant.active !== false && isDateActive(tenant.license_expires_at));
}

export function isCompanyLicenseSuspended(tenant: TenantLicenseSnapshot | null | undefined): boolean {
  return Boolean(tenant && tenant.active === false);
}

export function getProviderLabel(provider: string | null | undefined): string {
  const found = GLOBAL_MONNAIE_PROVIDERS.find(p => p.value === provider);
  if (found) return found.label;
  switch (provider) {
    case 'virement': return 'Virement bancaire';
    case 'especes': return 'Espèces';
    case 'mobile_money': return 'Mobile Money';
    default: return provider ? provider.replace(/_/g, ' ') : 'Global Monnaie';
  }
}

export function isSafeHttpsUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}
