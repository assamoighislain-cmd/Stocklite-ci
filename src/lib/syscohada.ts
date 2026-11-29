import type { AccountingEntry } from '../hooks/useAccounting';

/* ═══════════════════════════════════════════════════════════════════════
   PLAN COMPTABLE GÉNÉRAL — SYSCOHADA RÉVISÉ (AUDCIF, Classes 1 à 8)
   ═══════════════════════════════════════════════════════════════════════ */

export type SyscohadaClass = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type JournalCode = 'VT' | 'AC' | 'CA' | 'BQ' | 'OD';

export interface SyscohadaAccount {
  code: string;
  label: string;
  classe: SyscohadaClass;
  normalSide: 'debit' | 'credit';
  section: 'bilan_actif' | 'bilan_passif' | 'charge' | 'produit';
}

export const SYSCOHADA_CLASSES: Record<SyscohadaClass, string> = {
  1: 'Classe 1 — Ressources durables',
  2: 'Classe 2 — Actif immobilisé',
  3: 'Classe 3 — Stocks',
  4: 'Classe 4 — Comptes de tiers',
  5: 'Classe 5 — Comptes de trésorerie',
  6: 'Classe 6 — Charges des activités ordinaires',
  7: 'Classe 7 — Produits des activités ordinaires',
  8: 'Classe 8 — Autres charges et produits (HAO)',
};

export const JOURNAL_META: Record<JournalCode, { code: JournalCode; label: string; short: string }> = {
  VT: { code: 'VT', label: 'Journal des Ventes', short: 'Ventes' },
  AC: { code: 'AC', label: 'Journal des Achats', short: 'Achats' },
  CA: { code: 'CA', label: 'Journal de Caisse', short: 'Caisse' },
  BQ: { code: 'BQ', label: 'Journal de Banque & Mobile Money', short: 'Banque / MoMo' },
  OD: { code: 'OD', label: 'Opérations Diverses', short: 'Op. Diverses' },
};

export const SYSCOHADA_ACCOUNTS: SyscohadaAccount[] = [
  // Classe 1 — Ressources durables
  { code: '101',  label: 'Capital social',                                          classe: 1, normalSide: 'credit', section: 'bilan_passif' },
  { code: '104',  label: 'Primes liées au capital social',                          classe: 1, normalSide: 'credit', section: 'bilan_passif' },
  { code: '111',  label: 'Réserve légale',                                          classe: 1, normalSide: 'credit', section: 'bilan_passif' },
  { code: '118',  label: 'Autres réserves',                                         classe: 1, normalSide: 'credit', section: 'bilan_passif' },
  { code: '121',  label: 'Report à nouveau créditeur',                              classe: 1, normalSide: 'credit', section: 'bilan_passif' },
  { code: '129',  label: 'Report à nouveau débiteur',                               classe: 1, normalSide: 'debit',  section: 'bilan_passif' },
  { code: '131',  label: 'Résultat net : Bénéfice',                                 classe: 1, normalSide: 'credit', section: 'bilan_passif' },
  { code: '139',  label: 'Résultat net : Perte',                                    classe: 1, normalSide: 'debit',  section: 'bilan_passif' },
  { code: '162',  label: 'Emprunts et dettes auprès des établissements de crédit',  classe: 1, normalSide: 'credit', section: 'bilan_passif' },
  { code: '165',  label: 'Dépôts et cautionnements reçus',                          classe: 1, normalSide: 'credit', section: 'bilan_passif' },

  // Classe 2 — Actif immobilisé
  { code: '213',  label: 'Logiciels et sites internet',                             classe: 2, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '222',  label: 'Terrains nus',                                            classe: 2, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '231',  label: 'Bâtiments industriels, administratifs et commerciaux',    classe: 2, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '241',  label: 'Matériel et outillage industriel et commercial',          classe: 2, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '244',  label: 'Matériel et mobilier de bureau / informatique',           classe: 2, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '245',  label: 'Matériel de transport',                                   classe: 2, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '275',  label: 'Dépôts et cautionnements versés',                         classe: 2, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '284',  label: 'Amortissements du matériel (déduction actif)',            classe: 2, normalSide: 'credit', section: 'bilan_actif' },

  // Classe 3 — Stocks
  { code: '3111', label: 'Stocks de marchandises',                                  classe: 3, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '321',  label: 'Matières premières',                                      classe: 3, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '331',  label: 'Matières consommables',                                   classe: 3, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '361',  label: 'Produits finis',                                          classe: 3, normalSide: 'debit',  section: 'bilan_actif' },

  // Classe 4 — Comptes de tiers
  { code: '4011', label: 'Fournisseurs — Dettes en compte',                         classe: 4, normalSide: 'credit', section: 'bilan_passif' },
  { code: '4081', label: 'Fournisseurs — Factures non parvenues',                   classe: 4, normalSide: 'credit', section: 'bilan_passif' },
  { code: '4091', label: 'Fournisseurs — Avances et acomptes versés',               classe: 4, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '4111', label: 'Clients — Ventes de biens et prestations',                classe: 4, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '4162', label: 'Créances douteuses',                                      classe: 4, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '4191', label: 'Clients — Avances et acomptes reçus / Avoirs',            classe: 4, normalSide: 'credit', section: 'bilan_passif' },
  { code: '421',  label: 'Personnel — Avances et acomptes',                         classe: 4, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '422',  label: 'Personnel — Rémunérations dues',                          classe: 4, normalSide: 'credit', section: 'bilan_passif' },
  { code: '431',  label: 'Sécurité sociale (CNPS)',                                 classe: 4, normalSide: 'credit', section: 'bilan_passif' },
  { code: '441',  label: 'État — Impôt sur les bénéfices',                          classe: 4, normalSide: 'credit', section: 'bilan_passif' },
  { code: '4431', label: 'État — TVA facturée sur ventes',                          classe: 4, normalSide: 'credit', section: 'bilan_passif' },
  { code: '4441', label: 'État — TVA due',                                          classe: 4, normalSide: 'credit', section: 'bilan_passif' },
  { code: '4452', label: 'État — TVA récupérable sur achats',                       classe: 4, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '447',  label: 'État — Impôts retenus à la source (AIRSI / ITS)',         classe: 4, normalSide: 'credit', section: 'bilan_passif' },
  { code: '471',  label: 'Comptes d’attente / Débiteurs et créditeurs divers',      classe: 4, normalSide: 'debit',  section: 'bilan_actif' },

  // Classe 5 — Comptes de trésorerie
  { code: '5211', label: 'Banques locales (Virement, Carte, Chèque)',               classe: 5, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '531',  label: 'Chèques postaux',                                         classe: 5, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '554',  label: 'Instruments de monnaie électronique (Mobile Money)',      classe: 5, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '5711', label: 'Caisse en monnaie nationale (Espèces)',                   classe: 5, normalSide: 'debit',  section: 'bilan_actif' },
  { code: '585',  label: 'Virements de fonds internes',                             classe: 5, normalSide: 'debit',  section: 'bilan_actif' },

  // Classe 6 — Charges des activités ordinaires
  { code: '6011', label: 'Achats de marchandises',                                  classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '6031', label: 'Variations des stocks de marchandises',                   classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '604',  label: 'Achats stockés de matières et fournitures consommables',  classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '6051', label: 'Fournitures non stockables — Eau',                        classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '6052', label: 'Fournitures non stockables — Électricité',                classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '6055', label: 'Fournitures de bureau non stockables',                    classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '611',  label: 'Transports sur achats',                                   classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '612',  label: 'Transports sur ventes',                                   classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '618',  label: 'Autres frais de transport et déplacements',               classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '6222', label: 'Locations de bâtiments et charges locatives',             classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '6242', label: 'Entretien, réparations et maintenance',                   classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '625',  label: 'Primes d’assurance',                                      classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '627',  label: 'Publicité, publications, relations publiques',            classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '6281', label: 'Frais de télécommunications (Téléphone & Internet)',      classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '631',  label: 'Frais bancaires et commissions',                          classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '6324', label: 'Honoraires, prestations et sous-traitance',               classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '641',  label: 'Impôts et taxes directs (Patente, foncier…)',             classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '658',  label: 'Charges diverses de gestion courante',                    classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '661',  label: 'Rémunérations directes versées au personnel',             classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '664',  label: 'Charges sociales (CNPS, prévoyance)',                     classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '671',  label: 'Intérêts des emprunts et frais financiers',               classe: 6, normalSide: 'debit',  section: 'charge' },
  { code: '681',  label: 'Dotations aux amortissements d’exploitation',             classe: 6, normalSide: 'debit',  section: 'charge' },

  // Classe 7 — Produits des activités ordinaires
  { code: '7011', label: 'Ventes de marchandises',                                  classe: 7, normalSide: 'credit', section: 'produit' },
  { code: '7061', label: 'Services vendus et prestations',                          classe: 7, normalSide: 'credit', section: 'produit' },
  { code: '707',  label: 'Produits accessoires',                                    classe: 7, normalSide: 'credit', section: 'produit' },
  { code: '711',  label: 'Subventions d’exploitation',                              classe: 7, normalSide: 'credit', section: 'produit' },
  { code: '758',  label: 'Produits divers de gestion courante',                     classe: 7, normalSide: 'credit', section: 'produit' },
  { code: '771',  label: 'Intérêts de prêts et revenus financiers',                 classe: 7, normalSide: 'credit', section: 'produit' },

  // Classe 8 — Autres charges et produits (HAO)
  { code: '812',  label: 'Valeurs comptables des cessions d’immobilisations',       classe: 8, normalSide: 'debit',  section: 'charge' },
  { code: '822',  label: 'Produits des cessions d’immobilisations',                 classe: 8, normalSide: 'credit', section: 'produit' },
  { code: '831',  label: 'Charges HAO constatées',                                  classe: 8, normalSide: 'debit',  section: 'charge' },
  { code: '841',  label: 'Produits HAO constatés',                                  classe: 8, normalSide: 'credit', section: 'produit' },
  { code: '891',  label: 'Impôts sur les bénéfices de l’exercice (BIC / IMF)',      classe: 8, normalSide: 'debit',  section: 'charge' },
];

