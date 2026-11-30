import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Printer,
  FileDown,
  Download,
  Plus,
  Trash2,
  Search,
  CheckCircle2,
  AlertTriangle,
  BookOpen,
  Scale,
  FileSpreadsheet,
  Landmark,
  Layers,
  BarChart3,
  ListTree,
  RefreshCw,
  X,
} from 'lucide-react';
import type { CompanySettings } from '../types';
import { ALL_PAYMENT_METHODS } from '../types';
import {
  useAccounting,
  CHARGE_CATEGORIES,
  RECETTE_CATEGORIES,
  type MonthlyBar,
} from '../hooks/useAccounting';
import {
  SYSCOHADA_ACCOUNTS,
  SYSCOHADA_CLASSES,
  SYSCOHADA_TEMPLATES,
  JOURNAL_META,
  CHARGE_CATEGORY_ACCOUNTS,
  RECETTE_CATEGORY_ACCOUNTS,
  treasuryAccountForMethod,
  getAccountLabel,
  buildSyscohadaLedger,
  computeTrialBalance,
  computeGeneralLedger,
  computeSyscohadaIncomeStatement,
  computeSyscohadaBalanceSheet,
  type JournalCode,
  type JournalEntry,
  type SyscohadaClass,
} from '../lib/syscohada';
import {
  printSyscohadaIncomeStatement,
  exportSyscohadaIncomeStatementPdf,
  printSyscohadaBalanceSheet,
  exportSyscohadaBalanceSheetPdf,
  printTrialBalance,
  exportTrialBalancePdf,
  exportTrialBalanceCsv,
  printJournal,
  exportJournalPdf,
  exportJournalCsv,
  printGeneralLedger,
  exportGeneralLedgerPdf,
} from '../lib/syscohadaDocs';
import { translateError } from '../lib/translateError';

type Tab = 'synthese' | 'journal' | 'grand_livre' | 'balance' | 'resultat' | 'bilan' | 'plan';
type PeriodMode = 'month' | 'year';
type EntryFormMode = 'rapide' | 'partie_double';

const MONTHS_FR = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
];

