import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Banknote,
  Calendar,
  Search,
  RefreshCw,
  Printer,
  FileSpreadsheet,
  ArrowDownLeft,
  ArrowUpRight,
  FileText,
  ShoppingCart,
  Truck,
  Download,
  FileDown,
  Loader2,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { supabase } from '../lib/supabase';
import { wrapDocument, printInIframe } from '../lib/printEngine';
import { exportHtmlToPdf } from '../lib/pdf';
import {
  ALL_PAYMENT_METHODS,
  METHOD_LABELS,
  type CompanySettings,
  type Customer,
  type Invoice,
  type PaymentMethod,
  type Supplier,
} from '../types';
import type { Route } from '../App';

interface PaymentJournalPageProps {
  invoices: Invoice[];
  customers: Customer[];
  suppliers: Supplier[];
  settings: CompanySettings | null;
  locationId: string | null;
  currency: string;
  onNavigate: (r: Route) => void;
}

type PeriodPreset = 'today' | 'week' | 'month' | 'year' | 'all' | 'custom';
type SourceFilter = 'all' | 'inflows' | 'invoice' | 'pos' | 'supplier';

interface JournalEntry {
  id: string;
  date: string; // ISO or YYYY-MM-DD
  dateKey: string; // YYYY-MM-DD for filtering
  source: 'invoice' | 'pos' | 'supplier';
  direction: 'in' | 'out';
  documentNumber: string;
  documentId: string | null;
  partyName: string;
  partyId: string | null;
  method: PaymentMethod;
  amount: number;
  reference: string;
  notes: string;
}