export const ACCOUNT_MAP: Record<string, SyscohadaAccount> = Object.fromEntries(
  SYSCOHADA_ACCOUNTS.map(a => [a.code, a]),
);

export function getAccount(code: string): SyscohadaAccount {
  const clean = (code || '').trim();
  if (ACCOUNT_MAP[clean]) return ACCOUNT_MAP[clean];
  const firstDigit = Number(clean.charAt(0));
  const classe = (firstDigit >= 1 && firstDigit <= 8 ? firstDigit : 6) as SyscohadaClass;
  const normalSide: 'debit' | 'credit' =
    classe === 2 || classe === 3 || classe === 5 || classe === 6 ? 'debit' : 'credit';
  const section: SyscohadaAccount['section'] =
    classe === 6 ? 'charge' : classe === 7 ? 'produit' : classe === 1 ? 'bilan_passif' : 'bilan_actif';
  return { code: clean || '471', label: `Compte ${clean || '471'}`, classe, normalSide, section };
}

export function getAccountLabel(code: string): string {
  return getAccount(code).label;
}

/* ── Category & Payment Method Mapping to SYSCOHADA Accounts ── */

export const CHARGE_CATEGORY_ACCOUNTS: Record<string, string> = {
  achats_marchandises: '6011',
  salaires:            '661',
  charges_sociales:    '664',
  loyer:               '6222',
  electricite_eau:     '6052',
  transport:           '618',
  communication:       '6281',
  fournitures:         '6055',
  charges_fiscales:    '641',
  maintenance:         '6242',
  prestataires:        '6324',
  assurance:           '625',
  publicite:           '627',
  frais_bancaires:     '631',
  charges_financieres: '671',
  amortissements:      '681',
  charges_hao:         '831',
  impot_resultat:      '891',
  autres_charges:      '658',
};

export const RECETTE_CATEGORY_ACCOUNTS: Record<string, string> = {
  autre_vente:         '7011',
  prestation_service:  '7061',
  subvention:          '711',
  remboursement:       '758',
  produits_financiers: '771',
  produits_hao:        '841',
  autres_recettes:     '707',
};

export function treasuryAccountForMethod(method: string | null | undefined): {
  account: string;
  journal: JournalCode;
} {
  switch (method) {
    case 'especes':
      return { account: '5711', journal: 'CA' };
    case 'orange_money':
    case 'wave':
    case 'mtn_money':
    case 'moov_money':
      return { account: '554', journal: 'BQ' };
    case 'avoir':
      return { account: '4191', journal: 'OD' };
    case 'carte':
    case 'virement':
    case 'cheque':
    default:
      return { account: '5211', journal: 'BQ' };
  }
}

/* ── Structured Metadata Codec (works even before DB migration is applied) ── */

const OHADA_TAG_RE = /\[OHADA:([A-Z]{2})\|D:([0-9]+)\|C:([0-9]+)\]/;

export function encodeSyscohadaNote(
  notes: string,
  meta: { journal: JournalCode; debitAccount: string; creditAccount: string },
): string {
  const clean = (notes || '').replace(OHADA_TAG_RE, '').trim();
  const tag = `[OHADA:${meta.journal}|D:${meta.debitAccount}|C:${meta.creditAccount}]`;
  return clean ? `${tag} ${clean}` : tag;
}

export function decodeSyscohadaMeta(entry: AccountingEntry): {
  journal: JournalCode;
  debitAccount: string;
  creditAccount: string;
  isCustomDoubleEntry: boolean;
} {
  // 1. Native columns if present
  if (entry.debit_account && entry.credit_account) {
    const j = (['VT', 'AC', 'CA', 'BQ', 'OD'].includes(entry.journal_code ?? '')
      ? entry.journal_code
      : 'OD') as JournalCode;
    return {
      journal: j,
      debitAccount: entry.debit_account,
      creditAccount: entry.credit_account,
      isCustomDoubleEntry: true,
    };
  }

  // 2. Structured tag in notes
  const m = (entry.notes || '').match(OHADA_TAG_RE);
  if (m) {
    const j = (['VT', 'AC', 'CA', 'BQ', 'OD'].includes(m[1]) ? m[1] : 'OD') as JournalCode;
    return {
      journal: j,
      debitAccount: m[2],
      creditAccount: m[3],
      isCustomDoubleEntry: true,
    };
  }

  // 3. Automatic derivation from legacy charge / recette category & payment method
  const treso = treasuryAccountForMethod(entry.payment_method);
  if (entry.type === 'charge') {
    const chargeAcc = CHARGE_CATEGORY_ACCOUNTS[entry.category] ?? '658';
    return {
      journal: entry.source === 'caisse' ? 'CA' : treso.journal,
      debitAccount: chargeAcc,
      creditAccount: entry.source === 'caisse' ? '5711' : treso.account,
      isCustomDoubleEntry: false,
    };
  }

  const prodAcc = RECETTE_CATEGORY_ACCOUNTS[entry.category] ?? '707';
  return {
    journal: treso.journal,
    debitAccount: treso.account,
    creditAccount: prodAcc,
    isCustomDoubleEntry: false,
  };
}