function fmt(n: number, currency = 'FCFA'): string {
  const val = Math.round(Number(n) || 0);
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(val)} ${currency}`;
}

function fmtCell(n: number): string {
  const val = Math.round(Number(n) || 0);
  if (val === 0) return '—';
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(val);
}

function fmtDateFr(iso: string): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

function getPeriodBounds(mode: PeriodMode, year: number, month: number) {
  if (mode === 'year') {
    return {
      start: `${year}-01-01`,
      end: `${year}-12-31`,
      label: `Exercice ${year}`,
    };
  }
  const last = new Date(year, month, 0).getDate();
  return {
    start: `${year}-${String(month).padStart(2, '0')}-01`,
    end: `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`,
    label: `${MONTHS_FR[month - 1]} ${year}`,
  };
}

function MonthlyBarChart({ data, currency }: { data: MonthlyBar[]; currency: string }) {
  const maxVal = Math.max(...data.flatMap(d => [d.revenue, d.charges]), 1);
  return (
    <div className="flex h-48 items-end gap-2 pt-4">
      {data.map(d => (
        <div key={d.month} className="flex flex-1 flex-col items-center gap-1.5">
          <div className="flex h-36 w-full items-end justify-center gap-1">
            <div
              className="w-full max-w-[22px] rounded-t bg-slate-900 transition-all duration-300 min-h-[3px]"
              style={{ height: `${Math.max((d.revenue / maxVal) * 100, 2)}%` }}
              title={`Produits : ${fmt(d.revenue, currency)}`}
            />
            <div
              className="w-full max-w-[22px] rounded-t bg-slate-300 transition-all duration-300 min-h-[3px]"
              style={{ height: `${Math.max((d.charges / maxVal) * 100, 2)}%` }}
              title={`Charges : ${fmt(d.charges, currency)}`}
            />
          </div>
          <span className="text-[11px] text-slate-500">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

interface AccountingPageProps {
  settings: CompanySettings | null;
  locationId?: string | null;
}

export function AccountingPage({ settings, locationId }: AccountingPageProps) {
  const currency = settings?.currency ?? 'FCFA';
  const {
    createDoubleEntry,
    deleteEntry,
    fetchSyscohadaDataset,
    computeMonthlyTrend,
  } = useAccounting(locationId);

  const now = new Date();
  const [tab, setTab] = useState<Tab>('synthese');
  const [periodMode, setPeriodMode] = useState<PeriodMode>('month');
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const [allLedgerEntries, setAllLedgerEntries] = useState<JournalEntry[]>([]);
  const [monthlyBars, setMonthlyBars] = useState<MonthlyBar[]>([]);
  const [loading, setLoading] = useState(true);
  const [exportBusy, setExportBusy] = useState(false);

  // Journal filters & form state
  const [showForm, setShowForm] = useState(false);
  const [formMode, setFormMode] = useState<EntryFormMode>('rapide');
  const [journalFilter, setJournalFilter] = useState<'ALL' | JournalCode>('ALL');
  const [journalSearch, setJournalSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Quick form (charge / recette)
  const [quickForm, setQuickForm] = useState({
    type: 'charge' as 'charge' | 'recette',
    date: now.toISOString().slice(0, 10),
    category: CHARGE_CATEGORIES[0].value,
    paymentMethod: 'especes',
    description: '',
    amount: '',
    pieceNumber: '',
    notes: '',
  });

  // Double-entry form (OD / Classes 1-8)
  const [doubleForm, setDoubleForm] = useState({
    date: now.toISOString().slice(0, 10),
    journal: 'OD' as JournalCode,
    debitAccount: '5211',
    creditAccount: '5711',
    description: '',
    amount: '',
    pieceNumber: '',
    notes: '',
  });

  // Grand Livre / Balance / Plan filters
  const [classFilter, setClassFilter] = useState<number>(0); // 0 = all classes
  const [accountSearch, setAccountSearch] = useState('');
  const [expandedAccounts, setExpandedAccounts] = useState<Record<string, boolean>>({});

  const period = useMemo(
    () => getPeriodBounds(periodMode, year, month),
    [periodMode, year, month],
  );

  const hasLoadedRef = useRef(false);

  const loadData = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const [dataset, bars] = await Promise.all([
        fetchSyscohadaDataset(period.end),
        computeMonthlyTrend(6),
      ]);
      const built = buildSyscohadaLedger(dataset);
      setAllLedgerEntries(built);
      setMonthlyBars(bars);
    } catch (err) {
      console.error('[syscohada] load failed:', err instanceof Error ? err.message : err);
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }, [fetchSyscohadaDataset, computeMonthlyTrend, period.end]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Period-filtered journal entries
  const periodJournalEntries = useMemo(
    () => allLedgerEntries.filter(e => e.date >= period.start && e.date <= period.end),
    [allLedgerEntries, period.start, period.end],
  );

  const filteredJournalEntries = useMemo(() => {
    const q = journalSearch.trim().toLowerCase();
    return periodJournalEntries.filter(e => {
      if (journalFilter !== 'ALL' && e.journal !== journalFilter) return false;
      if (!q) return true;
      return (
        e.piece.toLowerCase().includes(q) ||
        e.label.toLowerCase().includes(q) ||
        e.lines.some(
          l =>
            l.account.toLowerCase().includes(q) ||
            l.accountLabel.toLowerCase().includes(q) ||
            l.label.toLowerCase().includes(q),
        )
      );
    });
  }, [periodJournalEntries, journalFilter, journalSearch]);

  const journalTotals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const e of filteredJournalEntries) {
      for (const l of e.lines) {
        debit += l.debit;
        credit += l.credit;
      }
    }
    return { debit, credit };
  }, [filteredJournalEntries]);

  // Official SYSCOHADA Statements
  const trialBalance = useMemo(
    () => computeTrialBalance(allLedgerEntries, period.start, period.end),
    [allLedgerEntries, period.start, period.end],
  );

  const generalLedger = useMemo(
    () => computeGeneralLedger(allLedgerEntries, period.start, period.end),
    [allLedgerEntries, period.start, period.end],
  );

  const incomeStatement = useMemo(
    () => computeSyscohadaIncomeStatement(allLedgerEntries, period.start, period.end),
    [allLedgerEntries, period.start, period.end],
  );

  const balanceSheet = useMemo(
    () => computeSyscohadaBalanceSheet(allLedgerEntries, period.end),
    [allLedgerEntries, period.end],
  );

  // Closing balance lookup for Plan Comptable tab
  const closingBalanceByAccount = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of trialBalance.rows) {
      map.set(r.account, r.closeDebit - r.closeCredit);
    }
    return map;
  }, [trialBalance]);

  // Filtered views for Grand Livre, Balance, Plan Comptable
  const filteredTrialRows = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    return trialBalance.rows.filter(r => {
      if (classFilter !== 0 && r.classe !== classFilter) return false;
      if (!q) return true;
      return r.account.toLowerCase().includes(q) || r.label.toLowerCase().includes(q);
    });
  }, [trialBalance.rows, classFilter, accountSearch]);

  const filteredLedgerAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    return generalLedger.filter(a => {
      if (classFilter !== 0 && a.classe !== classFilter) return false;
      if (!q) return true;
      return a.account.toLowerCase().includes(q) || a.label.toLowerCase().includes(q);
    });
  }, [generalLedger, classFilter, accountSearch]);

  const filteredPlanAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    return SYSCOHADA_ACCOUNTS.filter(a => {
      if (classFilter !== 0 && a.classe !== classFilter) return false;
      if (!q) return true;
      return a.code.toLowerCase().includes(q) || a.label.toLowerCase().includes(q);
    });
  }, [classFilter, accountSearch]);

  // Live preview of SYSCOHADA accounts for Quick Mode
  const quickPreview = useMemo(() => {
    const treso = treasuryAccountForMethod(quickForm.paymentMethod);
    if (quickForm.type === 'charge') {
      const debit = CHARGE_CATEGORY_ACCOUNTS[quickForm.category] ?? '658';
      return { debit, credit: treso.account, journal: treso.journal };
    }
    const credit = RECETTE_CATEGORY_ACCOUNTS[quickForm.category] ?? '707';
    return { debit: treso.account, credit, journal: treso.journal };
  }, [quickForm.type, quickForm.category, quickForm.paymentMethod]);

  function handlePrevPeriod() {
    if (periodMode === 'year') {
      setYear(y => y - 1);
    } else if (month === 1) {
      setYear(y => y - 1);
      setMonth(12);
    } else {
      setMonth(m => m - 1);
    }
  }

  function handleNextPeriod() {
    if (periodMode === 'year') {
      setYear(y => y + 1);
    } else if (month === 12) {
      setYear(y => y + 1);
      setMonth(1);
    } else {
      setMonth(m => m + 1);
    }
  }

  async function handleQuickSubmit(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(quickForm.amount);
    if (!amt || amt <= 0) {
      setFormError('Veuillez saisir un montant valide.');
      return;
    }
    setFormSaving(true);
    setFormError(null);
    try {
      await createDoubleEntry({
        date: quickForm.date,
        journal: quickPreview.journal,
        debitAccount: quickPreview.debit,
        creditAccount: quickPreview.credit,
        description:
          quickForm.description.trim() ||
          (quickForm.type === 'charge'
            ? getAccountLabel(quickPreview.debit)
            : getAccountLabel(quickPreview.credit)),
        amount: amt,
        pieceNumber: quickForm.pieceNumber,
        paymentMethod: quickForm.paymentMethod,
        notes: quickForm.notes,
        type: quickForm.type,
        category: quickForm.category,
      });
      setQuickForm(f => ({ ...f, description: '', amount: '', pieceNumber: '', notes: '' }));
      setShowForm(false);
      await loadData();
    } catch (err) {
      setFormError(translateError(err instanceof Error ? err.message : 'Erreur lors de la saisie'));
    } finally {
      setFormSaving(false);
    }
  }

  async function handleDoubleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(doubleForm.amount);
    if (!amt || amt <= 0) {
      setFormError('Veuillez saisir un montant valide.');
      return;
    }
    if (doubleForm.debitAccount === doubleForm.creditAccount) {
      setFormError('Les comptes Débit et Crédit doivent être distincts.');
      return;
    }
    setFormSaving(true);
    setFormError(null);
    try {
      await createDoubleEntry({
        date: doubleForm.date,
        journal: doubleForm.journal,
        debitAccount: doubleForm.debitAccount,
        creditAccount: doubleForm.creditAccount,
        description:
          doubleForm.description.trim() ||
          `${getAccountLabel(doubleForm.debitAccount)} / ${getAccountLabel(doubleForm.creditAccount)}`,
        amount: amt,
        pieceNumber: doubleForm.pieceNumber,
        notes: doubleForm.notes,
      });
      setDoubleForm(f => ({ ...f, description: '', amount: '', pieceNumber: '', notes: '' }));
      setShowForm(false);
      await loadData();
    } catch (err) {
      setFormError(translateError(err instanceof Error ? err.message : 'Erreur lors de la saisie'));
    } finally {
      setFormSaving(false);
    }
  }

  async function handleDeleteManualEntry(entryId: string) {
    try {
      await deleteEntry(entryId);
      setConfirmDeleteId(null);
      await loadData();
    } catch (err) {
      setFormError(translateError(err instanceof Error ? err.message : 'Suppression impossible'));
    }
  }

  async function runPdfExport(task: () => Promise<void>) {
    setExportBusy(true);
    try {
      await task();
    } finally {
      setExportBusy(false);
    }
  }

  function applyTemplate(templateId: string) {
    const tpl = SYSCOHADA_TEMPLATES.find(t => t.id === templateId);
    if (!tpl) return;
    setDoubleForm(f => ({
      ...f,
      journal: tpl.journal,
      debitAccount: tpl.debitAccount,
      creditAccount: tpl.creditAccount,
      description: tpl.defaultDescription,
    }));
  }

  function toggleAllLedger(expand: boolean) {
    const next: Record<string, boolean> = {};
    for (const acc of filteredLedgerAccounts) {
      next[acc.account] = expand;
    }
    setExpandedAccounts(next);
  }

  const tabs: { id: Tab; label: string; icon: React.ElementType }[] = [
    { id: 'synthese',    label: 'Synthèse',           icon: BarChart3 },
    { id: 'journal',     label: 'Livre-Journal',      icon: BookOpen },
    { id: 'grand_livre', label: 'Grand Livre',        icon: Layers },
    { id: 'balance',     label: 'Balance (6 col.)',   icon: Scale },
    { id: 'resultat',    label: 'Compte de résultat', icon: FileSpreadsheet },
    { id: 'bilan',       label: 'Bilan',              icon: Landmark },
    { id: 'plan',        label: 'Plan comptable',     icon: ListTree },
  ];

  const isGlobalBalanced = trialBalance.isBalanced && balanceSheet.isBalanced;

  return (
    <div className="space-y-5">
      {/* ── Header Bar ────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Comptabilité SYSCOHADA
            </h1>
            <span className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold tracking-wide text-slate-600">
              OHADA RÉVISÉ
            </span>
            {!loading && (
              <span
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
                  isGlobalBalanced
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-700'
                    : 'border-red-200 bg-red-50 text-red-700'
                }`}
              >
                {isGlobalBalanced ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <AlertTriangle className="h-3 w-3" />
                )}
                {isGlobalBalanced ? 'Partie double équilibrée' : 'Écart d’équilibre'}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Livre-Journal, Grand Livre, Balance à 6 colonnes, Compte de Résultat (SIG) et Bilan conformes AUDCIF.
          </p>
        </div>

        {/* Period controls & refresh */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setPeriodMode('month')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                periodMode === 'month'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Mensuel
            </button>
            <button
              type="button"
              onClick={() => setPeriodMode('year')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                periodMode === 'year'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Exercice annuel
            </button>
          </div>

          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white">
            <button
              type="button"
              onClick={handlePrevPeriod}
              className="p-1.5 text-slate-500 hover:text-slate-900"
              aria-label="Période précédente"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[132px] px-2 text-center text-xs font-semibold text-slate-800 tabular-nums">
              {period.label}
            </span>
            <button
              type="button"
              onClick={handleNextPeriod}
              className="p-1.5 text-slate-500 hover:text-slate-900"
              aria-label="Période suivante"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>

          <button
            type="button"
            onClick={() => {
              setTab('journal');
              setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Nouvelle écriture
          </button>
        </div>
      </div>

      {/* ── Navigation Tabs ───────────────────────────────────────── */}
      <div className="border-b border-slate-200 overflow-x-auto">
        <nav className="flex items-center gap-1 min-w-max">
          {tabs.map(t => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                  active
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </nav>
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
          Calcul des états comptables SYSCOHADA…
        </div>
      ) : (
        <>
          {/* ═══════════════════════════════════════════════════════════
              TAB 1 : SYNTHÈSE
              ═══════════════════════════════════════════════════════════ */}
          {tab === 'synthese' && (
            <div className="space-y-5">
              {/* KPI Strip */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    <span>Chiffre d’affaires HT</span>
                    <span className="font-mono text-[11px] font-semibold text-slate-400">XB · Cpte 70</span>
                  </div>
                  <p className="mt-2.5 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                    {fmt(incomeStatement.chiffreAffaires, currency)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {periodJournalEntries.filter(e => e.journal === 'VT').length} écriture(s) de vente
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    <span>Marge commerciale</span>
                    <span className="font-mono text-[11px] font-semibold text-slate-400">XA</span>
                  </div>
                  <p className={`mt-2.5 text-2xl font-bold tracking-tight tabular-nums ${
                    incomeStatement.margeCommerciale >= 0 ? 'text-slate-900' : 'text-red-600'
                  }`}>
                    {fmt(incomeStatement.margeCommerciale, currency)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {incomeStatement.chiffreAffaires > 0
                      ? `Taux : ${Math.round((incomeStatement.margeCommerciale / incomeStatement.chiffreAffaires) * 100)} % du CA`
                      : 'Ventes − Achats − Var. stocks'}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    <span>Excédent Brut (EBE)</span>
                    <span className="font-mono text-[11px] font-semibold text-slate-400">XD</span>
                  </div>
                  <p className={`mt-2.5 text-2xl font-bold tracking-tight tabular-nums ${
                    incomeStatement.ebe >= 0 ? 'text-slate-900' : 'text-red-600'
                  }`}>
                    {fmt(incomeStatement.ebe, currency)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Valeur ajoutée (XC) : {fmt(incomeStatement.valeurAjoutee, currency)}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                    <span>Résultat net ({incomeStatement.resultatNet >= 0 ? '131' : '139'})</span>
                    <span className="font-mono text-[11px] font-semibold text-slate-400">XI</span>
                  </div>
                  <p className={`mt-2.5 text-2xl font-bold tracking-tight tabular-nums ${
                    incomeStatement.resultatNet >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}>
                    {incomeStatement.resultatNet >= 0 ? '+' : ''}
                    {fmt(incomeStatement.resultatNet, currency)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {incomeStatement.resultatNet >= 0 ? 'Bénéfice de la période' : 'Perte de la période'}
                  </p>
                </div>
              </div>

              {/* Main 2-column grid */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Left: Trend + SIG cascade */}
                <div className="space-y-5 lg:col-span-7">
                  <div className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">
                          Évolution des produits et charges (6 derniers mois)
                        </h2>
                        <p className="text-xs text-slate-500">Vue comparative mensuelle</p>
                      </div>
                      <div className="flex items-center gap-4 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-sm bg-slate-900" />
                          Produits
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />
                          Charges
                        </span>
                      </div>
                    </div>
                    <MonthlyBarChart data={monthlyBars} currency={currency} />
                  </div>

                  {/* SIG Cascade summary */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-slate-900">
                        Soldes Intermédiaires de Gestion (SYSCOHADA)
                      </h2>
                      <button
                        type="button"
                        onClick={() => setTab('resultat')}
                        className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                      >
                        Voir détail complet →
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100 text-sm">
                      {[
                        { ref: 'XB', label: 'Chiffre d’affaires HT', val: incomeStatement.chiffreAffaires },
                        { ref: 'XA', label: 'Marge commerciale', val: incomeStatement.margeCommerciale },
                        { ref: 'XC', label: 'Valeur ajoutée (VA)', val: incomeStatement.valeurAjoutee },
                        { ref: 'XD', label: 'Excédent brut d’exploitation (EBE)', val: incomeStatement.ebe },
                        { ref: 'XE', label: 'Résultat d’exploitation', val: incomeStatement.resultatExploitation },
                        { ref: 'XG', label: 'Résultat des activités ordinaires (RAO)', val: incomeStatement.rao },
                        { ref: 'XI', label: 'Résultat net de la période', val: incomeStatement.resultatNet, bold: true },
                      ].map(row => (
                        <div key={row.ref} className="flex items-center justify-between py-2">
                          <div className="flex items-center gap-2.5">
                            <span className="w-7 font-mono text-xs font-semibold text-slate-400">
                              {row.ref}
                            </span>
                            <span className={row.bold ? 'font-semibold text-slate-900' : 'text-slate-700'}>
                              {row.label}
                            </span>
                          </div>
                          <span
                            className={`tabular-nums ${
                              row.bold
                                ? row.val >= 0
                                  ? 'font-bold text-emerald-700'
                                  : 'font-bold text-red-600'
                                : 'font-medium text-slate-900'
                            }`}
                          >
                            {fmt(row.val, currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Right: Trésorerie Classe 5 + Position Tiers Classe 4 + Synthèse Bilan */}
                <div className="space-y-5 lg:col-span-5">
                  <div className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-slate-900">
                        Trésorerie nette (Classe 5)
                      </h2>
                      <span className="text-xs text-slate-500">Au {fmtDateFr(period.end)}</span>
                    </div>
                    <p className={`text-2xl font-bold tabular-nums ${
                      balanceSheet.tresorerieNette >= 0 ? 'text-slate-900' : 'text-red-600'
                    }`}>
                      {fmt(balanceSheet.tresorerieNette, currency)}
                    </p>
                    <div className="mt-4 divide-y divide-slate-100 text-xs">
                      <div className="flex items-center justify-between py-2">
                        <span className="text-slate-600">
                          <span className="mr-2 font-mono font-semibold text-slate-400">5711</span>
                          Caisse espèces
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {fmt(balanceSheet.caisseBalance, currency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-slate-600">
                          <span className="mr-2 font-mono font-semibold text-slate-400">5211</span>
                          Banques locales
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {fmt(balanceSheet.banqueBalance, currency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-slate-600">
                          <span className="mr-2 font-mono font-semibold text-slate-400">554</span>
                          Mobile Money (OM, Wave, MTN, Moov)
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {fmt(balanceSheet.mobileMoneyBalance, currency)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="mb-3 flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-slate-900">
                        Position Tiers & Bilan (Classes 3 & 4)
                      </h2>
                      <button
                        type="button"
                        onClick={() => setTab('bilan')}
                        className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                      >
                        Ouvrir Bilan →
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100 text-xs">
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600">
                          <span className="mr-2 font-mono font-semibold text-slate-400">4111</span>
                          Créances clients à recouvrer
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {fmt(balanceSheet.creancesClients, currency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600">
                          <span className="mr-2 font-mono font-semibold text-slate-400">4011</span>
                          Dettes fournisseurs à régler
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {fmt(balanceSheet.dettesFournisseurs, currency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600">
                          <span className="mr-2 font-mono font-semibold text-slate-400">BZ</span>
                          Total Actif (= Total Passif)
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {fmt(balanceSheet.totalActif, currency)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between py-2.5">
                        <span className="text-slate-600">
                          Écritures comptabilisées ({period.label})
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {periodJournalEntries.length}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════
              TAB 2 : LIVRE-JOURNAL & SAISIE EN PARTIE DOUBLE
              ═══════════════════════════════════════════════════════════ */}
          {tab === 'journal' && (
            <div className="space-y-4">
              {/* Collapsible Double-Entry Form */}
              {showForm && (
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-3">
                      <h2 className="text-sm font-semibold text-slate-900">
                        Saisir une écriture comptable SYSCOHADA
                      </h2>
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                        <button
                          type="button"
                          onClick={() => { setFormMode('rapide'); setFormError(null); }}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            formMode === 'rapide'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          Saisie rapide (Charge / Recette)
                        </button>
                        <button
                          type="button"
                          onClick={() => { setFormMode('partie_double'); setFormError(null); }}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            formMode === 'partie_double'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          Partie double (OD / Classes 1–8)
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowForm(false)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {formError && (
                    <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                      {formError}
                    </div>
                  )}

                  {formMode === 'rapide' ? (
                    <form onSubmit={handleQuickSubmit} className="space-y-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">Type</label>
                          <select
                            value={quickForm.type}
                            onChange={e => {
                              const nextType = e.target.value as 'charge' | 'recette';
                              setQuickForm(f => ({
                                ...f,
                                type: nextType,
                                category:
                                  nextType === 'charge'
                                    ? CHARGE_CATEGORIES[0].value
                                    : RECETTE_CATEGORIES[0].value,
                              }));
                            }}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          >
                            <option value="charge">Charge (Classe 6 / 8)</option>
                            <option value="recette">Produit / Recette (Classe 7 / 8)</option>
                          </select>
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">Date</label>
                          <input
                            type="date"
                            required
                            value={quickForm.date}
                            onChange={e => setQuickForm(f => ({ ...f, date: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">Compte / Catégorie</label>
                          <select
                            value={quickForm.category}
                            onChange={e => setQuickForm(f => ({ ...f, category: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          >
                            {(quickForm.type === 'charge' ? CHARGE_CATEGORIES : RECETTE_CATEGORIES).map(c => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">Mode de règlement</label>
                          <select
                            value={quickForm.paymentMethod}
                            onChange={e => setQuickForm(f => ({ ...f, paymentMethod: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          >
                            {ALL_PAYMENT_METHODS.map(m => (
                              <option key={m.value} value={m.value}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs font-medium text-slate-700">Libellé de l’écriture</label>
                          <input
                            type="text"
                            required
                            placeholder="Ex. Loyer magasin novembre, Facture CIE…"
                            value={quickForm.description}
                            onChange={e => setQuickForm(f => ({ ...f, description: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            Montant ({currency})
                          </label>
                          <input
                            type="number"
                            min="1"
                            step="any"
                            required
                            placeholder="0"
                            value={quickForm.amount}
                            onChange={e => setQuickForm(f => ({ ...f, amount: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">N° Pièce justificative</label>
                          <input
                            type="text"
                            placeholder="Ex. FAC-2026-014"
                            value={quickForm.pieceNumber}
                            onChange={e => setQuickForm(f => ({ ...f, pieceNumber: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>
                      </div>

                      {/* Live SYSCOHADA preview bar */}
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                        <div className="flex flex-wrap items-center gap-4 text-slate-700">
                          <span>
                            Journal : <strong className="font-mono text-slate-900">{quickPreview.journal}</strong>
                          </span>
                          <span>
                            Débit : <strong className="font-mono text-slate-900">{quickPreview.debit}</strong> ({getAccountLabel(quickPreview.debit)})
                          </span>
                          <span>
                            Crédit : <strong className="font-mono text-slate-900">{quickPreview.credit}</strong> ({getAccountLabel(quickPreview.credit)})
                          </span>
                        </div>
                        <button
                          type="submit"
                          disabled={formSaving}
                          className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          {formSaving ? 'Enregistrement…' : 'Comptabiliser'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <form onSubmit={handleDoubleSubmit} className="space-y-4">
                      {/* Quick Templates */}
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-medium text-slate-500">Modèles OHADA :</span>
                        <select
                          defaultValue=""
                          onChange={e => {
                            if (e.target.value) applyTemplate(e.target.value);
                          }}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 focus:border-slate-900 focus:outline-none"
                        >
                          <option value="">Choisir une écriture type…</option>
                          {SYSCOHADA_TEMPLATES.map(t => (
                            <option key={t.id} value={t.id}>
                              [{t.journal}] {t.label} ({t.debitAccount} / {t.creditAccount})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">Date</label>
                          <input
                            type="date"
                            required
                            value={doubleForm.date}
                            onChange={e => setDoubleForm(f => ({ ...f, date: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">Journal auxiliaire</label>
                          <select
                            value={doubleForm.journal}
                            onChange={e => setDoubleForm(f => ({ ...f, journal: e.target.value as JournalCode }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          >
                            {(Object.keys(JOURNAL_META) as JournalCode[]).map(code => (
                              <option key={code} value={code}>
                                {code} — {JOURNAL_META[code].label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">N° Pièce</label>
                          <input
                            type="text"
                            placeholder="Ex. OD-2026-001"
                            value={doubleForm.pieceNumber}
                            onChange={e => setDoubleForm(f => ({ ...f, pieceNumber: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            Montant ({currency})
                          </label>
                          <input
                            type="number"
                            min="1"
                            step="any"
                            required
                            placeholder="0"
                            value={doubleForm.amount}
                            onChange={e => setDoubleForm(f => ({ ...f, amount: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            Compte au DÉBIT
                          </label>
                          <select
                            value={doubleForm.debitAccount}
                            onChange={e => setDoubleForm(f => ({ ...f, debitAccount: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          >
                            {SYSCOHADA_ACCOUNTS.map(a => (
                              <option key={a.code} value={a.code}>
                                {a.code} — {a.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            Compte au CRÉDIT
                          </label>
                          <select
                            value={doubleForm.creditAccount}
                            onChange={e => setDoubleForm(f => ({ ...f, creditAccount: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          >
                            {SYSCOHADA_ACCOUNTS.map(a => (
                              <option key={a.code} value={a.code}>
                                {a.code} — {a.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="sm:col-span-4">
                          <label className="mb-1 block text-xs font-medium text-slate-700">Libellé</label>
                          <input
                            type="text"
                            required
                            placeholder="Ex. Apport capital social, Versement espèces banque…"
                            value={doubleForm.description}
                            onChange={e => setDoubleForm(f => ({ ...f, description: e.target.value }))}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowForm(false)}
                          className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          Annuler
                        </button>
                        <button
                          type="submit"
                          disabled={formSaving}
                          className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          {formSaving ? 'Comptabilisation…' : 'Valider l’écriture équilibrée'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* Journal Toolbar */}
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['ALL', 'VT', 'AC', 'CA', 'BQ', 'OD'] as const).map(code => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setJournalFilter(code)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        journalFilter === code
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {code === 'ALL' ? 'Tous' : `${code} · ${JOURNAL_META[code].short}`}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={journalSearch}
                      onChange={e => setJournalSearch(e.target.value)}
                      placeholder="Compte, pièce, libellé…"
                      className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => printJournal(filteredJournalEntries, settings, period.label, currency, journalFilter)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Imprimer
                  </button>
                  <button
                    type="button"
                    disabled={exportBusy}
                    onClick={() => void runPdfExport(() => exportJournalPdf(filteredJournalEntries, settings, period.label, currency, journalFilter))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => exportJournalCsv(filteredJournalEntries, period.label)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                </div>
              </div>

              {/* Livre-Journal Table */}
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="px-4 py-3">Date</th>
                        <th className="px-3 py-3 text-center">Jnl</th>
                        <th className="px-3 py-3">Pièce</th>
                        <th className="px-3 py-3">Compte</th>
                        <th className="px-3 py-3">Libellé</th>
                        <th className="px-3 py-3 text-right">Débit</th>
                        <th className="px-4 py-3 text-right">Crédit</th>
                        <th className="w-16 px-2 py-3 text-right" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredJournalEntries.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500">
                            Aucune écriture comptable sur la période sélectionnée.
                          </td>
                        </tr>
                      ) : (
                        filteredJournalEntries.map(entry =>
                          entry.lines.map((line, idx) => {
                            const isFirst = idx === 0;
                            const isLast = idx === entry.lines.length - 1;
                            return (
                              <tr
                                key={`${entry.id}-${idx}`}
                                className={`${isLast ? 'border-b border-slate-200' : ''} hover:bg-slate-50/60`}
                              >
                                <td className="px-4 py-2 font-mono text-slate-600 whitespace-nowrap">
                                  {isFirst ? fmtDateFr(entry.date) : ''}
                                </td>
                                <td className="px-3 py-2 text-center">
                                  {isFirst && (
                                    <span className="inline-block rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                                      {entry.journal}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
                                  {isFirst ? entry.piece : ''}
                                </td>
                                <td className="px-3 py-2 whitespace-nowrap">
                                  <span className="font-mono font-semibold text-slate-900">
                                    {line.account}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-slate-800">
                                  <div>{line.label || entry.label}</div>
                                  <div className="text-[11px] text-slate-400">{line.accountLabel}</div>
                                </td>
                                <td className="px-3 py-2 text-right font-medium text-slate-900 tabular-nums whitespace-nowrap">
                                  {fmtCell(line.debit)}
                                </td>
                                <td className="px-4 py-2 text-right font-medium text-slate-900 tabular-nums whitespace-nowrap">
                                  {fmtCell(line.credit)}
                                </td>
                                <td className="px-2 py-2 text-right whitespace-nowrap">
                                  {isFirst && entry.sourceEntryId && (
                                    confirmDeleteId === entry.sourceEntryId ? (
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => void handleDeleteManualEntry(entry.sourceEntryId!)}
                                          className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700"
                                        >
                                          Oui
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteId(null)}
                                          className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                                        >
                                          Non
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(entry.sourceEntryId!)}
                                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                        title="Supprimer cette écriture manuelle"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )
                                  )}
                                </td>
                              </tr>
                            );
                          }),
                        )
                      )}
                    </tbody>
                    <tfoot className="border-t-2 border-slate-900 bg-slate-50 font-bold text-slate-900">
                      <tr>
                        <td colSpan={5} className="px-4 py-3 text-xs uppercase tracking-wide">
                          Totaux Livre-Journal ({filteredJournalEntries.length} écritures)
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums whitespace-nowrap">
                          {fmt(journalTotals.debit, currency)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                          {fmt(journalTotals.credit, currency)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════
              TAB 3 : GRAND LIVRE GÉNÉRAL
              ═══════════════════════════════════════════════════════════ */}
          {tab === 'grand_livre' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={classFilter}
                    onChange={e => setClassFilter(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-slate-900 focus:outline-none"
                  >
                    <option value={0}>Toutes les classes (1–8)</option>
                    {([1, 2, 3, 4, 5, 6, 7, 8] as SyscohadaClass[]).map(c => (
                      <option key={c} value={c}>
                        {SYSCOHADA_CLASSES[c]}
                      </option>
                    ))}
                  </select>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={accountSearch}
                      onChange={e => setAccountSearch(e.target.value)}
                      placeholder="Filtrer un compte…"
                      className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleAllLedger(true)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Tout déplier
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleAllLedger(false)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Tout replier
                  </button>
                  <button
                    type="button"
                    onClick={() => printGeneralLedger(filteredLedgerAccounts, settings, period.label, currency)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Imprimer
                  </button>
                  <button
                    type="button"
                    disabled={exportBusy}
                    onClick={() => void runPdfExport(() => exportGeneralLedgerPdf(filteredLedgerAccounts, settings, period.label, currency))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    PDF
                  </button>
                </div>
              </div>

              {filteredLedgerAccounts.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                  Aucun compte mouvementé pour ces critères.
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredLedgerAccounts.map(acc => {
                    const isOpen = expandedAccounts[acc.account] ?? false;
                    return (
                      <div key={acc.account} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAccounts(prev => ({ ...prev, [acc.account]: !isOpen }))
                          }
                          className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50"
                        >
                          <div className="flex items-center gap-3">
                            {isOpen ? (
                              <ChevronUp className="h-4 w-4 text-slate-400" />
                            ) : (
                              <ChevronDown className="h-4 w-4 text-slate-400" />
                            )}
                            <span className="font-mono text-xs font-bold text-slate-900">
                              {acc.account}
                            </span>
                            <span className="text-sm font-medium text-slate-800">{acc.label}</span>
                            <span className="text-xs text-slate-400">
                              ({acc.movements.length} mvt)
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                            <span className="text-slate-500">
                              Ouv. :{' '}
                              <strong className="text-slate-700">
                                {fmtCell(Math.abs(acc.openingBalance))}{' '}
                                {acc.openingBalance !== 0 ? (acc.openingBalance > 0 ? 'D' : 'C') : ''}
                              </strong>
                            </span>
                            <span className="text-slate-500">
                              D : <strong className="text-slate-800">{fmtCell(acc.totalDebit)}</strong>
                            </span>
                            <span className="text-slate-500">
                              C : <strong className="text-slate-800">{fmtCell(acc.totalCredit)}</strong>
                            </span>
                            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-semibold text-slate-900">
                              Solde : {fmt(Math.abs(acc.closingBalance), currency)}{' '}
                              {acc.closingBalance !== 0 ? (acc.closingBalance > 0 ? 'D' : 'C') : ''}
                            </span>
                          </div>
                        </button>

                        {isOpen && (
                          <div className="border-t border-slate-200 overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                                <tr>
                                  <th className="px-4 py-2">Date</th>
                                  <th className="px-3 py-2 text-center">Jnl</th>
                                  <th className="px-3 py-2">Pièce</th>
                                  <th className="px-3 py-2">Libellé</th>
                                  <th className="px-3 py-2 text-right">Débit</th>
                                  <th className="px-3 py-2 text-right">Crédit</th>
                                  <th className="px-4 py-2 text-right">Solde progressif</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {acc.movements.length === 0 ? (
                                  <tr>
                                    <td colSpan={7} className="px-4 py-4 text-center text-slate-400">
                                      Aucun mouvement sur {period.label} (solde reporté d’ouverture)
                                    </td>
                                  </tr>
                                ) : (
                                  acc.movements.map((m, idx) => (
                                    <tr key={`${m.entryId}-${idx}`} className="hover:bg-slate-50/50">
                                      <td className="px-4 py-2 font-mono text-slate-600 whitespace-nowrap">
                                        {fmtDateFr(m.date)}
                                      </td>
                                      <td className="px-3 py-2 text-center font-mono text-slate-600">
                                        {m.journal}
                                      </td>
                                      <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
                                        {m.piece}
                                      </td>
                                      <td className="px-3 py-2 text-slate-800">{m.label}</td>
                                      <td className="px-3 py-2 text-right tabular-nums text-slate-900">
                                        {fmtCell(m.debit)}
                                      </td>
                                      <td className="px-3 py-2 text-right tabular-nums text-slate-900">
                                        {fmtCell(m.credit)}
                                      </td>
                                      <td className="px-4 py-2 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                                        {fmtCell(Math.abs(m.runningBalance))}{' '}
                                        <span className="text-[10px] text-slate-500">
                                          {m.runningBalance >= 0 ? 'D' : 'C'}
                                        </span>
                                      </td>
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════
              TAB 4 : BALANCE GÉNÉRALE À 6 COLONNES
              ═══════════════════════════════════════════════════════════ */}
          {tab === 'balance' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={classFilter}
                    onChange={e => setClassFilter(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-slate-900 focus:outline-none"
                  >
                    <option value={0}>Toutes les classes (1–8)</option>
                    {([1, 2, 3, 4, 5, 6, 7, 8] as SyscohadaClass[]).map(c => (
                      <option key={c} value={c}>
                        {SYSCOHADA_CLASSES[c]}
                      </option>
                    ))}
                  </select>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={accountSearch}
                      onChange={e => setAccountSearch(e.target.value)}
                      placeholder="Rechercher un compte…"
                      className="w-48 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printTrialBalance(trialBalance, settings, period.label, currency)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Imprimer
                  </button>
                  <button
                    type="button"
                    disabled={exportBusy}
                    onClick={() => void runPdfExport(() => exportTrialBalancePdf(trialBalance, settings, period.label, currency))}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => exportTrialBalanceCsv(trialBalance, period.label)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      <tr>
                        <th rowSpan={2} className="px-4 py-2.5">N° Cpte</th>
                        <th rowSpan={2} className="px-3 py-2.5">Intitulé du compte</th>
                        <th colSpan={2} className="border-l border-slate-200 px-3 py-2 text-center">
                          Soldes d’ouverture
                        </th>
                        <th colSpan={2} className="border-l border-slate-200 px-3 py-2 text-center">
                          Mouvements période
                        </th>
                        <th colSpan={2} className="border-l border-slate-200 px-3 py-2 text-center">
                          Soldes de clôture
                        </th>
                      </tr>
                      <tr className="border-t border-slate-200">
                        <th className="border-l border-slate-200 px-3 py-2 text-right">Débit</th>
                        <th className="px-3 py-2 text-right">Crédit</th>
                        <th className="border-l border-slate-200 px-3 py-2 text-right">Débit</th>
                        <th className="px-3 py-2 text-right">Crédit</th>
                        <th className="border-l border-slate-200 px-3 py-2 text-right">Débit</th>
                        <th className="px-4 py-2 text-right">Crédit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredTrialRows.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500">
                            Aucun compte à afficher sur cette période.
                          </td>
                        </tr>
                      ) : (
                        filteredTrialRows.map(r => (
                          <tr key={r.account} className="hover:bg-slate-50/60">
                            <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                              {r.account}
                            </td>
                            <td className="px-3 py-2.5 text-slate-700">{r.label}</td>
                            <td className="border-l border-slate-100 px-3 py-2.5 text-right tabular-nums text-slate-700">
                              {fmtCell(r.openDebit)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">
                              {fmtCell(r.openCredit)}
                            </td>
                            <td className="border-l border-slate-100 px-3 py-2.5 text-right tabular-nums text-slate-900">
                              {fmtCell(r.periodDebit)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-900">
                              {fmtCell(r.periodCredit)}
                            </td>
                            <td className="border-l border-slate-100 px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                              {fmtCell(r.closeDebit)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                              {fmtCell(r.closeCredit)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    <tfoot className="border-t-2 border-slate-900 bg-slate-50 font-bold text-slate-900">
                      <tr>
                        <td colSpan={2} className="px-4 py-3 text-xs uppercase tracking-wide">
                          Totaux Balance Générale ({trialBalance.rows.length} comptes)
                        </td>
                        <td className="border-l border-slate-200 px-3 py-3 text-right tabular-nums">
                          {fmtCell(trialBalance.totals.openDebit)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {fmtCell(trialBalance.totals.openCredit)}
                        </td>
                        <td className="border-l border-slate-200 px-3 py-3 text-right tabular-nums">
                          {fmtCell(trialBalance.totals.periodDebit)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {fmtCell(trialBalance.totals.periodCredit)}
                        </td>
                        <td className="border-l border-slate-200 px-3 py-3 text-right tabular-nums">
                          {fmtCell(trialBalance.totals.closeDebit)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {fmtCell(trialBalance.totals.closeCredit)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════
              TAB 5 : COMPTE DE RÉSULTAT SYSCOHADA RÉVISÉ (TA → XI)
              ═══════════════════════════════════════════════════════════ */}
          {tab === 'resultat' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Compte de Résultat — Système Normal (SYSCOHADA Révisé)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Période : {period.label} ({fmtDateFr(period.start)} au {fmtDateFr(period.end)})
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printSyscohadaIncomeStatement(incomeStatement, settings, period.label, currency)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Imprimer
                  </button>
                  <button
                    type="button"
                    disabled={exportBusy}
                    onClick={() => void runPdfExport(() => exportSyscohadaIncomeStatementPdf(incomeStatement, settings, period.label, currency))}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    Exporter PDF
                  </button>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="w-16 px-4 py-3 text-center">Réf.</th>
                        <th className="px-3 py-3">Libellés (Soldes Intermédiaires de Gestion)</th>
                        <th className="w-28 px-3 py-3 text-center">Comptes</th>
                        <th className="w-14 px-3 py-3 text-center">Signe</th>
                        <th className="w-44 px-4 py-3 text-right">Montant ({currency})</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {incomeStatement.lines.map(line => (
                        <tr
                          key={line.ref}
                          className={
                            line.isFinal
                              ? 'border-t-2 border-slate-900 bg-slate-900 text-white'
                              : line.isSubtotal
                              ? 'border-y border-slate-200 bg-slate-50 font-semibold text-slate-900'
                              : 'hover:bg-slate-50/60'
                          }
                        >
                          <td className={`px-4 py-2.5 text-center font-mono font-bold ${line.isFinal ? 'text-white' : 'text-slate-500'}`}>
                            {line.ref}
                          </td>
                          <td className={`px-3 py-2.5 ${line.isFinal ? 'text-sm font-bold' : line.isSubtotal ? 'font-semibold text-slate-900' : 'text-slate-700'}`}>
                            {line.label}
                          </td>
                          <td className={`px-3 py-2.5 text-center font-mono ${line.isFinal ? 'text-slate-300' : 'text-slate-400'}`}>
                            {line.accounts || '—'}
                          </td>
                          <td className={`px-3 py-2.5 text-center font-mono ${line.isFinal ? 'text-slate-300' : 'text-slate-500'}`}>
                            {line.sign}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right tabular-nums whitespace-nowrap ${
                              line.isFinal
                                ? 'text-sm font-bold'
                                : line.isSubtotal
                                ? line.amount < 0
                                  ? 'font-bold text-red-600'
                                  : 'font-bold text-slate-900'
                                : 'text-slate-800'
                            }`}
                          >
                            {line.isFinal || line.isSubtotal
                              ? fmt(line.amount, currency)
                              : fmtCell(line.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════
              TAB 6 : BILAN SYSCOHADA RÉVISÉ (ACTIF / PASSIF)
              ═══════════════════════════════════════════════════════════ */}
          {tab === 'bilan' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Bilan Comptable SYSCOHADA au {fmtDateFr(period.end)}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Actif Immobilisé, Actif Circulant & Trésorerie · Capitaux Propres, Ressources Stables & Passif Circulant
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printSyscohadaBalanceSheet(balanceSheet, settings, period.label, period.end, currency)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Imprimer
                  </button>
                  <button
                    type="button"
                    disabled={exportBusy}
                    onClick={() => void runPdfExport(() => exportSyscohadaBalanceSheetPdf(balanceSheet, settings, period.label, period.end, currency))}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    Exporter PDF
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                {/* ACTIF */}
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      ACTIF
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                        <tr>
                          <th className="w-12 px-3 py-2.5 text-center">Réf.</th>
                          <th className="px-2 py-2.5">Postes d’Actif</th>
                          <th className="px-2 py-2.5 text-right">Brut</th>
                          <th className="px-2 py-2.5 text-right">Amort.</th>
                          <th className="px-4 py-2.5 text-right">Net ({currency})</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {balanceSheet.actif.map(l => {
                          const hasBrut = typeof l.brut === 'number';
                          return (
                            <tr
                              key={l.ref}
                              className={
                                l.isTotal
                                  ? 'border-t-2 border-slate-900 bg-slate-900 text-white'
                                  : l.isSubtotal
                                  ? 'border-y border-slate-200 bg-slate-50 font-semibold text-slate-900'
                                  : 'hover:bg-slate-50/50'
                              }
                            >
                              <td className={`px-3 py-2.5 text-center font-mono font-bold ${l.isTotal ? 'text-white' : 'text-slate-500'}`}>
                                {l.ref}
                              </td>
                              <td className="px-2 py-2.5">
                                <div className={l.isTotal ? 'font-bold' : l.isSubtotal ? 'font-semibold' : 'text-slate-800'}>
                                  {l.label}
                                </div>
                                {l.accounts && (
                                  <div className={`font-mono text-[10px] ${l.isTotal ? 'text-slate-300' : 'text-slate-400'}`}>
                                    Cptes {l.accounts}
                                  </div>
                                )}
                              </td>
                              <td className="px-2 py-2.5 text-right tabular-nums text-slate-500">
                                {hasBrut ? fmtCell(l.brut ?? 0) : ''}
                              </td>
                              <td className="px-2 py-2.5 text-right tabular-nums text-slate-500">
                                {hasBrut ? fmtCell(l.amort ?? 0) : ''}
                              </td>
                              <td className="px-4 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap">
                                {l.isTotal || l.isSubtotal ? fmt(l.net, currency) : fmtCell(l.net)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* PASSIF */}
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      PASSIF
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                        <tr>
                          <th className="w-12 px-3 py-2.5 text-center">Réf.</th>
                          <th className="px-2 py-2.5">Postes de Passif</th>
                          <th className="w-24 px-2 py-2.5 text-center">Comptes</th>
                          <th className="px-4 py-2.5 text-right">Montant ({currency})</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {balanceSheet.passif.map(l => (
                          <tr
                            key={l.ref}
                            className={
                              l.isTotal
                                ? 'border-t-2 border-slate-900 bg-slate-900 text-white'
                                : l.isSubtotal
                                ? 'border-y border-slate-200 bg-slate-50 font-semibold text-slate-900'
                                : 'hover:bg-slate-50/50'
                            }
                          >
                            <td className={`px-3 py-2.5 text-center font-mono font-bold ${l.isTotal ? 'text-white' : 'text-slate-500'}`}>
                              {l.ref}
                            </td>
                            <td className={`px-2 py-2.5 ${l.isTotal ? 'font-bold' : l.isSubtotal ? 'font-semibold' : 'text-slate-800'}`}>
                              {l.label}
                            </td>
                            <td className={`px-2 py-2.5 text-center font-mono ${l.isTotal ? 'text-slate-300' : 'text-slate-400'}`}>
                              {l.accounts || '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap">
                              {l.isTotal || l.isSubtotal ? fmt(l.net, currency) : fmtCell(l.net)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ═══════════════════════════════════════════════════════════
              TAB 7 : PLAN COMPTABLE SYSCOHADA RÉVISÉ (CLASSES 1–8)
              ═══════════════════════════════════════════════════════════ */}
          {tab === 'plan' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={classFilter}
                    onChange={e => setClassFilter(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-slate-900 focus:outline-none"
                  >
                    <option value={0}>Toutes les classes (1–8)</option>
                    {([1, 2, 3, 4, 5, 6, 7, 8] as SyscohadaClass[]).map(c => (
                      <option key={c} value={c}>
                        {SYSCOHADA_CLASSES[c]}
                      </option>
                    ))}
                  </select>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={accountSearch}
                      onChange={e => setAccountSearch(e.target.value)}
                      placeholder="N° ou intitulé de compte…"
                      className="w-56 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>
                <span className="text-xs text-slate-500">
                  {filteredPlanAccounts.length} comptes du Plan Comptable OHADA Révisé
                </span>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="w-24 px-4 py-3">N° Compte</th>
                        <th className="px-3 py-3">Intitulé officiel SYSCOHADA</th>
                        <th className="w-28 px-3 py-3">Classe</th>
                        <th className="w-28 px-3 py-3">Sens normal</th>
                        <th className="w-44 px-4 py-3 text-right">Solde au {fmtDateFr(period.end)}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPlanAccounts.map(acc => {
                        const bal = closingBalanceByAccount.get(acc.code) ?? 0;
                        return (
                          <tr key={acc.code} className="hover:bg-slate-50/60">
                            <td className="px-4 py-2.5 font-mono font-bold text-slate-900">
                              {acc.code}
                            </td>
                            <td className="px-3 py-2.5 text-slate-800">{acc.label}</td>
                            <td className="px-3 py-2.5 text-slate-500">Classe {acc.classe}</td>
                            <td className="px-3 py-2.5 text-slate-500">
                              {acc.normalSide === 'debit' ? 'Débiteur' : 'Créditeur'}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                              {bal === 0 ? (
                                <span className="font-normal text-slate-300">—</span>
                              ) : (
                                <>
                                  {fmt(Math.abs(bal), currency)}{' '}
                                  <span className="font-mono text-[10px] text-slate-500">
                                    {bal > 0 ? 'D' : 'C'}
                                  </span>
                                </>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