function fmt(n: number, currency = 'FCFA') {
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(n))} ${currency}`;
}

function escHtml(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function csvCell(val: string | number): string {
  const str = String(val ?? '');
  if (/[;"\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function presetRange(preset: PeriodPreset): { from: string; to: string } {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (preset === 'today') {
    const s = toLocalDateStr(today);
    return { from: s, to: s };
  }
  if (preset === 'week') {
    const dayOfWeek = today.getDay() || 7;
    const from = new Date(today);
    from.setDate(today.getDate() - dayOfWeek + 1);
    return { from: toLocalDateStr(from), to: toLocalDateStr(today) };
  }
  if (preset === 'month') {
    const from = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: toLocalDateStr(from), to: toLocalDateStr(today) };
  }
  if (preset === 'year') {
    const from = new Date(now.getFullYear(), 0, 1);
    return { from: toLocalDateStr(from), to: toLocalDateStr(today) };
  }
  return { from: '', to: '' };
}

export function PaymentJournalPage({
  invoices,
  customers,
  suppliers,
  settings,
  locationId,
  currency,
  onNavigate,
}: PaymentJournalPageProps) {
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('month');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [methodFilter, setMethodFilter] = useState<string>('all');
  const [query, setQuery] = useState('');

  const [loading, setLoading] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [rawInvoicePayments, setRawInvoicePayments] = useState<
    Array<{
      id: string;
      customer_id: string;
      invoice_id: string | null;
      amount: number;
      method: PaymentMethod;
      payment_date: string;
      notes: string;
      created_at: string;
    }>
  >([]);
  const [rawPosSales, setRawPosSales] = useState<
    Array<{
      id: string;
      sale_number: string;
      total: number;
      created_at: string;
      customer_id: string | null;
      location_id?: string | null;
      customer?: { name: string } | null;
      payments?: Array<{
        id: string;
        method: PaymentMethod;
        amount: number;
        reference: string;
        created_at: string;
      }>;
    }>
  >([]);
  const [rawSupplierPayments, setRawSupplierPayments] = useState<
    Array<{
      id: string;
      supplier_id: string;
      delivery_note_id: string | null;
      amount: number;
      method: PaymentMethod;
      payment_date: string;
      notes: string;
      location_id: string | null;
      created_at: string;
      supplier?: { id: string; name: string } | null;
      delivery_note?: { id: string; note_number: string } | null;
    }>
  >([]);

  const hasLoadedRef = useRef(false);

  const fetchAllPayments = useCallback(async () => {
    if (!hasLoadedRef.current) setLoading(true);
    try {
      let posQuery = supabase
        .from('pos_sales')
        .select('id, sale_number, total, created_at, customer_id, location_id, customer:customers(name), payments:pos_payments(id, method, amount, reference, created_at)')
        .order('created_at', { ascending: false });
      if (locationId) {
        posQuery = posQuery.eq('location_id', locationId);
      }

      let supQuery = supabase
        .from('supplier_payments')
        .select('*, supplier:suppliers(id, name), delivery_note:delivery_notes(id, note_number)')
        .order('payment_date', { ascending: false });
      if (locationId) {
        supQuery = supQuery.eq('location_id', locationId);
      }

      const [invPayRes, posRes, supRes] = await Promise.all([
        supabase.from('payments').select('*').order('payment_date', { ascending: false }),
        posQuery,
        supQuery,
      ]);

      setRawInvoicePayments((invPayRes.data ?? []) as typeof rawInvoicePayments);
      setRawPosSales((posRes.data ?? []) as unknown as typeof rawPosSales);
      setRawSupplierPayments((supRes.data ?? []) as unknown as typeof rawSupplierPayments);
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }, [locationId]);

  useEffect(() => {
    void fetchAllPayments();
  }, [fetchAllPayments]);

  const invoiceMap = useMemo(() => {
    const m = new Map<string, Invoice>();
    for (const inv of invoices) m.set(inv.id, inv);
    return m;
  }, [invoices]);

  const customerMap = useMemo(() => {
    const m = new Map<string, Customer>();
    for (const c of customers) m.set(c.id, c);
    return m;
  }, [customers]);

  const supplierMap = useMemo(() => {
    const m = new Map<string, Supplier>();
    for (const s of suppliers) m.set(s.id, s);
    return m;
  }, [suppliers]);

  // Consolidate into unified journal entries
  const allEntries = useMemo<JournalEntry[]>(() => {
    const list: JournalEntry[] = [];

    // 1. Invoice / Client payments
    for (const p of rawInvoicePayments) {
      const inv = p.invoice_id ? invoiceMap.get(p.invoice_id) : undefined;
      const cust = customerMap.get(p.customer_id);

      // If filtering by boutique, ensure either invoice or customer belongs to the active boutique
      if (locationId) {
        if (p.invoice_id && !inv) continue;
        if (!p.invoice_id && cust && cust.location_id && cust.location_id !== locationId) continue;
      }

      const dateStr = p.payment_date || p.created_at || '';
      list.push({
        id: `inv-${p.id}`,
        date: p.payment_date?.length === 10 ? `${p.payment_date}T12:00:00` : dateStr,
        dateKey: dateStr.slice(0, 10),
        source: 'invoice',
        direction: 'in',
        documentNumber: inv?.invoice_number ?? 'Acompte client',
        documentId: inv?.id ?? null,
        partyName: cust?.name ?? inv?.customer?.name ?? 'Client',
        partyId: cust?.id ?? p.customer_id ?? null,
        method: p.method,
        amount: Number(p.amount) || 0,
        reference: '',
        notes: p.notes || '',
      });
    }

    // 2. POS Sale payments (net of cash change given back)
    for (const sale of rawPosSales) {
      const pays = sale.payments ?? [];
      if (pays.length === 0) continue;
      const totalTendered = pays.reduce((s, p) => s + (Number(p.amount) || 0), 0);
      let changeToDeduct = Math.max(0, totalTendered - (Number(sale.total) || 0));
      const partyName =
        sale.customer?.name ??
        (sale.customer_id ? customerMap.get(sale.customer_id)?.name : undefined) ??
        'Comptant';

      for (const p of pays) {
        let netAmount = Number(p.amount) || 0;
        let noteExtra = '';
        if (changeToDeduct > 0 && p.method === 'especes') {
          const deducted = Math.min(netAmount, changeToDeduct);
          netAmount -= deducted;
          changeToDeduct -= deducted;
          if (deducted > 0) {
            noteExtra = `Reçu : ${new Intl.NumberFormat('fr-FR').format(Number(p.amount))} • Monnaie : ${new Intl.NumberFormat('fr-FR').format(deducted)}`;
          }
        }
        if (netAmount <= 0) continue;

        const ts = p.created_at || sale.created_at || '';
        list.push({
          id: `pos-${p.id}`,
          date: ts,
          dateKey: ts.slice(0, 10),
          source: 'pos',
          direction: 'in',
          documentNumber: sale.sale_number,
          documentId: sale.id,
          partyName,
          partyId: sale.customer_id ?? null,
          method: p.method,
          amount: netAmount,
          reference: p.reference || '',
          notes: noteExtra,
        });
      }
    }

    // 3. Supplier payments (outflows)
    for (const sp of rawSupplierPayments) {
      const supName = sp.supplier?.name ?? supplierMap.get(sp.supplier_id)?.name ?? 'Fournisseur';
      const dateStr = sp.payment_date || sp.created_at || '';
      list.push({
        id: `sup-${sp.id}`,
        date: sp.payment_date?.length === 10 ? `${sp.payment_date}T12:00:00` : dateStr,
        dateKey: dateStr.slice(0, 10),
        source: 'supplier',
        direction: 'out',
        documentNumber: sp.delivery_note?.note_number ?? 'Règlement fourn.',
        documentId: sp.delivery_note_id ?? null,
        partyName: supName,
        partyId: sp.supplier_id,
        method: sp.method,
        amount: Number(sp.amount) || 0,
        reference: '',
        notes: sp.notes || '',
      });
    }

    list.sort((a, b) => b.date.localeCompare(a.date));
    return list;
  }, [rawInvoicePayments, rawPosSales, rawSupplierPayments, invoiceMap, customerMap, supplierMap, locationId]);

  const activeRange = periodPreset === 'custom' ? { from: dateFrom, to: dateTo } : presetRange(periodPreset);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allEntries.filter(e => {
      if (activeRange.from && e.dateKey < activeRange.from) return false;
      if (activeRange.to && e.dateKey > activeRange.to) return false;

      if (sourceFilter === 'inflows' && e.direction !== 'in') return false;
      if (sourceFilter === 'invoice' && e.source !== 'invoice') return false;
      if (sourceFilter === 'pos' && e.source !== 'pos') return false;
      if (sourceFilter === 'supplier' && e.source !== 'supplier') return false;

      if (methodFilter !== 'all' && e.method !== methodFilter) return false;

      if (q) {
        const methodLbl = (METHOD_LABELS[e.method] ?? e.method).toLowerCase();
        const hit =
          e.documentNumber.toLowerCase().includes(q) ||
          e.partyName.toLowerCase().includes(q) ||
          e.reference.toLowerCase().includes(q) ||
          e.notes.toLowerCase().includes(q) ||
          methodLbl.includes(q);
        if (!hit) return false;
      }

      return true;
    });
  }, [allEntries, activeRange, sourceFilter, methodFilter, query]);

  const summary = useMemo(() => {
    let totalIn = 0;
    let countIn = 0;
    let totalOut = 0;
    let countOut = 0;
    let invoiceIn = 0;
    let posIn = 0;

    const byMethod = new Map<PaymentMethod, { inAmount: number; outAmount: number; count: number }>();

    for (const e of filteredEntries) {
      if (e.direction === 'in') {
        totalIn += e.amount;
        countIn += 1;
        if (e.source === 'invoice') invoiceIn += e.amount;
        if (e.source === 'pos') posIn += e.amount;
      } else {
        totalOut += e.amount;
        countOut += 1;
      }

      const cur = byMethod.get(e.method) ?? { inAmount: 0, outAmount: 0, count: 0 };
      if (e.direction === 'in') cur.inAmount += e.amount;
      else cur.outAmount += e.amount;
      cur.count += 1;
      byMethod.set(e.method, cur);
    }

    const methodBreakdown = ALL_PAYMENT_METHODS
      .map(m => {
        const stats = byMethod.get(m.value);
        if (!stats) return null;
        return {
          ...m,
          inAmount: stats.inAmount,
          outAmount: stats.outAmount,
          netAmount: stats.inAmount - stats.outAmount,
          count: stats.count,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => (b.inAmount + b.outAmount) - (a.inAmount + a.outAmount));

    return {
      totalIn,
      countIn,
      totalOut,
      countOut,
      invoiceIn,
      posIn,
      netBalance: totalIn - totalOut,
      methodBreakdown,
    };
  }, [filteredEntries]);

  function formatEntryDateLabel(e: JournalEntry): string {
    return e.source === 'pos' && e.date.length > 10
      ? new Date(e.date).toLocaleString('fr-FR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : new Date(e.dateKey + 'T00:00:00').toLocaleDateString('fr-FR');
  }

  function exportCsv() {
    const headers = [
      'Date',
      'Date comptable',
      'Origine',
      'Sens',
      'N° Pièce',
      'Tiers',
      'Mode de règlement',
      'Référence',
      'Notes',
      'Encaissement',
      'Décaissement',
      'Montant signé',
      'Devise',
    ];

    const lines = [headers.map(csvCell).join(';')];

    for (const e of filteredEntries) {
      const originLbl = e.source === 'pos' ? 'Caisse (POS)' : e.source === 'invoice' ? 'Facture client' : 'Fournisseur';
      const sensLbl = e.direction === 'in' ? 'Encaissement' : 'Décaissement';
      const inAmt = e.direction === 'in' ? Math.round(e.amount) : 0;
      const outAmt = e.direction === 'out' ? Math.round(e.amount) : 0;
      const signedAmt = e.direction === 'in' ? Math.round(e.amount) : -Math.round(e.amount);

      lines.push(
        [
          formatEntryDateLabel(e),
          e.dateKey,
          originLbl,
          sensLbl,
          e.documentNumber,
          e.partyName,
          METHOD_LABELS[e.method] ?? e.method,
          e.reference || '',
          e.notes || '',
          inAmt,
          outAmt,
          signedAmt,
          currency,
        ]
          .map(csvCell)
          .join(';'),
      );
    }

    // UTF-8 BOM ensures proper display of French accents and semicolon columns in Excel / LibreOffice
    const csvContent = '\uFEFF' + lines.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = toLocalDateStr(new Date());
    link.href = url;
    link.download = `Journal_Reglements_${stamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportExcel() {
    const rows = filteredEntries.map(e => ({
      Date: formatEntryDateLabel(e),
      'Date comptable': e.dateKey,
      Origine: e.source === 'pos' ? 'Caisse (POS)' : e.source === 'invoice' ? 'Facture client' : 'Fournisseur',
      Sens: e.direction === 'in' ? 'Encaissement' : 'Décaissement',
      'N° Pièce': e.documentNumber,
      Tiers: e.partyName,
      'Mode de règlement': METHOD_LABELS[e.method] ?? e.method,
      Référence: e.reference || '',
      Notes: e.notes || '',
      Encaissement: e.direction === 'in' ? Math.round(e.amount) : 0,
      Décaissement: e.direction === 'out' ? Math.round(e.amount) : 0,
      'Montant signé': e.direction === 'in' ? Math.round(e.amount) : -Math.round(e.amount),
      Devise: currency,
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Journal des règlements');
    const stamp = toLocalDateStr(new Date());
    XLSX.writeFile(wb, `Journal_Reglements_${stamp}.xlsx`);
  }

  function buildJournalReportHtml(): string {
    const periodText =
      activeRange.from || activeRange.to
        ? `Période : ${activeRange.from ? new Date(activeRange.from + 'T00:00:00').toLocaleDateString('fr-FR') : 'Début'} au ${activeRange.to ? new Date(activeRange.to + 'T00:00:00').toLocaleDateString('fr-FR') : "Aujourd'hui"}`
        : 'Toutes les périodes';

    const sourceLabels: Record<SourceFilter, string> = {
      all: 'Toutes origines',
      inflows: 'Encaissements uniquement',
      pos: 'Caisse (POS)',
      invoice: 'Factures clients',
      supplier: 'Fournisseurs',
    };
    const filterParts = [periodText, sourceLabels[sourceFilter]];
    if (methodFilter !== 'all') {
      filterParts.push(`Mode : ${METHOD_LABELS[methodFilter as PaymentMethod] ?? methodFilter}`);
    }
    if (query.trim()) {
      filterParts.push(`Recherche : « ${query.trim()} »`);
    }

    const methodBadgesHtml = summary.methodBreakdown
      .map(
        m =>
          `<span style="display:inline-block;margin:2px 6px 2px 0;padding:3px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#f8fafc;font-size:10px;color:#334155"><b>${escHtml(m.label)}</b> (${m.count}) : ${escHtml(fmt(m.inAmount > 0 && m.outAmount === 0 ? m.inAmount : m.netAmount, currency))}</span>`,
      )
      .join('');

    const rowsHtml = filteredEntries
      .map(e => {
        const dt = formatEntryDateLabel(e);
        const src = e.source === 'pos' ? 'Caisse' : e.source === 'invoice' ? 'Facture' : 'Fournisseur';
        const sign = e.direction === 'in' ? '+' : '−';
        const color = e.direction === 'in' ? '#047857' : '#b91c1c';
        return `<tr class="doc-row">
          <td style="padding:6px;border-bottom:1px solid #e2e8f0;white-space:nowrap">${escHtml(dt)}</td>
          <td style="padding:6px;border-bottom:1px solid #e2e8f0">${escHtml(src)}</td>
          <td style="padding:6px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-weight:600">${escHtml(e.documentNumber)}</td>
          <td style="padding:6px;border-bottom:1px solid #e2e8f0">${escHtml(e.partyName)}</td>
          <td style="padding:6px;border-bottom:1px solid #e2e8f0">${escHtml(METHOD_LABELS[e.method] ?? e.method)}</td>
          <td style="padding:6px;border-bottom:1px solid #e2e8f0;color:#475569">${escHtml([e.reference, e.notes].filter(Boolean).join(' — ') || '—')}</td>
          <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;color:${color};white-space:nowrap">${sign} ${escHtml(fmt(e.amount, currency))}</td>
        </tr>`;
      })
      .join('');

    return `
      <div style="font-family:'Plus Jakarta Sans','Segoe UI',Arial,sans-serif;color:#0f172a;padding:8px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:12px;margin-bottom:14px">
          <div>
            <h1 style="margin:0;font-size:20px;font-weight:800">JOURNAL DES RÈGLEMENTS</h1>
            <p style="margin:4px 0 0;font-size:11.5px;color:#475569">${escHtml(settings?.name ?? 'StockLite')} • ${escHtml(filterParts.join(' • '))}</p>
          </div>
          <div style="text-align:right;font-size:10.5px;color:#64748b">
            Édité le ${escHtml(new Date().toLocaleString('fr-FR'))}<br/>
            <b>${filteredEntries.length}</b> opération${filteredEntries.length > 1 ? 's' : ''}
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px">
          <div style="border:1px solid #cbd5e1;border-radius:8px;padding:9px 10px">
            <div style="font-size:9.5px;text-transform:uppercase;color:#64748b;font-weight:700">Encaissements (${summary.countIn})</div>
            <div style="font-size:14px;font-weight:800;color:#047857;margin-top:3px">${escHtml(fmt(summary.totalIn, currency))}</div>
          </div>
          <div style="border:1px solid #cbd5e1;border-radius:8px;padding:9px 10px">
            <div style="font-size:9.5px;text-transform:uppercase;color:#64748b;font-weight:700">Caisse vs Factures</div>
            <div style="font-size:10.5px;color:#334155;margin-top:3px">POS : <b>${escHtml(fmt(summary.posIn, currency))}</b><br/>Fact. : <b>${escHtml(fmt(summary.invoiceIn, currency))}</b></div>
          </div>
          <div style="border:1px solid #cbd5e1;border-radius:8px;padding:9px 10px">
            <div style="font-size:9.5px;text-transform:uppercase;color:#64748b;font-weight:700">Décaissements (${summary.countOut})</div>
            <div style="font-size:14px;font-weight:800;color:#b91c1c;margin-top:3px">${escHtml(fmt(summary.totalOut, currency))}</div>
          </div>
          <div style="border:1px solid #cbd5e1;border-radius:8px;padding:9px 10px">
            <div style="font-size:9.5px;text-transform:uppercase;color:#64748b;font-weight:700">Solde Net</div>
            <div style="font-size:14px;font-weight:800;color:${summary.netBalance >= 0 ? '#1d4ed8' : '#b91c1c'};margin-top:3px">${escHtml(fmt(summary.netBalance, currency))}</div>
          </div>
        </div>

        ${methodBadgesHtml ? `<div style="margin-bottom:14px"><div style="font-size:9.5px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:4px">Répartition par mode de règlement</div>${methodBadgesHtml}</div>` : ''}

        <table style="width:100%;border-collapse:collapse;font-size:10.5px">
          <thead>
            <tr style="background:#f1f5f9;border-bottom:2px solid #cbd5e1;text-align:left">
              <th style="padding:7px 6px">Date</th>
              <th style="padding:7px 6px">Origine</th>
              <th style="padding:7px 6px">Pièce</th>
              <th style="padding:7px 6px">Tiers</th>
              <th style="padding:7px 6px">Mode</th>
              <th style="padding:7px 6px">Réf. / Notes</th>
              <th style="padding:7px 6px;text-align:right">Montant</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml || '<tr><td colspan="7" style="padding:20px;text-align:center;color:#94a3b8">Aucun règlement sur la période</td></tr>'}
          </tbody>
          ${filteredEntries.length > 0 ? `<tfoot>
            <tr style="background:#f8fafc;font-weight:800;border-top:2px solid #cbd5e1">
              <td colspan="6" style="padding:8px 6px;color:#0f172a">SOLDE NET DE LA SÉLECTION (${filteredEntries.length} règlement${filteredEntries.length > 1 ? 's' : ''})</td>
              <td style="padding:8px 6px;text-align:right;color:${summary.netBalance >= 0 ? '#1d4ed8' : '#b91c1c'};white-space:nowrap">${escHtml(fmt(summary.netBalance, currency))}</td>
            </tr>
          </tfoot>` : ''}
        </table>
      </div>
    `;
  }

  async function exportPdf() {
    if (filteredEntries.length === 0) return;
    setExportingPdf(true);
    try {
      const bodyHtml = buildJournalReportHtml();
      const stamp = toLocalDateStr(new Date());
      await exportHtmlToPdf(bodyHtml, `Journal_Reglements_${stamp}.pdf`, 'a4');
    } finally {
      setExportingPdf(false);
    }
  }

  function handlePrint() {
    const bodyHtml = buildJournalReportHtml();
    printInIframe(
      wrapDocument(bodyHtml, {
        format: 'a4',
        title: 'Journal des règlements',
        printOnly: true,
      }),
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 lg:text-2xl">Journal des règlements</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Suivi centralisé des encaissements clients, ventes caisse et règlements fournisseurs
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => { void fetchAllPayments(); }}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualiser</span>
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={filteredEntries.length === 0}
            title="Exporter le journal filtré au format CSV (compatible Excel et logiciels comptables)"
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-40 transition"
          >
            <Download className="h-3.5 w-3.5 text-slate-600" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => void exportPdf()}
            disabled={filteredEntries.length === 0 || exportingPdf}
            title="Télécharger l'état PDF du journal des règlements"
            className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 transition"
          >
            {exportingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
            <span>PDF</span>
          </button>
          <button
            type="button"
            onClick={exportExcel}
            disabled={filteredEntries.length === 0}
            title="Exporter le journal filtré au format Excel (.xlsx)"
            className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40 transition"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            disabled={filteredEntries.length === 0}
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-blue-500 disabled:opacity-40 transition"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Imprimer</span>
          </button>
        </div>
      </div>

      {/* Period & Source filters */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 mr-1">
            <Calendar className="h-4 w-4" />
            <span>Période :</span>
          </div>
          <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
            {(
              [
                ['today', "Aujourd'hui"],
                ['week', 'Semaine'],
                ['month', 'Mois'],
                ['year', 'Année'],
                ['all', 'Toute'],
                ['custom', 'Personnalisée'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => {
                  setPeriodPreset(val);
                  if (val !== 'custom') {
                    setDateFrom('');
                    setDateTo('');
                  }
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  periodPreset === val ? 'bg-blue-600 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {periodPreset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={dateFrom}
                onChange={e => setDateFrom(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
              />
              <span className="text-xs text-slate-400">→</span>
              <input
                type="date"
                value={dateTo}
                onChange={e => setDateTo(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="N° pièce, client, fournisseur, réf.…"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs sm:text-sm text-slate-800 placeholder-slate-400 outline-none focus:border-blue-500 focus:bg-white transition"
            />
          </div>

          {/* Source filter */}
          <select
            value={sourceFilter}
            onChange={e => setSourceFilter(e.target.value as SourceFilter)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 outline-none focus:border-blue-500 focus:bg-white transition"
          >
            <option value="all">Toutes les origines</option>
            <option value="inflows">Encaissements uniquement (Caisse + Factures)</option>
            <option value="pos">Ventes Caisse (POS)</option>
            <option value="invoice">Règlements Factures / Clients</option>
            <option value="supplier">Décaissements Fournisseurs</option>
          </select>

          {/* Payment method filter */}
          <select
            value={methodFilter}
            onChange={e => setMethodFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 outline-none focus:border-blue-500 focus:bg-white transition"
          >
            <option value="all">Tous les modes de règlement</option>
            {ALL_PAYMENT_METHODS.map(m => (
              <option key={m.value} value={m.value}>
                {m.icon} {m.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-slate-500">Total Encaissements</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600">
              <ArrowDownLeft className="h-4 w-4" />
            </div>
          </div>
          <p className="text-xl font-bold tabular-nums text-emerald-600">{fmt(summary.totalIn, currency)}</p>
          <p className="mt-1 text-xs text-slate-400">
            {summary.countIn} règlement{summary.countIn > 1 ? 's' : ''} entrant{summary.countIn > 1 ? 's' : ''}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-slate-500">Détail Entrées</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-500/15 text-blue-600">
              <Banknote className="h-4 w-4" />
            </div>
          </div>
          <div className="space-y-1 pt-0.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Caisse (POS)</span>
              <span className="font-bold tabular-nums text-slate-800">{fmt(summary.posIn, currency)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Factures clients</span>
              <span className="font-bold tabular-nums text-slate-800">{fmt(summary.invoiceIn, currency)}</span>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-slate-500">Règlements Fournisseurs</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-red-500/15 text-red-600">
              <ArrowUpRight className="h-4 w-4" />
            </div>
          </div>
          <p className="text-xl font-bold tabular-nums text-red-600">{fmt(summary.totalOut, currency)}</p>
          <p className="mt-1 text-xs text-slate-400">
            {summary.countOut} décaissement{summary.countOut > 1 ? 's' : ''}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-slate-500">Solde Net Règlements</span>
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600">
              <Banknote className="h-4 w-4" />
            </div>
          </div>
          <p className={`text-xl font-bold tabular-nums ${summary.netBalance >= 0 ? 'text-slate-900' : 'text-red-600'}`}>
            {fmt(summary.netBalance, currency)}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {filteredEntries.length} opération{filteredEntries.length > 1 ? 's' : ''} affichée{filteredEntries.length > 1 ? 's' : ''}
          </p>
        </div>
      </div>

      {/* Breakdown by payment method (clickable quick filter) */}
      {summary.methodBreakdown.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Répartition par mode de règlement
            </h2>
            {methodFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setMethodFilter('all')}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                Réinitialiser le filtre
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {summary.methodBreakdown.map(m => {
              const active = methodFilter === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setMethodFilter(active ? 'all' : m.value)}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                    active
                      ? 'border-blue-500 bg-blue-50 text-blue-900 shadow-2xs'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <span>{m.icon}</span>
                  <span className="font-semibold">{m.label}</span>
                  <span className="rounded-full bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-500 border border-slate-200">
                    {m.count}
                  </span>
                  <span className="font-bold tabular-nums text-slate-900">
                    {fmt(m.inAmount > 0 && m.outAmount === 0 ? m.inAmount : m.netAmount, currency)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Journal Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-blue-600 border-t-transparent" />
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="py-16 text-center">
            <Banknote className="mx-auto mb-2 h-9 w-9 text-slate-300" />
            <p className="text-sm font-semibold text-slate-500">Aucun règlement trouvé sur cette sélection</p>
            <p className="mt-0.5 text-xs text-slate-400">Modifiez la période ou les filtres pour afficher d’autres opérations.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-xs lg:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3 pl-5">Date</th>
                  <th className="px-4 py-3">Origine</th>
                  <th className="px-4 py-3">N° Pièce</th>
                  <th className="px-4 py-3">Tiers</th>
                  <th className="px-4 py-3">Mode de règlement</th>
                  <th className="px-4 py-3">Réf. / Observation</th>
                  <th className="px-4 py-3 pr-5 text-right">Montant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEntries.map(entry => {
                  const methodMeta = ALL_PAYMENT_METHODS.find(m => m.value === entry.method);
                  const formattedDate =
                    entry.source === 'pos' && entry.date.length > 10
                      ? new Date(entry.date).toLocaleString('fr-FR', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : new Date(entry.dateKey + 'T00:00:00').toLocaleDateString('fr-FR');

                  return (
                    <tr key={entry.id} className="bg-white hover:bg-slate-50/80 transition">
                      <td className="px-4 py-3 pl-5 tabular-nums text-slate-600 whitespace-nowrap">
                        {formattedDate}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {entry.source === 'pos' ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                            <ShoppingCart className="h-3 w-3" />
                            Caisse
                          </span>
                        ) : entry.source === 'invoice' ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 ring-1 ring-blue-200">
                            <FileText className="h-3 w-3" />
                            Facture
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                            <Truck className="h-3 w-3" />
                            Fournisseur
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-bold whitespace-nowrap">
                        {entry.source === 'invoice' && entry.documentId ? (
                          <button
                            type="button"
                            onClick={() => onNavigate({ page: 'invoice-detail', id: entry.documentId! })}
                            className="text-blue-600 hover:underline"
                          >
                            {entry.documentNumber}
                          </button>
                        ) : (
                          <span className="text-slate-700">{entry.documentNumber}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800 max-w-[180px] truncate">
                        {entry.source !== 'supplier' && entry.partyId && customerMap.has(entry.partyId) ? (
                          <button
                            type="button"
                            onClick={() => onNavigate({ page: 'customer-detail', id: entry.partyId! })}
                            className="hover:text-blue-600 hover:underline text-left truncate max-w-full"
                          >
                            {entry.partyName}
                          </button>
                        ) : (
                          entry.partyName
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700">
                          <span>{methodMeta?.icon ?? '💰'}</span>
                          <span>{methodMeta?.label ?? entry.method}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-500 max-w-[220px] truncate">
                        {[entry.reference, entry.notes].filter(Boolean).join(' • ') || '—'}
                      </td>
                      <td
                        className={`px-4 py-3 pr-5 text-right font-bold tabular-nums whitespace-nowrap ${
                          entry.direction === 'in' ? 'text-emerald-600' : 'text-red-600'
                        }`}
                      >
                        {entry.direction === 'in' ? '+ ' : '− '}
                        {fmt(entry.amount, currency)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold">
                  <td colSpan={6} className="px-4 py-3 pl-5 text-slate-700">
                    Solde net de la sélection ({filteredEntries.length} règlement{filteredEntries.length > 1 ? 's' : ''})
                  </td>
                  <td
                    className={`px-4 py-3 pr-5 text-right tabular-nums ${
                      summary.netBalance >= 0 ? 'text-blue-600' : 'text-red-600'
                    }`}
                  >
                    {fmt(summary.netBalance, currency)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