export function cleanDisplayNotes(notes: string | null | undefined): string {
  return (notes || '').replace(OHADA_TAG_RE, '').trim();
}

/* ── Quick Double-Entry Presets for OHADA Users ── */

export interface SyscohadaTemplate {
  id: string;
  label: string;
  journal: JournalCode;
  debitAccount: string;
  creditAccount: string;
  defaultDescription: string;
}

export const SYSCOHADA_TEMPLATES: SyscohadaTemplate[] = [
  { id: 'capital',     label: 'Apport en capital (Banque / Capital)',      journal: 'BQ', debitAccount: '5211', creditAccount: '101',  defaultDescription: 'Apport en capital social' },
  { id: 'stock_init',  label: 'Stock initial de marchandises',             journal: 'OD', debitAccount: '3111', creditAccount: '101',  defaultDescription: 'Constatation du stock initial' },
  { id: 'materiel',    label: 'Acquisition matériel / mobilier',           journal: 'BQ', debitAccount: '244',  creditAccount: '5211', defaultDescription: 'Acquisition matériel informatique / mobilier' },
  { id: 'virement_cb', label: 'Versement Caisse vers Banque',              journal: 'OD', debitAccount: '5211', creditAccount: '5711', defaultDescription: 'Versement espèces en banque' },
  { id: 'retrait_bc',  label: 'Retrait Banque vers Caisse',                journal: 'OD', debitAccount: '5711', creditAccount: '5211', defaultDescription: 'Approvisionnement caisse par retrait banque' },
  { id: 'momo_bq',     label: 'Reversement Mobile Money vers Banque',      journal: 'OD', debitAccount: '5211', creditAccount: '554',  defaultDescription: 'Reversement solde Mobile Money en banque' },
  { id: 'tva_pay',     label: 'Règlement TVA à l’État',                    journal: 'BQ', debitAccount: '4431', creditAccount: '5211', defaultDescription: 'Règlement TVA mensuelle DGI' },
  { id: 'amort',       label: 'Dotation aux amortissements',               journal: 'OD', debitAccount: '681',  creditAccount: '284',  defaultDescription: 'Dotation aux amortissements du matériel' },
  { id: 'emprunt',     label: 'Encaissement emprunt bancaire',             journal: 'BQ', debitAccount: '5211', creditAccount: '162',  defaultDescription: 'Déblocage prêt bancaire' },
  { id: 'impot_bic',   label: 'Impôt sur les bénéfices (BIC / IMF)',       journal: 'OD', debitAccount: '891',  creditAccount: '441',  defaultDescription: 'Constatation impôt sur le résultat' },
];

/* ═══════════════════════════════════════════════════════════════════════
   DOUBLE-ENTRY JOURNAL ENGINE
   ═══════════════════════════════════════════════════════════════════════ */

export interface JournalLine {
  account: string;
  accountLabel: string;
  label: string;
  debit: number;
  credit: number;
}

export interface JournalEntry {
  id: string;
  date: string; // YYYY-MM-DD
  journal: JournalCode;
  piece: string;
  label: string;
  source: 'pos' | 'invoice' | 'payment' | 'delivery_note' | 'supplier_payment' | 'manual' | 'caisse' | 'stock';
  sourceEntryId?: string; // editable/deletable if from accounting_entries
  lines: JournalLine[];
}

