/*
# Add SYSCOHADA Révisé double-entry fields to accounting_entries

1. Schema Updates
- Add `journal_code` (VT, AC, CA, BQ, OD)
- Add `debit_account` (SYSCOHADA account number, e.g. 6222, 5711, 244)
- Add `credit_account` (SYSCOHADA account number, e.g. 5711, 5211, 101)
- Add `piece_number` (accounting piece reference)

2. Backfill
- Populate `journal_code`, `debit_account`, `credit_account` for existing rows based on category & payment_method.
*/

ALTER TABLE public.accounting_entries
  ADD COLUMN IF NOT EXISTS journal_code TEXT NOT NULL DEFAULT 'OD',
  ADD COLUMN IF NOT EXISTS debit_account TEXT,
  ADD COLUMN IF NOT EXISTS credit_account TEXT,
  ADD COLUMN IF NOT EXISTS piece_number TEXT;

CREATE INDEX IF NOT EXISTS idx_accounting_entries_journal_code ON public.accounting_entries(journal_code);
CREATE INDEX IF NOT EXISTS idx_accounting_entries_debit_account ON public.accounting_entries(debit_account);
CREATE INDEX IF NOT EXISTS idx_accounting_entries_credit_account ON public.accounting_entries(credit_account);

UPDATE public.accounting_entries
SET
  journal_code = CASE
    WHEN payment_method = 'especes' THEN 'CA'
    WHEN payment_method IN ('carte', 'virement', 'cheque', 'orange_money', 'wave', 'mtn_money', 'moov_money') THEN 'BQ'
    ELSE 'OD'
  END,
  debit_account = COALESCE(debit_account, CASE
    WHEN type = 'charge' THEN CASE category
      WHEN 'achats_marchandises' THEN '6011'
      WHEN 'salaires' THEN '661'
      WHEN 'charges_sociales' THEN '664'
      WHEN 'loyer' THEN '6222'
      WHEN 'electricite_eau' THEN '6052'
      WHEN 'transport' THEN '618'
      WHEN 'communication' THEN '6281'
      WHEN 'fournitures' THEN '6055'
      WHEN 'charges_fiscales' THEN '641'
      WHEN 'maintenance' THEN '6242'
      WHEN 'prestataires' THEN '6324'
      WHEN 'assurance' THEN '625'
      WHEN 'publicite' THEN '627'
      WHEN 'frais_bancaires' THEN '631'
      WHEN 'charges_financieres' THEN '671'
      WHEN 'amortissements' THEN '681'
      WHEN 'charges_hao' THEN '831'
      WHEN 'impot_resultat' THEN '891'
      ELSE '658'
    END
    ELSE CASE
      WHEN payment_method = 'especes' THEN '5711'
      WHEN payment_method IN ('orange_money', 'wave', 'mtn_money', 'moov_money') THEN '554'
      ELSE '5211'
    END
  END),
  credit_account = COALESCE(credit_account, CASE
    WHEN type = 'charge' THEN CASE
      WHEN payment_method = 'especes' THEN '5711'
      WHEN payment_method IN ('orange_money', 'wave', 'mtn_money', 'moov_money') THEN '554'
      ELSE '5211'
    END
    ELSE CASE category
      WHEN 'autre_vente' THEN '7011'
      WHEN 'prestation_service' THEN '7061'
      WHEN 'subvention' THEN '711'
      WHEN 'remboursement' THEN '758'
      WHEN 'produits_financiers' THEN '771'
      WHEN 'produits_hao' THEN '841'
      ELSE '707'
    END
  END)
WHERE debit_account IS NULL OR credit_account IS NULL;