export interface RawSyscohadaDataset {
  posSales: {
    id: string;
    sale_number: string;
    created_at: string;
    total: number;
    tax_amount: number;
    customer_name?: string | null;
    items: { quantity: number; unit_cost: number }[];
    payments: { method: string; amount: number; reference?: string | null }[];
  }[];
  invoices: {
    id: string;
    invoice_number: string;
    date: string;
    status: string;
    total: number;
    tax_amount: number;
    airsi_amount: number;
    is_credit_note: boolean;
    customer_name?: string | null;
    items: { quantity: number; unit_cost: number }[];
  }[];
  payments: {
    id: string;
    payment_date: string;
    amount: number;
    method: string;
    notes: string;
    invoice_number?: string | null;
    customer_name?: string | null;
  }[];
  deliveryNotes: {
    id: string;
    note_number: string;
    note_date: string;
    total_amount: number;
    supplier_name?: string | null;
  }[];
  supplierPayments: {
    id: string;
    payment_date: string;
    amount: number;
    method: string;
    notes: string;
    note_number?: string | null;
    supplier_name?: string | null;
  }[];
  accountingEntries: AccountingEntry[];
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function makeLine(account: string, label: string, debit: number, credit: number): JournalLine {
  return {
    account,
    accountLabel: getAccountLabel(account),
    label,
    debit: round2(debit),
    credit: round2(credit),
  };
}

/**
 * Generates the complete, balanced SYSCOHADA double-entry ledger from all
 * commercial and manual transactions in Stocklite.
 */
export function buildSyscohadaLedger(dataset: RawSyscohadaDataset): JournalEntry[] {
  const entries: JournalEntry[] = [];

  // 1. Ventes Caisse (POS) — Journal VT + Règlements CA/BQ + Sortie stock OD
  for (const sale of dataset.posSales) {
    const date = (sale.created_at || '').slice(0, 10);
    if (!date) continue;
    const total = round2(sale.total);
    if (total <= 0) continue;

    const tax = Math.min(round2(sale.tax_amount), total);
    const ht = round2(total - tax);
    const clientLabel = sale.customer_name ? `Client ${sale.customer_name}` : 'Vente comptoir';

    const vtLines: JournalLine[] = [
      makeLine('4111', `${sale.sale_number} — ${clientLabel}`, total, 0),
      makeLine('7011', `Vente marchandises ${sale.sale_number}`, 0, ht),
    ];
    if (tax > 0) {
      vtLines.push(makeLine('4431', `TVA collectée ${sale.sale_number}`, 0, tax));
    }

    entries.push({
      id: `pos-vt-${sale.id}`,
      date,
      journal: 'VT',
      piece: sale.sale_number,
      label: `Vente caisse ${sale.sale_number} (${clientLabel})`,
      source: 'pos',
      lines: vtLines,
    });

    // Encaissement POS (cap at sale total so change given back doesn't distort 4111)
    let remainingToSettle = total;
    if (sale.payments.length > 0) {
      for (let i = 0; i < sale.payments.length; i++) {
        const p = sale.payments[i];
        const amt = round2(Math.min(Math.max(0, p.amount), remainingToSettle));
        if (amt <= 0) continue;
        remainingToSettle = round2(remainingToSettle - amt);
        const treso = treasuryAccountForMethod(p.method);
        entries.push({
          id: `pos-pay-${sale.id}-${i}`,
          date,
          journal: treso.journal,
          piece: sale.sale_number,
          label: `Encaissement ${sale.sale_number} (${p.method})`,
          source: 'pos',
          lines: [
            makeLine(treso.account, `Encaissement ${sale.sale_number}`, amt, 0),
            makeLine('4111', `Règlement comptoir ${sale.sale_number}`, 0, amt),
          ],
        });
      }
    } else {
      entries.push({
        id: `pos-pay-${sale.id}-default`,
        date,
        journal: 'CA',
        piece: sale.sale_number,
        label: `Encaissement espèces ${sale.sale_number}`,
        source: 'pos',
        lines: [
          makeLine('5711', `Encaissement ${sale.sale_number}`, total, 0),
          makeLine('4111', `Règlement comptoir ${sale.sale_number}`, 0, total),
        ],
      });
    }

    // Inventaire permanent — Sortie de stock (Coût d'achat des marchandises vendues)
    const saleCogs = round2(
      sale.items.reduce((s, it) => s + (Number(it.unit_cost) || 0) * (Number(it.quantity) || 0), 0),
    );
    if (saleCogs > 0) {
      entries.push({
        id: `pos-stk-${sale.id}`,
        date,
        journal: 'OD',
        piece: sale.sale_number,
        label: `Sortie de stock sur vente ${sale.sale_number}`,
        source: 'stock',
        lines: [
          makeLine('6031', `Coût d'achat marchandises vendues ${sale.sale_number}`, saleCogs, 0),
          makeLine('3111', `Sortie stock marchandises ${sale.sale_number}`, 0, saleCogs),
        ],
      });
    }
  }

  // 2. Factures clients & Avoirs — Journal VT + Sortie stock OD
  for (const inv of dataset.invoices) {
    if (inv.status === 'brouillon' || inv.status === 'annulee') continue;
    const date = (inv.date || '').slice(0, 10);
    if (!date) continue;

    const absTotal = round2(Math.abs(inv.total));
    if (absTotal <= 0) continue;

    const absTax = Math.min(round2(Math.abs(inv.tax_amount)), absTotal);
    const absAirsi = Math.min(round2(Math.abs(inv.airsi_amount)), round2(absTotal - absTax));
    const absHt = round2(absTotal - absTax - absAirsi);
    const cust = inv.customer_name || 'Client';

    if (inv.is_credit_note) {
      const lines: JournalLine[] = [];
      if (absHt > 0) lines.push(makeLine('7011', `Avoir client ${inv.invoice_number}`, absHt, 0));
      if (absTax > 0) lines.push(makeLine('4431', `TVA sur avoir ${inv.invoice_number}`, absTax, 0));
      if (absAirsi > 0) lines.push(makeLine('447', `AIRSI sur avoir ${inv.invoice_number}`, absAirsi, 0));
      lines.push(makeLine('4111', `Avoir ${inv.invoice_number} — ${cust}`, 0, absTotal));

      entries.push({
        id: `inv-cn-${inv.id}`,
        date,
        journal: 'VT',
        piece: inv.invoice_number,
        label: `Facture d’avoir ${inv.invoice_number} — ${cust}`,
        source: 'invoice',
        lines,
      });
    } else {
      const lines: JournalLine[] = [
        makeLine('4111', `Facture ${inv.invoice_number} — ${cust}`, absTotal, 0),
      ];
      if (absHt > 0) lines.push(makeLine('7011', `Vente marchandises ${inv.invoice_number}`, 0, absHt));
      if (absTax > 0) lines.push(makeLine('4431', `TVA facturée ${inv.invoice_number}`, 0, absTax));
      if (absAirsi > 0) lines.push(makeLine('447', `AIRSI collecté ${inv.invoice_number}`, 0, absAirsi));

      entries.push({
        id: `inv-vt-${inv.id}`,
        date,
        journal: 'VT',
        piece: inv.invoice_number,
        label: `Facture vente ${inv.invoice_number} — ${cust}`,
        source: 'invoice',
        lines,
      });

      const invCogs = round2(
        inv.items.reduce((s, it) => s + (Number(it.unit_cost) || 0) * (Number(it.quantity) || 0), 0),
      );
      if (invCogs > 0) {
        entries.push({
          id: `inv-stk-${inv.id}`,
          date,
          journal: 'OD',
          piece: inv.invoice_number,
          label: `Sortie de stock sur facture ${inv.invoice_number}`,
          source: 'stock',
          lines: [
            makeLine('6031', `Coût d'achat marchandises vendues ${inv.invoice_number}`, invCogs, 0),
            makeLine('3111', `Sortie stock marchandises ${inv.invoice_number}`, 0, invCogs),
          ],
        });
      }
    }
  }

  // 3. Règlements clients — Journaux CA / BQ
  for (const pay of dataset.payments) {
    const date = (pay.payment_date || '').slice(0, 10);
    const amt = round2(pay.amount);
    if (!date || amt <= 0) continue;

    const treso = treasuryAccountForMethod(pay.method);
    const piece = pay.invoice_number || `REG-${pay.id.slice(0, 6).toUpperCase()}`;
    const label = `Règlement client${pay.customer_name ? ` ${pay.customer_name}` : ''}${pay.invoice_number ? ` (${pay.invoice_number})` : ''}`;

    entries.push({
      id: `cust-pay-${pay.id}`,
      date,
      journal: treso.journal,
      piece,
      label,
      source: 'payment',
      lines: [
        makeLine(treso.account, label, amt, 0),
        makeLine('4111', label, 0, amt),
      ],
    });
  }

  // 4. Approvisionnements / Bons de livraison validés — Journal AC + Entrée stock OD
  for (const dn of dataset.deliveryNotes) {
    const date = (dn.note_date || '').slice(0, 10);
    const amt = round2(dn.total_amount);
    if (!date || amt <= 0) continue;

    const sup = dn.supplier_name || 'Fournisseur';
    entries.push({
      id: `dn-ac-${dn.id}`,
      date,
      journal: 'AC',
      piece: dn.note_number,
      label: `Achat marchandises ${dn.note_number} — ${sup}`,
      source: 'delivery_note',
      lines: [
        makeLine('6011', `Achats marchandises ${dn.note_number} (${sup})`, amt, 0),
        makeLine('4011', `Fournisseur ${sup} (${dn.note_number})`, 0, amt),
      ],
    });

    // Mise en stock (Inventaire permanent)
    entries.push({
      id: `dn-stk-${dn.id}`,
      date,
      journal: 'OD',
      piece: dn.note_number,
      label: `Entrée en stock ${dn.note_number} — ${sup}`,
      source: 'stock',
      lines: [
        makeLine('3111', `Entrée stock marchandises ${dn.note_number}`, amt, 0),
        makeLine('6031', `Variation de stock (entrée ${dn.note_number})`, 0, amt),
      ],
    });
  }

  // 5. Règlements fournisseurs — Journaux CA / BQ
  for (const sp of dataset.supplierPayments) {
    const date = (sp.payment_date || '').slice(0, 10);
    const amt = round2(sp.amount);
    if (!date || amt <= 0) continue;

    const treso = treasuryAccountForMethod(sp.method);
    const piece = sp.note_number || `RF-${sp.id.slice(0, 6).toUpperCase()}`;
    const label = `Règlement fournisseur${sp.supplier_name ? ` ${sp.supplier_name}` : ''}${sp.note_number ? ` (${sp.note_number})` : ''}`;

    entries.push({
      id: `sup-pay-${sp.id}`,
      date,
      journal: treso.journal,
      piece,
      label,
      source: 'supplier_payment',
      lines: [
        makeLine('4011', label, amt, 0),
        makeLine(treso.account, label, 0, amt),
      ],
    });
  }

  // 6. Écritures manuelles & Dépenses de caisse (accounting_entries)
  for (const ae of dataset.accountingEntries) {
    const date = (ae.date || '').slice(0, 10);
    const amt = round2(ae.amount);
    if (!date || amt <= 0) continue;

    // Avoid double-counting manual 'achats_marchandises' if tracked as legacy non-custom entry?
    // Keep it in the double-entry journal so every accounting_entry is auditable!
    const meta = decodeSyscohadaMeta(ae);
    const piece = ae.piece_number || ae.reference || `EC-${ae.id.slice(0, 6).toUpperCase()}`;
    const desc = ae.description || getAccountLabel(meta.debitAccount);

    entries.push({
      id: `ae-${ae.id}`,
      date,
      journal: meta.journal,
      piece,
      label: desc,
      source: ae.source === 'caisse' ? 'caisse' : 'manual',
      sourceEntryId: ae.id,
      lines: [
        makeLine(meta.debitAccount, desc, amt, 0),
        makeLine(meta.creditAccount, desc, 0, amt),
      ],
    });
  }

  // Sort chronologically (oldest to newest for accounting books, tie-break by id)
  entries.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return entries;
}

/* ═══════════════════════════════════════════════════════════════════════
   BALANCE GÉNÉRALE À 6 COLONNES (SYSCOHADA)
   ═══════════════════════════════════════════════════════════════════════ */

export interface TrialBalanceRow {
  account: string;
  label: string;
  classe: SyscohadaClass;
  openDebit: number;
  openCredit: number;
  periodDebit: number;
  periodCredit: number;
  closeDebit: number;
  closeCredit: number;
}

export interface TrialBalanceResult {
  rows: TrialBalanceRow[];
  totals: {
    openDebit: number;
    openCredit: number;
    periodDebit: number;
    periodCredit: number;
    closeDebit: number;
    closeCredit: number;
  };
  isBalanced: boolean;
}

export function computeTrialBalance(
  entries: JournalEntry[],
  periodStart: string,
  periodEnd: string,
): TrialBalanceResult {
  const accMap = new Map<string, { openD: number; openC: number; perD: number; perC: number }>();

  for (const entry of entries) {
    if (entry.date > periodEnd) continue;
    const isBefore = entry.date < periodStart;
    for (const line of entry.lines) {
      const cur = accMap.get(line.account) ?? { openD: 0, openC: 0, perD: 0, perC: 0 };
      if (isBefore) {
        cur.openD += line.debit;
        cur.openC += line.credit;
      } else {
        cur.perD += line.debit;
        cur.perC += line.credit;
      }
      accMap.set(line.account, cur);
    }
  }

  const rows: TrialBalanceRow[] = [];
  let sumOpenD = 0;
  let sumOpenC = 0;
  let sumPerD = 0;
  let sumPerC = 0;
  let sumCloseD = 0;
  let sumCloseC = 0;

  for (const [code, v] of accMap.entries()) {
    const openNet = round2(v.openD - v.openC);
    const openDebit = openNet > 0 ? openNet : 0;
    const openCredit = openNet < 0 ? Math.abs(openNet) : 0;

    const periodDebit = round2(v.perD);
    const periodCredit = round2(v.perC);

    const closeNet = round2(openNet + periodDebit - periodCredit);
    const closeDebit = closeNet > 0 ? closeNet : 0;
    const closeCredit = closeNet < 0 ? Math.abs(closeNet) : 0;

    if (openDebit === 0 && openCredit === 0 && periodDebit === 0 && periodCredit === 0) continue;

    const meta = getAccount(code);
    rows.push({
      account: code,
      label: meta.label,
      classe: meta.classe,
      openDebit,
      openCredit,
      periodDebit,
      periodCredit,
      closeDebit,
      closeCredit,
    });

    sumOpenD = round2(sumOpenD + openDebit);
    sumOpenC = round2(sumOpenC + openCredit);
    sumPerD = round2(sumPerD + periodDebit);
    sumPerC = round2(sumPerC + periodCredit);
    sumCloseD = round2(sumCloseD + closeDebit);
    sumCloseC = round2(sumCloseC + closeCredit);
  }

  rows.sort((a, b) => a.account.localeCompare(b.account, 'fr', { numeric: true }));

  const isBalanced =
    Math.abs(sumOpenD - sumOpenC) < 1 &&
    Math.abs(sumPerD - sumPerC) < 1 &&
    Math.abs(sumCloseD - sumCloseC) < 1;

  return {
    rows,
    totals: {
      openDebit: sumOpenD,
      openCredit: sumOpenC,
      periodDebit: sumPerD,
      periodCredit: sumPerC,
      closeDebit: sumCloseD,
      closeCredit: sumCloseC,
    },
    isBalanced,
  };
}

/* ═══════════════════════════════════════════════════════════════════════
   GRAND LIVRE GÉNÉRAL (PAR COMPTE)
   ═══════════════════════════════════════════════════════════════════════ */

export interface LedgerMovement {
  entryId: string;
  date: string;
  journal: JournalCode;
  piece: string;
  label: string;
  debit: number;
  credit: number;
  runningBalance: number; // Debit - Credit
}

export interface GeneralLedgerAccount {
  account: string;
  label: string;
  classe: SyscohadaClass;
  openingBalance: number; // Debit - Credit before periodStart
  totalDebit: number;
  totalCredit: number;
  closingBalance: number; // Debit - Credit at periodEnd
  movements: LedgerMovement[];
}

export function computeGeneralLedger(
  entries: JournalEntry[],
  periodStart: string,
  periodEnd: string,
): GeneralLedgerAccount[] {
  const openMap = new Map<string, number>();
  const movMap = new Map<string, LedgerMovement[]>();

  for (const entry of entries) {
    if (entry.date > periodEnd) continue;
    const isBefore = entry.date < periodStart;
    for (const line of entry.lines) {
      if (isBefore) {
        openMap.set(line.account, round2((openMap.get(line.account) ?? 0) + line.debit - line.credit));
      } else {
        const list = movMap.get(line.account) ?? [];
        list.push({
          entryId: entry.id,
          date: entry.date,
          journal: entry.journal,
          piece: entry.piece,
          label: line.label || entry.label,
          debit: line.debit,
          credit: line.credit,
          runningBalance: 0,
        });
        movMap.set(line.account, list);
      }
    }
  }

  const allCodes = new Set<string>([...openMap.keys(), ...movMap.keys()]);
  const accounts: GeneralLedgerAccount[] = [];

  for (const code of allCodes) {
    const opening = round2(openMap.get(code) ?? 0);
    const movs = movMap.get(code) ?? [];
    if (opening === 0 && movs.length === 0) continue;

    let running = opening;
    let totD = 0;
    let totC = 0;
    const enrichedMovs = movs.map(m => {
      running = round2(running + m.debit - m.credit);
      totD = round2(totD + m.debit);
      totC = round2(totC + m.credit);
      return { ...m, runningBalance: running };
    });

    const meta = getAccount(code);
    accounts.push({
      account: code,
      label: meta.label,
      classe: meta.classe,
      openingBalance: opening,
      totalDebit: totD,
      totalCredit: totC,
      closingBalance: running,
      movements: enrichedMovs,
    });
  }

  accounts.sort((a, b) => a.account.localeCompare(b.account, 'fr', { numeric: true }));
  return accounts;
}

/* ═══════════════════════════════════════════════════════════════════════
   COMPTE DE RÉSULTAT — SYSCOHADA RÉVISÉ (SYSTÈME NORMAL — SIG TA → XI)
   ═══════════════════════════════════════════════════════════════════════ */

export interface IncomeStatementLine {
  ref: string;
  label: string;
  accounts: string;
  sign: '+' | '-' | '±' | '=';
  amount: number;
  isSubtotal?: boolean;
  isFinal?: boolean;
}

export interface SyscohadaIncomeStatement {
  lines: IncomeStatementLine[];
  margeCommerciale: number;   // XA
  chiffreAffaires: number;    // XB
  valeurAjoutee: number;      // XC
  ebe: number;                // XD
  resultatExploitation: number; // XE
  resultatFinancier: number;  // XF
  rao: number;                // XG
  resultatHao: number;        // XH
  impotResultat: number;      // RS
  resultatNet: number;        // XI
  totalProduits: number;
  totalCharges: number;
}

export function computeSyscohadaIncomeStatement(
  entries: JournalEntry[],
  periodStart: string,
  periodEnd: string,
): SyscohadaIncomeStatement {
  // Net per account within [periodStart, periodEnd]
  // For products (class 7, 82, 84): Credit - Debit
  // For charges (class 6, 81, 83, 89): Debit - Credit
  const debitMinusCredit = new Map<string, number>();

  for (const entry of entries) {
    if (entry.date < periodStart || entry.date > periodEnd) continue;
    for (const line of entry.lines) {
      debitMinusCredit.set(
        line.account,
        round2((debitMinusCredit.get(line.account) ?? 0) + line.debit - line.credit),
      );
    }
  }

  const sumChargePrefixes = (prefixes: string[]): number => {
    let total = 0;
    for (const [acc, net] of debitMinusCredit.entries()) {
      if (prefixes.some(p => acc.startsWith(p))) total += net;
    }
    return round2(total);
  };

  const sumProductPrefixes = (prefixes: string[]): number => {
    let total = 0;
    for (const [acc, net] of debitMinusCredit.entries()) {
      if (prefixes.some(p => acc.startsWith(p))) total += -net;
    }
    return round2(total);
  };

  // Activité commerciale
  const TA = sumProductPrefixes(['701']);                    // Ventes de marchandises
  const RA = sumChargePrefixes(['601']);                     // Achats de marchandises
  const RB = sumChargePrefixes(['6031']);                    // Variation de stocks de marchandises (D-C: >0 déstockage / charge, <0 stockage / produit)
  const XA = round2(TA - RA - RB);                           // MARGE COMMERCIALE

  // Chiffre d'affaires & Valeur ajoutée
  const TC = sumProductPrefixes(['706']);                    // Travaux, services vendus
  const TD = sumProductPrefixes(['707']);                    // Produits accessoires
  const XB = round2(TA + TC + TD);                           // CHIFFRE D'AFFAIRES
  const TF = sumProductPrefixes(['71']);                     // Subventions d'exploitation
  const TG = sumProductPrefixes(['75']);                     // Autres produits

  const RC = sumChargePrefixes(['602', '604', '605', '608']); // Achats fournitures & matières
  const RF = sumChargePrefixes(['61']);                      // Transports
  const RG = sumChargePrefixes(['62', '63']);                // Services extérieurs
  const RH = sumChargePrefixes(['64']);                      // Impôts et taxes
  const RI = sumChargePrefixes(['65']);                      // Autres charges

  const XC = round2(XA + TC + TD + TF + TG - RC - RF - RG - RH - RI); // VALEUR AJOUTÉE

  // EBE & Résultat d'exploitation
  const RK = sumChargePrefixes(['66']);                      // Charges de personnel
  const XD = round2(XC - RK);                                // EXCÉDENT BRUT D'EXPLOITATION (EBE)
  const RL = sumChargePrefixes(['681', '691']);              // Dotations aux amortissements & provisions
  const XE = round2(XD - RL);                                // RÉSULTAT D'EXPLOITATION

  // Financier & RAO
  const TK = sumProductPrefixes(['77']);                     // Revenus financiers
  const RM = sumChargePrefixes(['67']);                      // Frais financiers
  const XF = round2(TK - RM);                                // RÉSULTAT FINANCIER
  const XG = round2(XE + XF);                                // RÉSULTAT DES ACTIVITÉS ORDINAIRES (RAO)

  // HAO & Impôt sur le résultat
  const TN = sumProductPrefixes(['82', '84', '86', '88']);   // Produits HAO
  const RO = sumChargePrefixes(['81', '83', '85']);          // Charges HAO
  const XH = round2(TN - RO);                                // RÉSULTAT HAO
  const RS = sumChargePrefixes(['89']);                      // Impôts sur le résultat
  const XI = round2(XG + XH - RS);                           // RÉSULTAT NET

  const totalProduits = round2(TA + TC + TD + TF + TG + TK + TN + (RB < 0 ? Math.abs(RB) : 0));
  const totalCharges = round2(RA + (RB > 0 ? RB : 0) + RC + RF + RG + RH + RI + RK + RL + RM + RO + RS);

  const lines: IncomeStatementLine[] = [
    { ref: 'TA', label: 'Ventes de marchandises',                            accounts: '701',          sign: '+', amount: TA },
    { ref: 'RA', label: 'Achats de marchandises',                            accounts: '601',          sign: '-', amount: RA },
    { ref: 'RB', label: 'Variation de stocks de marchandises',               accounts: '6031',         sign: '±', amount: RB },
    { ref: 'XA', label: 'MARGE COMMERCIALE (TA − RA − RB)',                  accounts: '',             sign: '=', amount: XA, isSubtotal: true },

    { ref: 'TC', label: 'Travaux, services vendus',                          accounts: '706',          sign: '+', amount: TC },
    { ref: 'TD', label: 'Produits accessoires',                              accounts: '707',          sign: '+', amount: TD },
    { ref: 'XB', label: 'CHIFFRE D’AFFAIRES (TA + TC + TD)',                 accounts: '70',           sign: '=', amount: XB, isSubtotal: true },

    { ref: 'TF', label: 'Subventions d’exploitation',                        accounts: '71',           sign: '+', amount: TF },
    { ref: 'TG', label: 'Autres produits de gestion courante',               accounts: '75',           sign: '+', amount: TG },
    { ref: 'RC', label: 'Autres achats (Eau, Électricité, Fournitures)',     accounts: '604, 605',     sign: '-', amount: RC },
    { ref: 'RF', label: 'Transports',                                        accounts: '61',           sign: '-', amount: RF },
    { ref: 'RG', label: 'Services extérieurs (Loyers, Entretien, Télécom, Honoraires)', accounts: '62, 63', sign: '-', amount: RG },
    { ref: 'RH', label: 'Impôts et taxes',                                   accounts: '64',           sign: '-', amount: RH },
    { ref: 'RI', label: 'Autres charges',                                    accounts: '65',           sign: '-', amount: RI },
    { ref: 'XC', label: 'VALEUR AJOUTÉE (VA)',                               accounts: '',             sign: '=', amount: XC, isSubtotal: true },

    { ref: 'RK', label: 'Charges de personnel (Salaires & charges sociales)', accounts: '66',          sign: '-', amount: RK },
    { ref: 'XD', label: 'EXCÉDENT BRUT D’EXPLOITATION (EBE)',                accounts: '',             sign: '=', amount: XD, isSubtotal: true },

    { ref: 'RL', label: 'Dotations aux amortissements et provisions',        accounts: '681',          sign: '-', amount: RL },
    { ref: 'XE', label: 'RÉSULTAT D’EXPLOITATION',                           accounts: '',             sign: '=', amount: XE, isSubtotal: true },

    { ref: 'TK', label: 'Revenus financiers et assimilés',                   accounts: '77',           sign: '+', amount: TK },
    { ref: 'RM', label: 'Frais financiers et charges assimilées',            accounts: '67',           sign: '-', amount: RM },
    { ref: 'XF', label: 'RÉSULTAT FINANCIER',                                accounts: '',             sign: '=', amount: XF, isSubtotal: true },
    { ref: 'XG', label: 'RÉSULTAT DES ACTIVITÉS ORDINAIRES (RAO)',           accounts: '',             sign: '=', amount: XG, isSubtotal: true },

    { ref: 'TN', label: 'Produits Hors Activités Ordinaires (HAO)',          accounts: '82, 84',       sign: '+', amount: TN },
    { ref: 'RO', label: 'Charges Hors Activités Ordinaires (HAO)',           accounts: '81, 83',       sign: '-', amount: RO },
    { ref: 'XH', label: 'RÉSULTAT HORS ACTIVITÉS ORDINAIRES (HAO)',          accounts: '',             sign: '=', amount: XH, isSubtotal: true },
    { ref: 'RS', label: 'Impôts sur le résultat',                            accounts: '89',           sign: '-', amount: RS },
    { ref: 'XI', label: 'RÉSULTAT NET DE LA PÉRIODE',                        accounts: '131 / 139',    sign: '=', amount: XI, isFinal: true },
  ];

  return {
    lines,
    margeCommerciale: XA,
    chiffreAffaires: XB,
    valeurAjoutee: XC,
    ebe: XD,
    resultatExploitation: XE,
    resultatFinancier: XF,
    rao: XG,
    resultatHao: XH,
    impotResultat: RS,
    resultatNet: XI,
    totalProduits,
    totalCharges,
  };
}

/* ═══════════════════════════════════════════════════════════════════════
   BILAN SYSCOHADA RÉVISÉ — ACTIF / PASSIF (AU periodEnd)
   ═══════════════════════════════════════════════════════════════════════ */

export interface BalanceSheetLine {
  ref: string;
  label: string;
  accounts: string;
  brut?: number;
  amort?: number;
  net: number;
  isSubtotal?: boolean;
  isTotal?: boolean;
}

export interface SyscohadaBalanceSheet {
  actif: BalanceSheetLine[];
  passif: BalanceSheetLine[];
  totalActif: number;
  totalPassif: number;
  isBalanced: boolean;
  tresorerieNette: number;
  caisseBalance: number;
  banqueBalance: number;
  mobileMoneyBalance: number;
  creancesClients: number;
  dettesFournisseurs: number;
}

/**
 * Computes the official SYSCOHADA Balance Sheet (Actif / Passif) cumulatively
 * up to `periodEnd`. Because every posted entry is balanced (Sum Débit = Sum Crédit),
 * Total Actif === Total Passif holds strictly.
 */
export function computeSyscohadaBalanceSheet(
  entries: JournalEntry[],
  periodEnd: string,
): SyscohadaBalanceSheet {
  const netByAccount = new Map<string, number>(); // Débit - Crédit cumulatif

  for (const entry of entries) {
    if (entry.date > periodEnd) continue;
    for (const line of entry.lines) {
      netByAccount.set(
        line.account,
        round2((netByAccount.get(line.account) ?? 0) + line.debit - line.credit),
      );
    }
  }

  const sumNet = (predicate: (acc: string) => boolean): number => {
    let s = 0;
    for (const [acc, val] of netByAccount.entries()) {
      if (predicate(acc)) s += val;
    }
    return round2(s);
  };

  // Cumulative Net Income (all classes 6, 7, 8 up to periodEnd): Credit - Debit
  const cumulativeResult = round2(
    -sumNet(acc => acc.startsWith('6') || acc.startsWith('7') || acc.startsWith('8')),
  );

  // ── ACTIF IMMOBILISÉ (Classe 2) ──
  const immobIncorp = sumNet(acc => acc.startsWith('21'));
  const immobCorpBrut = sumNet(acc => acc.startsWith('22') || acc.startsWith('23') || acc.startsWith('24'));
  const amortissements = round2(-sumNet(acc => acc.startsWith('28'))); // normally positive credit
  const immobCorpNet = round2(immobCorpBrut - amortissements);
  const immobFin = sumNet(acc => acc.startsWith('26') || acc.startsWith('27'));
  const totalActifImmob = round2(immobIncorp + immobCorpNet + immobFin);

  // ── ACTIF CIRCULANT (Classes 3 & 4 débiteurs) ──
  const stocks = sumNet(acc => acc.startsWith('3'));
  const net411 = sumNet(acc => acc.startsWith('411') || acc.startsWith('416'));
  const creancesClients = net411 > 0 ? net411 : 0;
  const avancesClientsExtra = net411 < 0 ? Math.abs(net411) : 0;

  const netFournAvances = sumNet(acc => acc.startsWith('409'));
  const net401 = sumNet(acc => acc.startsWith('401') || acc.startsWith('408'));
  const fournDebiteur = net401 > 0 ? net401 : 0;
  const dettesFournisseurs = net401 < 0 ? Math.abs(net401) : 0;

  const tvaRecup = sumNet(acc => acc.startsWith('445'));
  const autresCreances = round2(
    (netFournAvances > 0 ? netFournAvances : 0) +
    fournDebiteur +
    (tvaRecup > 0 ? tvaRecup : 0) +
    Math.max(0, sumNet(acc => acc.startsWith('421') || acc.startsWith('47'))),
  );
  const totalActifCirculant = round2(stocks + creancesClients + autresCreances);

  // ── TRÉSORERIE (Classe 5) ──
  const banqueNet = sumNet(acc => acc.startsWith('52') || acc.startsWith('53'));
  const momoNet = sumNet(acc => acc.startsWith('55'));
  const caisseNet = sumNet(acc => acc.startsWith('57') || acc.startsWith('58'));

  const banqueActif = banqueNet > 0 ? banqueNet : 0;
  const banquePassif = banqueNet < 0 ? Math.abs(banqueNet) : 0;
  const momoActif = momoNet > 0 ? momoNet : 0;
  const momoPassif = momoNet < 0 ? Math.abs(momoNet) : 0;
  const caisseActif = caisseNet > 0 ? caisseNet : 0;
  const caissePassif = caisseNet < 0 ? Math.abs(caisseNet) : 0;

  const totalTresoActif = round2(banqueActif + momoActif + caisseActif);
  const totalTresoPassif = round2(banquePassif + momoPassif + caissePassif);

  const totalActif = round2(totalActifImmob + totalActifCirculant + totalTresoActif);

  // ── PASSIF : CAPITAUX PROPRES (Classe 10-13 + Résultat) ──
  const capital = round2(-sumNet(acc => acc.startsWith('10')));
  const reserves = round2(-sumNet(acc => acc.startsWith('11')));
  const reportANouveau = round2(-sumNet(acc => acc.startsWith('12')));
  const resultatBilan = round2(-sumNet(acc => acc.startsWith('13')) + cumulativeResult);
  const totalCapitauxPropres = round2(capital + reserves + reportANouveau + resultatBilan);

  // ── DETTES FINANCIÈRES (Classe 16-19) ──
  const dettesFin = round2(-sumNet(acc => acc.startsWith('16') || acc.startsWith('17') || acc.startsWith('18') || acc.startsWith('19')));
  const totalRessourcesStables = round2(totalCapitauxPropres + dettesFin);

  // ── PASSIF CIRCULANT (Classe 4 créditeurs) ──
  const clientsAvances = round2(-sumNet(acc => acc.startsWith('419')) + avancesClientsExtra);
  const dettesFiscalesSociales = round2(
    -sumNet(acc => acc.startsWith('422') || acc.startsWith('43') || acc.startsWith('441') || acc.startsWith('443') || acc.startsWith('444') || acc.startsWith('447')) +
    (tvaRecup < 0 ? Math.abs(tvaRecup) : 0),
  );
  const autresDettesCirc = round2(
    (netFournAvances < 0 ? Math.abs(netFournAvances) : 0) +
    Math.max(0, -sumNet(acc => acc.startsWith('421') || acc.startsWith('47'))),
  );
  const totalPassifCirculant = round2(dettesFournisseurs + clientsAvances + dettesFiscalesSociales + autresDettesCirc);

  const totalPassif = round2(totalRessourcesStables + totalPassifCirculant + totalTresoPassif);

  const actif: BalanceSheetLine[] = [
    { ref: 'AD', label: 'Immobilisations incorporelles (Logiciels…)', accounts: '21', brut: immobIncorp, amort: 0, net: immobIncorp },
    { ref: 'AI', label: 'Immobilisations corporelles (Matériel, Bâtiments)', accounts: '22–24 / 28', brut: immobCorpBrut, amort: amortissements, net: immobCorpNet },
    { ref: 'AQ', label: 'Immobilisations financières (Dépôts, cautions)', accounts: '26–27', brut: immobFin, amort: 0, net: immobFin },
    { ref: 'AZ', label: 'TOTAL ACTIF IMMOBILISÉ', accounts: 'Classe 2', net: totalActifImmob, isSubtotal: true },

    { ref: 'BB', label: 'Stocks de marchandises et matières', accounts: '31–36', net: stocks },
    { ref: 'BI', label: 'Clients et comptes rattachés', accounts: '411, 416', net: creancesClients },
    { ref: 'BJ', label: 'Autres créances (TVA récupérable, avances…)', accounts: '409, 445, 47', net: autresCreances },
    { ref: 'BK', label: 'TOTAL ACTIF CIRCULANT', accounts: 'Classes 3 & 4', net: totalActifCirculant, isSubtotal: true },

    { ref: 'BS', label: 'Banques locales & Chèques postaux', accounts: '521, 531', net: banqueActif },
    { ref: 'BSm', label: 'Instruments de monnaie électronique (Mobile Money)', accounts: '554', net: momoActif },
    { ref: 'BSc', label: 'Caisse en monnaie nationale (Espèces)', accounts: '571', net: caisseActif },
    { ref: 'BT', label: 'TOTAL TRÉSORERIE — ACTIF', accounts: 'Classe 5', net: totalTresoActif, isSubtotal: true },

    { ref: 'BZ', label: 'TOTAL GÉNÉRAL ACTIF (AZ + BK + BT)', accounts: '', net: totalActif, isTotal: true },
  ];

  const passif: BalanceSheetLine[] = [
    { ref: 'CA', label: 'Capital social', accounts: '10', net: capital },
    { ref: 'CD', label: 'Réserves', accounts: '11', net: reserves },
    { ref: 'CF', label: 'Report à nouveau', accounts: '12', net: reportANouveau },
    { ref: 'CJ', label: 'Résultat net de l’exercice (Bénéfice + / Perte −)', accounts: '131 / 139', net: resultatBilan },
    { ref: 'CP', label: 'TOTAL CAPITAUX PROPRES', accounts: '10–13', net: totalCapitauxPropres, isSubtotal: true },

    { ref: 'DA', label: 'Emprunts et dettes financières diverses', accounts: '16–19', net: dettesFin },
    { ref: 'DF', label: 'TOTAL RESSOURCES STABLES (CP + DA)', accounts: 'Classe 1', net: totalRessourcesStables, isSubtotal: true },

    { ref: 'DH', label: 'Clients, avances reçues & avoirs', accounts: '419', net: clientsAvances },
    { ref: 'DJ', label: 'Fournisseurs d’exploitation', accounts: '401, 408', net: dettesFournisseurs },
    { ref: 'DK', label: 'Dettes fiscales et sociales (TVA, AIRSI, CNPS, État)', accounts: '42–44', net: dettesFiscalesSociales },
    { ref: 'DM', label: 'Autres dettes circulantes', accounts: '47', net: autresDettesCirc },
    { ref: 'DP', label: 'TOTAL PASSIF CIRCULANT', accounts: 'Classe 4', net: totalPassifCirculant, isSubtotal: true },

    { ref: 'DQ', label: 'Banques, découverts et crédits de trésorerie', accounts: '52, 55, 57', net: totalTresoPassif },
    { ref: 'DT', label: 'TOTAL TRÉSORERIE — PASSIF', accounts: 'Classe 5', net: totalTresoPassif, isSubtotal: true },

    { ref: 'DZ', label: 'TOTAL GÉNÉRAL PASSIF (DF + DP + DT)', accounts: '', net: totalPassif, isTotal: true },
  ];

  return {
    actif,
    passif,
    totalActif,
    totalPassif,
    isBalanced: Math.abs(totalActif - totalPassif) < 1,
    tresorerieNette: round2(totalTresoActif - totalTresoPassif),
    caisseBalance: caisseNet,
    banqueBalance: banqueNet,
    mobileMoneyBalance: momoNet,
    creancesClients,
    dettesFournisseurs,
  };
}
