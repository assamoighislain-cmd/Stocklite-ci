import { useEffect, useMemo, useRef, useState } from 'react';
import {
  TrendingUp,
  AlertCircle,
  Users,
  Clock,
  ArrowRight,
  PlusCircle,
  ShoppingCart,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  BarChart3,
  Bell,
  BellRing,
  Truck,
  X,
  Check,
  Plus,
  FileDown,
  EyeOff,
  RotateCcw,
  Building2,
  CheckCircle2,
  Search,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import type {
  Invoice,
  Customer,
  Product,
  PosSale,
  Supplier,
  SalesLocation,
  DeliveryNote,
} from '../types';
import type { Route } from '../App';
import { StatusBadge } from './StatusBadge';
import { fmtQty } from '../lib/format';
import { exportHtmlToPdf } from '../lib/pdf';
import { translateError } from '../lib/translateError';
import { supabase } from '../lib/supabase';

export interface SupplyRequestInput {
  note_number: string;
  supplier_id: string;
  location_id: string | null;
  note_date: string;
  notes: string;
  items: {
    product_id: string;
    location_id: string | null;
    quantity: number;
    unit_cost: number;
  }[];
}

export interface QuickSupplierInput {
  name: string;
  phone: string;
  email: string;
  address: string;
  active: boolean;
}

interface DashboardProps {
  invoices: Invoice[];
  customers: Customer[];
  products: Product[];
  posSales: PosSale[];
  currency: string;
  onNavigate: (r: Route) => void;
  suppliers?: Supplier[];
  locations?: SalesLocation[];
  activeLocationId?: string | null;
  existingNotesCount?: number;
  companyName?: string;
  canManageSupply?: boolean;
  onCreateSupplyRequest?: (input: SupplyRequestInput) => Promise<DeliveryNote>;
  onSaveSupplier?: (input: QuickSupplierInput) => Promise<Supplier>;
}

interface MonthlySalesPoint {
  key: string;
  shortLabel: string;
  fullLabel: string;
  posRevenue: number;
  invoiceRevenue: number;
  totalRevenue: number;
  posCount: number;
  invoiceCount: number;
}

interface CriticalStockAlert {
  product: Product;
  severity: 'rupture' | 'critique';
  signature: string;
  defaultSupplierId: string | null;
  defaultSupplierName: string | null;
  suggestedQty: number;
  defaultUnitCost: number;
}

const DISMISSED_ALERTS_STORAGE_KEY = 'facturation_dismissed_stock_alerts_v1';

function loadDismissedSignatures(): Set<string> {
  try {
    const raw = localStorage.getItem(DISMISSED_ALERTS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveDismissedSignatures(signatures: Set<string>) {
  try {
    localStorage.setItem(DISMISSED_ALERTS_STORAGE_KEY, JSON.stringify([...signatures]));
  } catch {
    // ignore storage quota errors
  }
}

function fmt(n: number, currency: string) {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n) + ' ' + currency;
}

function fmtCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) {
    return (n / 1_000_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Md';
  }
  if (abs >= 1_000_000) {
    return (n / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' M';
  }
  if (abs >= 1_000) {
    return (n / 1_000).toLocaleString('fr-FR', { maximumFractionDigits: 0 }) + ' k';
  }
  return String(Math.round(n));
}

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function computeSuggestedOrderQty(product: Product): number {
  const current = Math.max(0, Number(product.stock_quantity) || 0);
  const threshold = Math.max(0, Number(product.stock_min) || 0);
  const target = threshold > 0 ? threshold * 2 : 10;
  return Math.max(1, Math.ceil(target - current));
}

function resolveSupplierUnitCost(product: Product, supplierId: string | null): number {
  if (supplierId && product.suppliers && product.suppliers.length > 0) {
    const match = product.suppliers.find(s => s.supplier_id === supplierId);
    if (match && match.supply_price !== null && Number(match.supply_price) > 0) {
      return Number(match.supply_price);
    }
  }
  const def = product.suppliers?.find(s => s.is_default) ?? product.suppliers?.[0];
  if (def && def.supply_price !== null && Number(def.supply_price) > 0) {
    return Number(def.supply_price);
  }
  return Math.max(0, Number(product.purchase_price) || 0);
}

function buildSupplyRequestPdfHtml(params: {
  companyName: string;
  noteNumber: string;
  noteDate: string;
  supplierName: string;
  supplierPhone?: string;
  supplierEmail?: string;
  locationName?: string | null;
  notes: string;
  currency: string;
  lines: {
    name: string;
    reference: string | null;
    unit: string;
    currentStock: number;
    stockMin: number;
    quantity: number;
    unitCost: number;
  }[];
}): string {
  const formattedDate = params.noteDate
    ? new Date(params.noteDate).toLocaleDateString('fr-FR', { dateStyle: 'long' })
    : new Date().toLocaleDateString('fr-FR', { dateStyle: 'long' });

  const totalAmount = params.lines.reduce((sum, l) => sum + l.quantity * l.unitCost, 0);
  const totalQty = params.lines.reduce((sum, l) => sum + l.quantity, 0);

  const rowsHtml = params.lines
    .map((line, index) => {
      const lineTotal = line.quantity * line.unitCost;
      return `
        <tr class="doc-row" style="border-bottom:1px solid #e2e8f0;">
          <td style="padding:8px 10px;font-size:12px;color:#475569;text-align:center;">${index + 1}</td>
          <td style="padding:8px 10px;font-size:12px;color:#0f172a;font-weight:600;">
            ${escapeHtml(line.name)}
            ${line.reference ? `<div style="font-size:10px;color:#64748b;font-weight:400;">Réf : ${escapeHtml(line.reference)}</div>` : ''}
          </td>
          <td style="padding:8px 10px;font-size:11px;color:#dc2626;text-align:right;font-variant-numeric:tabular-nums;">
            ${escapeHtml(fmtQty(line.currentStock))} / ${escapeHtml(fmtQty(line.stockMin))} ${escapeHtml(line.unit)}
          </td>
          <td style="padding:8px 10px;font-size:12px;color:#0f172a;font-weight:700;text-align:right;font-variant-numeric:tabular-nums;">
            ${escapeHtml(fmtQty(line.quantity))} ${escapeHtml(line.unit)}
          </td>
          <td style="padding:8px 10px;font-size:12px;color:#334155;text-align:right;font-variant-numeric:tabular-nums;">
            ${escapeHtml(fmt(line.unitCost, params.currency))}
          </td>
          <td style="padding:8px 10px;font-size:12px;color:#0f172a;font-weight:700;text-align:right;font-variant-numeric:tabular-nums;">
            ${escapeHtml(fmt(lineTotal, params.currency))}
          </td>
        </tr>
      `;
    })
    .join('');

  return `
    <div style="font-family:'Segoe UI',system-ui,-apple-system,sans-serif;color:#0f172a;padding:12px;">
      <div class="doc-section" style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:14px;margin-bottom:18px;">
        <div>
          <div style="font-size:18px;font-weight:800;letter-spacing:-0.02em;">${escapeHtml(params.companyName || 'Entreprise')}</div>
          ${params.locationName ? `<div style="font-size:12px;color:#475569;margin-top:3px;">Destination : ${escapeHtml(params.locationName)}</div>` : ''}
        </div>
        <div style="text-align:right;">
          <div style="font-size:16px;font-weight:800;color:#1d4ed8;text-transform:uppercase;">Demande d'approvisionnement</div>
          <div style="font-size:13px;font-weight:700;margin-top:3px;">N° ${escapeHtml(params.noteNumber)}</div>
          <div style="font-size:11px;color:#64748b;margin-top:2px;">Date : ${escapeHtml(formattedDate)}</div>
        </div>
      </div>

      <div class="doc-section" style="display:flex;justify-content:space-between;gap:16px;margin-bottom:18px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;">
        <div>
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;letter-spacing:0.04em;">Fournisseur destinataire</div>
          <div style="font-size:14px;font-weight:700;color:#0f172a;margin-top:3px;">${escapeHtml(params.supplierName)}</div>
          ${params.supplierPhone ? `<div style="font-size:11px;color:#475569;margin-top:2px;">Tél : ${escapeHtml(params.supplierPhone)}</div>` : ''}
          ${params.supplierEmail ? `<div style="font-size:11px;color:#475569;margin-top:1px;">Email : ${escapeHtml(params.supplierEmail)}</div>` : ''}
        </div>
        <div style="text-align:right;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;letter-spacing:0.04em;">Récapitulatif</div>
          <div style="font-size:12px;color:#334155;margin-top:4px;">Références : <strong>${params.lines.length}</strong></div>
          <div style="font-size:12px;color:#334155;margin-top:2px;">Quantité totale : <strong>${escapeHtml(fmtQty(totalQty))}</strong></div>
        </div>
      </div>

      <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
        <thead>
          <tr style="background:#0f172a;color:#ffffff;">
            <th style="padding:9px 10px;font-size:11px;text-align:center;width:38px;">#</th>
            <th style="padding:9px 10px;font-size:11px;text-align:left;">Désignation</th>
            <th style="padding:9px 10px;font-size:11px;text-align:right;">Stock / Seuil</th>
            <th style="padding:9px 10px;font-size:11px;text-align:right;">Qté demandée</th>
            <th style="padding:9px 10px;font-size:11px;text-align:right;">P.U. estimé</th>
            <th style="padding:9px 10px;font-size:11px;text-align:right;">Montant HT</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
        <tfoot>
          <tr style="background:#f1f5f9;border-top:2px solid #0f172a;">
            <td colspan="5" style="padding:10px;font-size:13px;font-weight:700;text-align:right;color:#0f172a;">Total estimé de la demande</td>
            <td style="padding:10px;font-size:14px;font-weight:800;text-align:right;color:#0f172a;font-variant-numeric:tabular-nums;">
              ${escapeHtml(fmt(totalAmount, params.currency))}
            </td>
          </tr>
        </tfoot>
      </table>

      ${
        params.notes.trim()
          ? `<div class="doc-section" style="border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;margin-bottom:24px;font-size:11px;color:#334155;">
              <strong style="color:#0f172a;">Observations :</strong> ${escapeHtml(params.notes.trim())}
            </div>`
          : ''
      }

      <div class="doc-section" style="display:flex;justify-content:space-between;margin-top:32px;font-size:11px;color:#475569;">
        <div style="width:45%;border-top:1px solid #cbd5e1;padding-top:8px;text-align:center;">Signature Demandeur / Responsable</div>
        <div style="width:45%;border-top:1px solid #cbd5e1;padding-top:8px;text-align:center;">Visa Fournisseur</div>
      </div>
    </div>
  `;
}

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  color,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ElementType;
  color: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card transition hover:shadow-card-lg lg:p-6">
      <div className="mb-2 flex items-center justify-between lg:mb-3">
        <p className="text-xs font-semibold text-slate-600 lg:text-[13.5px]">{label}</p>
        <div className={`flex h-8 w-8 items-center justify-center rounded-xl lg:h-10 lg:w-10 ${color}`}>
          <Icon className="h-4 w-4 lg:h-5 lg:w-5" />
        </div>
      </div>
      <p className="text-xl font-bold tracking-tight tabular-nums text-slate-900 lg:text-2xl">{value}</p>
      {sub && <p className="mt-1 text-xs text-slate-500 lg:mt-1.5">{sub}</p>}
    </div>
  );
}

export function Dashboard({
  invoices,
  customers,
  products,
  posSales,
  currency,
  onNavigate,
  suppliers = [],
  locations = [],
  activeLocationId = null,
  existingNotesCount = 0,
  companyName = '',
  canManageSupply = false,
  onCreateSupplyRequest,
  onSaveSupplier,
}: DashboardProps) {
  const [periodMonths, setPeriodMonths] = useState<6 | 12>(12);
  const [chartType, setChartType] = useState<'area' | 'bar'>('area');

  // Critical stock notification & supply request states
  const [notifOpen, setNotifOpen] = useState(false);
  const [dismissedSignatures, setDismissedSignatures] = useState<Set<string>>(() => loadDismissedSignatures());
  const [alertFilter, setAlertFilter] = useState<'all' | 'rupture' | 'critique'>('all');
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [supplyModalTargetIds, setSupplyModalTargetIds] = useState<string[] | null>(null);
  const [createdSupplyNotice, setCreatedSupplyNotice] = useState<{
    note: DeliveryNote;
    supplierName: string;
    supplierPhone?: string;
    supplierEmail?: string;
    locationName?: string | null;
    lines: {
      name: string;
      reference: string | null;
      unit: string;
      currentStock: number;
      stockMin: number;
      quantity: number;
      unitCost: number;
    }[];
  } | null>(null);
  const [downloadingNoticePdf, setDownloadingNoticePdf] = useState(false);

  const notifRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!notifOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setNotifOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [notifOpen]);

  const supplierMap = useMemo(() => {
    const map = new Map<string, Supplier>();
    for (const s of suppliers) map.set(s.id, s);
    return map;
  }, [suppliers]);

  const criticalAlerts = useMemo<CriticalStockAlert[]>(() => {
    return products
      .filter(p => p.track_stock && p.active && p.stock_quantity <= p.stock_min)
      .map<CriticalStockAlert>(product => {
        const severity = product.stock_quantity <= 0 ? 'rupture' : 'critique';
        const defaultLink = product.suppliers?.find(s => s.is_default) ?? product.suppliers?.[0] ?? null;
        const defaultSupplierId = defaultLink?.supplier_id ?? null;
        const defaultSupplierName =
          defaultLink?.supplier?.name ??
          (defaultSupplierId ? supplierMap.get(defaultSupplierId)?.name ?? null : null);
        return {
          product,
          severity,
          signature: `${product.id}:${product.stock_quantity}:${product.stock_min}`,
          defaultSupplierId,
          defaultSupplierName,
          suggestedQty: computeSuggestedOrderQty(product),
          defaultUnitCost: resolveSupplierUnitCost(product, defaultSupplierId),
        };
      })
      .sort((a, b) => {
        if (a.severity !== b.severity) return a.severity === 'rupture' ? -1 : 1;
        const ratioA = a.product.stock_quantity / Math.max(1, a.product.stock_min);
        const ratioB = b.product.stock_quantity / Math.max(1, b.product.stock_min);
        if (ratioA !== ratioB) return ratioA - ratioB;
        return a.product.name.localeCompare(b.product.name, 'fr');
      });
  }, [products, supplierMap]);

  const unreadAlerts = useMemo(
    () => criticalAlerts.filter(a => !dismissedSignatures.has(a.signature)),
    [criticalAlerts, dismissedSignatures],
  );

  const dismissedCount = criticalAlerts.length - unreadAlerts.length;
  const ruptureCount = useMemo(
    () => criticalAlerts.filter(a => a.severity === 'rupture').length,
    [criticalAlerts],
  );
  const thresholdCount = criticalAlerts.length - ruptureCount;

  const filteredAlerts = useMemo(() => {
    if (alertFilter === 'rupture') return criticalAlerts.filter(a => a.severity === 'rupture');
    if (alertFilter === 'critique') return criticalAlerts.filter(a => a.severity === 'critique');
    return criticalAlerts;
  }, [criticalAlerts, alertFilter]);

  const displayedAlerts = showAllAlerts ? filteredAlerts : filteredAlerts.slice(0, 6);

  function dismissAlert(signature: string) {
    setDismissedSignatures(prev => {
      const next = new Set(prev);
      next.add(signature);
      saveDismissedSignatures(next);
      return next;
    });
  }

  function dismissAllAlerts() {
    setDismissedSignatures(prev => {
      const next = new Set(prev);
      for (const a of criticalAlerts) next.add(a.signature);
      saveDismissedSignatures(next);
      return next;
    });
  }

  function restoreDismissedAlerts() {
    const empty = new Set<string>();
    setDismissedSignatures(empty);
    saveDismissedSignatures(empty);
  }

  function openSupplyModalForProduct(productId: string) {
    setNotifOpen(false);
    setSupplyModalTargetIds([productId]);
  }

  function openSupplyModalForAll(productIds?: string[]) {
    setNotifOpen(false);
    const ids =
      productIds && productIds.length > 0
        ? productIds
        : criticalAlerts.map(a => a.product.id);
    setSupplyModalTargetIds(ids);
  }

  async function handleDownloadCreatedNoticePdf() {
    if (!createdSupplyNotice) return;
    setDownloadingNoticePdf(true);
    try {
      const html = buildSupplyRequestPdfHtml({
        companyName,
        noteNumber: createdSupplyNotice.note.note_number,
        noteDate: createdSupplyNotice.note.note_date,
        supplierName: createdSupplyNotice.supplierName,
        supplierPhone: createdSupplyNotice.supplierPhone,
        supplierEmail: createdSupplyNotice.supplierEmail,
        locationName: createdSupplyNotice.locationName,
        notes: createdSupplyNotice.note.notes,
        currency,
        lines: createdSupplyNotice.lines,
      });
      await exportHtmlToPdf(html, `${createdSupplyNotice.note.note_number}.pdf`, 'a4');
    } finally {
      setDownloadingNoticePdf(false);
    }
  }

  const stats = useMemo(() => {
    const caFacture = invoices
      .filter(i => i.status === 'payee' || i.status === 'partielle')
      .reduce((s, i) => s + i.amount_paid, 0);
    const encours = invoices
      .filter(i => i.status !== 'payee' && i.status !== 'annulee')
      .reduce((s, i) => s + i.balance_due, 0);
    const enRetard = invoices.filter(i => {
      if (i.status === 'payee' || i.status === 'annulee') return false;
      return i.due_date && new Date(i.due_date) < new Date();
    }).length;

    const today = new Date().toISOString().split('T')[0];
    const todaySales = posSales.filter(s => s.created_at?.startsWith(today));
    const todayRevenue = todaySales.reduce((s, p) => s + p.total, 0);

    return { caFacture, encours, enRetard, todayRevenue, todaySales: todaySales.length };
  }, [invoices, posSales]);

  // Monthly sales trend aggregation (POS + Validated Invoices)
  const monthlyTrend = useMemo(() => {
    const now = new Date();
    const buckets: MonthlySalesPoint[] = [];
    const map = new Map<string, MonthlySalesPoint>();

    for (let i = periodMonths - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const shortMonth = capitalize(d.toLocaleDateString('fr-FR', { month: 'short' }));
      const shortYear = String(d.getFullYear()).slice(-2);
      const point: MonthlySalesPoint = {
        key,
        shortLabel: `${shortMonth} ${shortYear}`,
        fullLabel: capitalize(d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })),
        posRevenue: 0,
        invoiceRevenue: 0,
        totalRevenue: 0,
        posCount: 0,
        invoiceCount: 0,
      };
      buckets.push(point);
      map.set(key, point);
    }

    for (const sale of posSales) {
      if (!sale.created_at) continue;
      const ym = sale.created_at.slice(0, 7);
      const bucket = map.get(ym);
      if (bucket) {
        bucket.posRevenue += Number(sale.total) || 0;
        bucket.posCount += 1;
      }
    }

    for (const inv of invoices) {
      if (inv.status === 'brouillon' || inv.status === 'annulee') continue;
      const rawDate = inv.date || inv.created_at || '';
      const ym = rawDate.slice(0, 7);
      const bucket = map.get(ym);
      if (bucket) {
        const amt = Number(inv.total) || 0;
        if (inv.is_credit_note) {
          bucket.invoiceRevenue -= Math.abs(amt);
        } else {
          bucket.invoiceRevenue += amt;
          bucket.invoiceCount += 1;
        }
      }
    }

    for (const b of buckets) {
      b.posRevenue = Math.round(b.posRevenue);
      b.invoiceRevenue = Math.max(0, Math.round(b.invoiceRevenue));
      b.totalRevenue = b.posRevenue + b.invoiceRevenue;
    }

    const periodTotal = buckets.reduce((s, b) => s + b.totalRevenue, 0);
    const currentMonth = buckets[buckets.length - 1]?.totalRevenue ?? 0;
    const prevMonth = buckets[buckets.length - 2]?.totalRevenue ?? 0;
    const growthPct = prevMonth > 0 ? ((currentMonth - prevMonth) / prevMonth) * 100 : null;
    const monthlyAvg = buckets.length > 0 ? Math.round(periodTotal / buckets.length) : 0;

    return {
      points: buckets,
      periodTotal,
      currentMonth,
      prevMonth,
      growthPct,
      monthlyAvg,
    };
  }, [posSales, invoices, periodMonths]);

  const recent = invoices.slice(0, 6);
  const recentPos = posSales.slice(0, 5);

  const canTriggerSupply = Boolean(canManageSupply && onCreateSupplyRequest);

  return (
    <div className="space-y-6">
      {/* Header + Critical Stock Notification Bell */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 lg:text-2xl">Tableau de bord</h1>
          <p className="mt-0.5 text-sm text-slate-500">Vue d'ensemble de votre activité</p>
        </div>

        <div className="flex items-center gap-2.5" ref={notifRef}>
          {canTriggerSupply && criticalAlerts.length > 0 && (
            <button
              type="button"
              onClick={() => openSupplyModalForAll()}
              className="hidden sm:inline-flex items-center gap-2 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-500 whitespace-nowrap shrink-0"
            >
              <Truck className="h-4 w-4" />
              Demande d'approvisionnement
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen(prev => !prev)}
              aria-label="Notifications de stock critique"
              aria-expanded={notifOpen}
              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                unreadAlerts.length > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100/80'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {unreadAlerts.length > 0 ? (
                <BellRing className="h-4 w-4 text-amber-600" />
              ) : (
                <Bell className="h-4 w-4 text-slate-500" />
              )}
              <span>Alertes stock</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                  unreadAlerts.length > 0
                    ? ruptureCount > 0
                      ? 'bg-red-600 text-white'
                      : 'bg-amber-600 text-white'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {unreadAlerts.length}
              </span>
            </button>

            {/* Notification Popover */}
            {notifOpen && (
              <div className="absolute right-0 z-40 mt-2 w-[340px] sm:w-[410px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <div>
                    <p className="text-sm font-bold text-slate-900">Notifications de stock</p>
                    <p className="text-xs text-slate-500">
                      {criticalAlerts.length === 0
                        ? 'Aucun article sous le seuil critique'
                        : `${ruptureCount} rupture${ruptureCount > 1 ? 's' : ''} · ${thresholdCount} sous le seuil`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {unreadAlerts.length > 0 && (
                      <button
                        type="button"
                        onClick={dismissAllAlerts}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800 whitespace-nowrap"
                        title="Masquer les alertes actuelles jusqu'à variation du stock"
                      >
                        <EyeOff className="h-3.5 w-3.5" />
                        Tout masquer
                      </button>
                    )}
                    {dismissedCount > 0 && (
                      <button
                        type="button"
                        onClick={restoreDismissedAlerts}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Réafficher ({dismissedCount})
                      </button>
                    )}
                  </div>
                </div>

                {unreadAlerts.length === 0 ? (
                  <div className="px-4 py-8 text-center">
                    <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" />
                    <p className="mt-2 text-xs font-semibold text-slate-700">
                      {criticalAlerts.length === 0
                        ? 'Tous les stocks suivis sont au-dessus du seuil critique.'
                        : 'Toutes les notifications actuelles ont été lues.'}
                    </p>
                    {dismissedCount > 0 && (
                      <button
                        type="button"
                        onClick={restoreDismissedAlerts}
                        className="mt-2 text-xs font-semibold text-blue-600 hover:underline"
                      >
                        Afficher les {dismissedCount} alerte{dismissedCount > 1 ? 's' : ''} masquée{dismissedCount > 1 ? 's' : ''}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
                    {unreadAlerts.map(alert => {
                      const isRupture = alert.severity === 'rupture';
                      return (
                        <div
                          key={alert.product.id}
                          className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50/80 transition"
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            {isRupture ? (
                              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                            ) : (
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                            )}
                            <div className="min-w-0">
                              <p className="truncate text-xs font-bold text-slate-900">
                                {alert.product.name}
                              </p>
                              <p className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                                <span className={isRupture ? 'font-semibold text-red-600' : 'font-semibold text-amber-700'}>
                                  {isRupture ? 'Rupture' : 'Seuil critique'}
                                </span>
                                {' · '}
                                Stock : {fmtQty(alert.product.stock_quantity)} / {fmtQty(alert.product.stock_min)} {alert.product.unit}
                                {alert.defaultSupplierName ? ` · ${alert.defaultSupplierName}` : ''}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {canTriggerSupply && (
                              <button
                                type="button"
                                onClick={() => openSupplyModalForProduct(alert.product.id)}
                                className="rounded-lg bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 transition whitespace-nowrap"
                              >
                                Commander
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => dismissAlert(alert.signature)}
                              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                              title="Marquer comme lu"
                              aria-label={`Masquer l'alerte pour ${alert.product.name}`}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setNotifOpen(false);
                      onNavigate({ page: 'stock' });
                    }}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900 whitespace-nowrap"
                  >
                    Voir l'état du stock
                  </button>
                  {canTriggerSupply && criticalAlerts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => openSupplyModalForAll(unreadAlerts.length > 0 ? unreadAlerts.map(a => a.product.id) : undefined)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 transition whitespace-nowrap"
                    >
                      <Truck className="h-3.5 w-3.5" />
                      Générer la demande
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation Banner after generating a supply request */}
      {createdSupplyNotice && (
        <div className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 min-w-0">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900">
                Demande d'approvisionnement {createdSupplyNotice.note.note_number} enregistrée
              </p>
              <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                {createdSupplyNotice.supplierName}
                {' · '}
                {createdSupplyNotice.lines.length} article{createdSupplyNotice.lines.length > 1 ? 's' : ''}
                {' · '}
                Total estimé : {fmt(createdSupplyNotice.note.total_amount, currency)}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadCreatedNoticePdf}
              disabled={downloadingNoticePdf}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100/60 disabled:opacity-50 whitespace-nowrap"
            >
              <FileDown className="h-3.5 w-3.5" />
              {downloadingNoticePdf ? 'Export PDF…' : 'Télécharger PDF'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'approvisionnement', highlightNoteId: createdSupplyNotice.note.id })}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600 whitespace-nowrap"
            >
              Voir dans Approvisionnement
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setCreatedSupplyNotice(null)}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-emerald-100 hover:text-slate-600"
              aria-label="Fermer la notification de confirmation"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Critical Stock Alerts Panel */}
      {criticalAlerts.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-white shadow-card overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-100 bg-amber-50/60 px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between lg:px-6">
            <div className="flex items-start gap-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  ruptureCount > 0 ? 'bg-red-100 text-red-600' : 'bg-amber-100 text-amber-700'
                }`}
              >
                <AlertTriangle className="h-4 w-4 lg:h-5 lg:w-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 lg:text-base">
                  Alertes de stock critique ({criticalAlerts.length})
                </h2>
                <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                  {ruptureCount} en rupture de stock · {thresholdCount} sous le seuil critique
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setAlertFilter('all')}
                  className={`rounded-lg px-2.5 py-1 transition whitespace-nowrap ${
                    alertFilter === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tous ({criticalAlerts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAlertFilter('rupture')}
                  className={`rounded-lg px-2.5 py-1 transition whitespace-nowrap ${
                    alertFilter === 'rupture' ? 'bg-red-600 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Ruptures ({ruptureCount})
                </button>
                <button
                  type="button"
                  onClick={() => setAlertFilter('critique')}
                  className={`rounded-lg px-2.5 py-1 transition whitespace-nowrap ${
                    alertFilter === 'critique' ? 'bg-amber-600 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sous le seuil ({thresholdCount})
                </button>
              </div>

              {canTriggerSupply && (
                <button
                  type="button"
                  onClick={() => openSupplyModalForAll(filteredAlerts.map(a => a.product.id))}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-500 whitespace-nowrap shrink-0"
                >
                  <Truck className="h-3.5 w-3.5" />
                  Générer une demande d'approvisionnement
                </button>
              )}

              <button
                type="button"
                onClick={() => onNavigate({ page: 'stock' })}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                État du stock <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs lg:text-sm">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-semibold text-slate-500">
                  <th className="px-4 py-2.5 lg:px-6">Article</th>
                  <th className="px-3 py-2.5">Niveau d'alerte</th>
                  <th className="px-3 py-2.5 text-right">Stock actuel</th>
                  <th className="px-3 py-2.5 text-right">Seuil critique</th>
                  <th className="hidden md:table-cell px-3 py-2.5">Fournisseur habituel</th>
                  <th className="px-3 py-2.5 text-right">Qté suggérée</th>
                  {canTriggerSupply && <th className="px-4 py-2.5 text-right lg:px-6">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedAlerts.map(alert => {
                  const isRupture = alert.severity === 'rupture';
                  return (
                    <tr key={alert.product.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-4 py-2.5 lg:px-6">
                        <p className="font-semibold text-slate-900">{alert.product.name}</p>
                        {alert.product.reference && (
                          <p className="text-[11px] font-mono text-slate-400">Réf. {alert.product.reference}</p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                            isRupture ? 'text-red-600' : 'text-amber-700'
                          }`}
                        >
                          {isRupture ? (
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          )}
                          {isRupture ? 'Rupture' : 'Sous le seuil'}
                        </span>
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-bold tabular-nums whitespace-nowrap ${
                          isRupture ? 'text-red-600' : 'text-amber-700'
                        }`}
                      >
                        {fmtQty(alert.product.stock_quantity)} {alert.product.unit}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 whitespace-nowrap">
                        {fmtQty(alert.product.stock_min)} {alert.product.unit}
                      </td>
                      <td className="hidden md:table-cell px-3 py-2.5 text-xs text-slate-600">
                        {alert.defaultSupplierName ?? <span className="text-slate-400">Non renseigné</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                        +{fmtQty(alert.suggestedQty)} {alert.product.unit}
                      </td>
                      {canTriggerSupply && (
                        <td className="px-4 py-2.5 text-right lg:px-6 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openSupplyModalForProduct(alert.product.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition whitespace-nowrap"
                          >
                            <Truck className="h-3.5 w-3.5" />
                            Approvisionner
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {filteredAlerts.length > 6 && (
            <div className="border-t border-slate-100 bg-slate-50/50 px-4 py-2.5 text-center">
              <button
                type="button"
                onClick={() => setShowAllAlerts(prev => !prev)}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800"
              >
                {showAllAlerts
                  ? 'Réduire la liste'
                  : `Afficher les ${filteredAlerts.length - 6} autre${filteredAlerts.length - 6 > 1 ? 's' : ''} article${filteredAlerts.length - 6 > 1 ? 's' : ''} en alerte`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <KpiCard
          label="CA facturé"
          value={fmt(stats.caFacture, currency)}
          sub="encaissements factures"
          icon={TrendingUp}
          color="bg-blue-500/15 text-blue-600"
        />
        <KpiCard
          label="Ventes caisse"
          value={fmt(stats.todayRevenue, currency)}
          sub={`${stats.todaySales} ticket(s) aujourd'hui`}
          icon={ShoppingCart}
          color="bg-emerald-500/15 text-emerald-600"
        />
        <KpiCard
          label="Encours"
          value={fmt(stats.encours, currency)}
          sub="à encaisser (factures)"
          icon={Clock}
          color="bg-amber-500/15 text-amber-600"
        />
        <KpiCard
          label="Clients"
          value={String(customers.length)}
          sub="enregistrés"
          icon={Users}
          color="bg-slate-200 text-slate-600"
        />
      </div>

      {/* Monthly Sales Trend Chart */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card lg:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-500/10 text-blue-600">
                <BarChart3 className="h-4 w-4" />
              </div>
              <h2 className="text-sm font-bold text-slate-900 lg:text-base">Tendances des ventes mensuelles</h2>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Évolution du chiffre d'affaires combiné (ventes en caisse et factures validées)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Chart type toggle */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setChartType('area')}
                className={`rounded-lg px-2.5 py-1 transition whitespace-nowrap ${
                  chartType === 'area' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Courbe
              </button>
              <button
                type="button"
                onClick={() => setChartType('bar')}
                className={`rounded-lg px-2.5 py-1 transition whitespace-nowrap ${
                  chartType === 'bar' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                Barres
              </button>
            </div>

            {/* Period toggle */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setPeriodMonths(6)}
                className={`rounded-lg px-2.5 py-1 transition whitespace-nowrap ${
                  periodMonths === 6 ? 'bg-white text-blue-600 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                6 mois
              </button>
              <button
                type="button"
                onClick={() => setPeriodMonths(12)}
                className={`rounded-lg px-2.5 py-1 transition whitespace-nowrap ${
                  periodMonths === 12 ? 'bg-white text-blue-600 shadow-2xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                12 mois
              </button>
            </div>
          </div>
        </div>

        {/* Period summary strip */}
        <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3 sm:grid-cols-3">
          <div>
            <p className="text-[11px] font-semibold text-slate-500">Total ({periodMonths} mois)</p>
            <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900 lg:text-lg">
              {fmt(monthlyTrend.periodTotal, currency)}
            </p>
          </div>

          <div>
            <p className="text-[11px] font-semibold text-slate-500">Mois en cours</p>
            <div className="mt-0.5 flex items-center gap-2">
              <span className="text-base font-bold tabular-nums text-slate-900 lg:text-lg">
                {fmt(monthlyTrend.currentMonth, currency)}
              </span>
              {monthlyTrend.growthPct !== null && (
                <span
                  className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                    monthlyTrend.growthPct >= 0
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-red-100 text-red-700'
                  }`}
                  title="Variation par rapport au mois précédent"
                >
                  {monthlyTrend.growthPct >= 0 ? (
                    <ArrowUpRight className="h-3 w-3" />
                  ) : (
                    <ArrowDownRight className="h-3 w-3" />
                  )}
                  {monthlyTrend.growthPct >= 0 ? '+' : ''}
                  {monthlyTrend.growthPct.toFixed(1)}%
                </span>
              )}
            </div>
          </div>

          <div>
            <p className="text-[11px] font-semibold text-slate-500">Moyenne mensuelle</p>
            <p className="mt-0.5 text-base font-bold tabular-nums text-slate-900 lg:text-lg">
              {fmt(monthlyTrend.monthlyAvg, currency)}
            </p>
          </div>
        </div>

        {/* Legend */}
        <div className="mt-4 flex flex-wrap items-center gap-4 text-xs font-medium text-slate-600">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
            <span>Ventes Caisse (POS)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-blue-600" />
            <span>Factures validées</span>
          </div>
        </div>

        {/* Recharts canvas */}
        <div className="mt-3 h-72 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            {chartType === 'area' ? (
              <AreaChart data={monthlyTrend.points} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="posRevGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="invRevGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis
                  dataKey="shortLabel"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: '#64748b', fontSize: 11, fontWeight: 500 }}
                  dy={6}
                />
                <YAxis
                  tickFormatter={fmtCompact}
                  tickLine={false}
                  axisLine={false}
                  width={52}
                  tick={{ fill: '#64748b', fontSize: 11, fontWeight: 500 }}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const pt = payload[0]?.payload as MonthlySalesPoint | undefined;
                    if (!pt) return null;
                    return (
                      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xl text-xs space-y-1.5 min-w-[200px]">
                        <p className="font-bold text-slate-900 border-b border-slate-100 pb-1">{pt.fullLabel}</p>
                        <div className="flex items-center justify-between gap-4">
                          <span className="flex items-center gap-1.5 text-slate-600">
                            <span className="h-2 w-2 rounded-sm bg-emerald-500" />
                            Caisse ({pt.posCount})
                          </span>
                          <span className="font-bold tabular-nums text-slate-800">{fmt(pt.posRevenue, currency)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="flex items-center gap-1.5 text-slate-600">
                            <span className="h-2 w-2 rounded-sm bg-blue-600" />
                            Factures ({pt.invoiceCount})
                          </span>
                          <span className="font-bold tabular-nums text-slate-800">{fmt(pt.invoiceRevenue, currency)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1.5 text-slate-900">
                          <span className="font-bold">Total</span>
                          <span className="font-extrabold tabular-nums">{fmt(pt.totalRevenue, currency)}</span>
                        </div>
                      </div>
                    );
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="posRevenue"
                  stackId="1"
                  stroke="#10b981"
                  strokeWidth={2.2}
                  fill="url(#posRevGrad)"
                  name="Ventes Caisse"
                />
                <Area
                  type="monotone"
                  dataKey="invoiceRevenue"
                  stackId="1"
                  stroke="#2563eb"
                  strokeWidth={2.2}
                  fill="url(#invRevGrad)"
                  name="Factures"
                />
              </AreaChart>
            ) : (
              <BarChart data={monthlyTrend.points} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis
                  dataKey="shortLabel"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: '#64748b', fontSize: 11, fontWeight: 500 }}
                  dy={6}
                />
                <YAxis
                  tickFormatter={fmtCompact}
                  tickLine={false}
                  axisLine={false}
                  width={52}
                  tick={{ fill: '#64748b', fontSize: 11, fontWeight: 500 }}
                />
                <Tooltip
                  cursor={{ fill: '#f1f5f9' }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const pt = payload[0]?.payload as MonthlySalesPoint | undefined;
                    if (!pt) return null;
                    return (
                      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xl text-xs space-y-1.5 min-w-[200px]">
                        <p className="font-bold text-slate-900 border-b border-slate-100 pb-1">{pt.fullLabel}</p>
                        <div className="flex items-center justify-between gap-4">
                          <span className="flex items-center gap-1.5 text-slate-600">
                            <span className="h-2 w-2 rounded-sm bg-emerald-500" />
                            Caisse ({pt.posCount})
                          </span>
                          <span className="font-bold tabular-nums text-slate-800">{fmt(pt.posRevenue, currency)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="flex items-center gap-1.5 text-slate-600">
                            <span className="h-2 w-2 rounded-sm bg-blue-600" />
                            Factures ({pt.invoiceCount})
                          </span>
                          <span className="font-bold tabular-nums text-slate-800">{fmt(pt.invoiceRevenue, currency)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1.5 text-slate-900">
                          <span className="font-bold">Total</span>
                          <span className="font-extrabold tabular-nums">{fmt(pt.totalRevenue, currency)}</span>
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="posRevenue" stackId="sales" fill="#10b981" radius={[0, 0, 4, 4]} maxBarSize={36} />
                <Bar dataKey="invoiceRevenue" stackId="sales" fill="#2563eb" radius={[6, 6, 0, 0]} maxBarSize={36} />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Recent invoices */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-700 lg:text-base">Factures récentes</h2>
            <button
              onClick={() => onNavigate({ page: 'invoices' })}
              className="flex items-center gap-1 text-[10px] font-bold text-blue-600 hover:text-blue-700 lg:text-xs"
            >
              Tout voir <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          {recent.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 py-12 text-center">
              <p className="mb-4 text-xs text-slate-400 lg:text-sm">Aucune facture.</p>
              <button
                onClick={() => onNavigate({ page: 'invoice-form' })}
                className="flex items-center gap-2 rounded-xl bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-500 lg:px-4 lg:py-2.5 lg:text-sm"
              >
                <PlusCircle className="h-4 w-4" /> Créer une facture
              </button>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-slate-200 shadow-card">
              <table className="w-full text-xs lg:text-sm">
                <tbody className="divide-y divide-slate-100">
                  {recent.map(inv => (
                    <tr
                      key={inv.id}
                      className="cursor-pointer bg-white hover:bg-slate-50"
                      onClick={() => onNavigate({ page: 'invoice-detail', id: inv.id })}
                    >
                      <td className="px-3 py-2.5 pl-4 font-mono text-[10px] font-bold text-blue-600 lg:px-4 lg:py-3.5 lg:pl-5 lg:text-xs">
                        {inv.invoice_number}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 truncate max-w-[80px] font-medium lg:px-4 lg:py-3.5 lg:max-w-[100px]">
                        {inv.customer?.name ?? '—'}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums font-bold text-slate-900 lg:px-4 lg:py-3.5">
                        {fmt(inv.total, currency)}
                      </td>
                      <td className="px-3 py-2.5 pr-3 lg:px-4 lg:py-3.5 lg:pr-4">
                        <StatusBadge status={inv.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Recent POS */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-700 lg:text-base">Dernières ventes (caisse)</h2>
            <button
              onClick={() => onNavigate({ page: 'pos' })}
              className="flex items-center gap-1 text-[10px] font-bold text-emerald-600 hover:text-emerald-700 lg:text-xs"
            >
              Ouvrir <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          {recentPos.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 py-12 text-center">
              <p className="mb-4 text-xs text-slate-400 lg:text-sm">Aucune vente en caisse.</p>
              <button
                onClick={() => onNavigate({ page: 'pos' })}
                className="flex items-center gap-2 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-600 lg:px-4 lg:py-2.5 lg:text-sm"
              >
                <ShoppingCart className="h-4 w-4" /> Ouvrir la caisse
              </button>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-slate-200 shadow-card">
              <table className="w-full text-xs lg:text-sm">
                <tbody className="divide-y divide-slate-100">
                  {recentPos.map(sale => (
                    <tr key={sale.id} className="bg-white hover:bg-slate-50">
                      <td className="px-3 py-2.5 pl-4 font-mono text-[10px] font-bold text-emerald-600 lg:px-4 lg:py-3.5 lg:pl-5 lg:text-xs">
                        {sale.sale_number}
                      </td>
                      <td className="px-3 py-2.5 text-slate-500 text-[10px] lg:px-4 lg:py-3.5 lg:text-xs">
                        {new Date(sale.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 font-medium lg:px-4 lg:py-3.5">
                        {sale.customer?.name ?? 'Comptant'}
                      </td>
                      <td className="px-3 py-2.5 pr-3 tabular-nums font-bold text-slate-900 lg:px-4 lg:py-3.5 lg:pr-4">
                        {fmt(sale.total, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {stats.enRetard > 0 && (
        <div className="flex items-center gap-3 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 shadow-card lg:px-5 lg:py-4">
          <AlertCircle className="h-4 w-4 text-red-500 shrink-0 lg:h-5 lg:w-5" />
          <p className="text-xs text-red-700 lg:text-sm">
            <span className="font-bold">
              {stats.enRetard} facture{stats.enRetard > 1 ? 's' : ''}
            </span>{' '}
            dépassent leur date d'échéance.
          </p>
          <button
            onClick={() => onNavigate({ page: 'invoices' })}
            className="ml-auto text-[10px] font-bold text-red-600 hover:text-red-800 flex items-center gap-1 shrink-0 lg:text-xs"
          >
            Voir <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Quick Supply Request Generation Modal */}
      {supplyModalTargetIds && onCreateSupplyRequest && (
        <QuickSupplyRequestModal
          products={products}
          criticalAlerts={criticalAlerts}
          initialProductIds={supplyModalTargetIds}
          suppliers={suppliers}
          locations={locations}
          defaultLocationId={activeLocationId}
          existingNotesCount={existingNotesCount}
          currency={currency}
          companyName={companyName}
          onSaveSupplier={onSaveSupplier}
          onClose={() => setSupplyModalTargetIds(null)}
          onCreated={payload => {
            setSupplyModalTargetIds(null);
            setCreatedSupplyNotice(payload);
          }}
          onCreateSupplyRequest={onCreateSupplyRequest}
        />
      )}
    </div>
  );
}

// ── Quick Supply Request Modal ─────────────────────────────────────────────

interface SupplyDraftRow {
  productId: string;
  selected: boolean;
  quantity: string;
  unitCost: string;
}

function QuickSupplyRequestModal({
  products,
  criticalAlerts,
  initialProductIds,
  suppliers,
  locations,
  defaultLocationId,
  existingNotesCount,
  currency,
  companyName,
  onSaveSupplier,
  onClose,
  onCreated,
  onCreateSupplyRequest,
}: {
  products: Product[];
  criticalAlerts: CriticalStockAlert[];
  initialProductIds: string[];
  suppliers: Supplier[];
  locations: SalesLocation[];
  defaultLocationId: string | null;
  existingNotesCount: number;
  currency: string;
  companyName: string;
  onSaveSupplier?: (input: QuickSupplierInput) => Promise<Supplier>;
  onClose: () => void;
  onCreated: (payload: {
    note: DeliveryNote;
    supplierName: string;
    supplierPhone?: string;
    supplierEmail?: string;
    locationName?: string | null;
    lines: {
      name: string;
      reference: string | null;
      unit: string;
      currentStock: number;
      stockMin: number;
      quantity: number;
      unitCost: number;
    }[];
  }) => void;
  onCreateSupplyRequest: (input: SupplyRequestInput) => Promise<DeliveryNote>;
}) {
  const activeSuppliers = useMemo(() => suppliers.filter(s => s.active !== false), [suppliers]);

  // Pick initial supplier from the first selected product's default supplier, or first active supplier
  const initialSupplierId = useMemo(() => {
    for (const pid of initialProductIds) {
      const alert = criticalAlerts.find(a => a.product.id === pid);
      if (alert?.defaultSupplierId && activeSuppliers.some(s => s.id === alert.defaultSupplierId)) {
        return alert.defaultSupplierId;
      }
    }
    return activeSuppliers[0]?.id ?? '';
  }, [initialProductIds, criticalAlerts, activeSuppliers]);

  const [supplierId, setSupplierId] = useState<string>(initialSupplierId);
  const [localSuppliers, setLocalSuppliers] = useState<Supplier[]>([]);
  const allSuppliers = useMemo(() => {
    const map = new Map<string, Supplier>();
    for (const s of activeSuppliers) map.set(s.id, s);
    for (const s of localSuppliers) map.set(s.id, s);
    return [...map.values()];
  }, [activeSuppliers, localSuppliers]);

  const [locationId, setLocationId] = useState<string>(() => {
    if (defaultLocationId) return defaultLocationId;
    try {
      const saved = sessionStorage.getItem('facturation_selected_location_id');
      if (saved && locations.some(l => l.id === saved)) return saved;
    } catch {
      // ignore storage errors
    }
    return locations.length > 0 ? locations[0].id : '';
  });

  const [locStockOverrides, setLocStockOverrides] = useState<
    Map<string, { stock_quantity: number; stock_min: number }> | null
  >(null);

  useEffect(() => {
    if (!locationId || locationId === defaultLocationId) {
      setLocStockOverrides(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const map = new Map<string, { stock_quantity: number; stock_min: number }>();
      let from = 0;
      const PAGE = 1000;
      while (true) {
        const { data, error } = await supabase
          .from('location_stock')
          .select('product_id, stock_quantity, stock_min')
          .eq('location_id', locationId)
          .range(from, from + PAGE - 1);
        if (error || !data) break;
        for (const r of data as { product_id: string; stock_quantity: number; stock_min: number }[]) {
          map.set(r.product_id, {
            stock_quantity: Number(r.stock_quantity),
            stock_min: Number(r.stock_min),
          });
        }
        if (data.length < PAGE) break;
        from += PAGE;
      }
      if (!cancelled) {
        setLocStockOverrides(map);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [locationId, defaultLocationId]);

  const [noteNumber, setNoteNumber] = useState<string>(() => {
    const year = new Date().getFullYear();
    const seq = String(existingNotesCount + 1).padStart(4, '0');
    return `DA-${year}-${seq}`;
  });
  const [noteDate, setNoteDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [notes, setNotes] = useState<string>(
    "Demande d'approvisionnement générée depuis les alertes de stock critique",
  );

  const productMap = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products) {
      const ls = locStockOverrides?.get(p.id);
      m.set(
        p.id,
        ls
          ? { ...p, stock_quantity: ls.stock_quantity, stock_min: ls.stock_min }
          : locStockOverrides
            ? { ...p, stock_quantity: 0 }
            : p,
      );
    }
    return m;
  }, [products, locStockOverrides]);

  const [rows, setRows] = useState<SupplyDraftRow[]>(() => {
    const initialSet = new Set(initialProductIds);
    // Include all critical alerts in the modal list, checking only those in initialProductIds
    const baseIds = criticalAlerts.map(a => a.product.id);
    for (const id of initialProductIds) {
      if (!baseIds.includes(id)) baseIds.push(id);
    }
    return baseIds
      .map(pid => {
        const p = products.find(pr => pr.id === pid);
        if (!p) return null;
        return {
          productId: p.id,
          selected: initialSet.has(p.id),
          quantity: String(computeSuggestedOrderQty(p)),
          unitCost: String(resolveSupplierUnitCost(p, initialSupplierId || null)),
        };
      })
      .filter((r): r is SupplyDraftRow => r !== null);
  });

  // Inline quick supplier creation
  const [showNewSupplier, setShowNewSupplier] = useState(allSuppliers.length === 0 && Boolean(onSaveSupplier));
  const [newSupplierName, setNewSupplierName] = useState('');
  const [newSupplierPhone, setNewSupplierPhone] = useState('');
  const [creatingSupplier, setCreatingSupplier] = useState(false);

  // Add extra product search
  const [extraSearch, setExtraSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Update unit costs when supplier changes if product has a specific supplier price
  function handleSupplierChange(nextSupplierId: string) {
    setSupplierId(nextSupplierId);
    setRows(prev =>
      prev.map(r => {
        const p = productMap.get(r.productId);
        if (!p) return r;
        const link = p.suppliers?.find(s => s.supplier_id === nextSupplierId);
        if (link && link.supply_price !== null && Number(link.supply_price) > 0) {
          return { ...r, unitCost: String(link.supply_price) };
        }
        return r;
      }),
    );
  }

  function selectOnlySupplierProducts() {
    if (!supplierId) return;
    setRows(prev =>
      prev.map(r => {
        const p = productMap.get(r.productId);
        const linked = Boolean(p?.suppliers?.some(s => s.supplier_id === supplierId));
        return { ...r, selected: linked };
      }),
    );
  }

  const supplierMatchedCount = useMemo(() => {
    if (!supplierId) return 0;
    return rows.filter(r => {
      const p = productMap.get(r.productId);
      return Boolean(p?.suppliers?.some(s => s.supplier_id === supplierId));
    }).length;
  }, [rows, supplierId, productMap]);

  const extraCandidates = useMemo(() => {
    const q = extraSearch.trim().toLowerCase();
    if (!q) return [];
    const existingIds = new Set(rows.map(r => r.productId));
    return products
      .filter(
        p =>
          p.active &&
          !existingIds.has(p.id) &&
          (p.name.toLowerCase().includes(q) || (p.reference ?? '').toLowerCase().includes(q)),
      )
      .slice(0, 6);
  }, [extraSearch, products, rows]);

  function addExtraProduct(product: Product) {
    setRows(prev => [
      ...prev,
      {
        productId: product.id,
        selected: true,
        quantity: String(computeSuggestedOrderQty(product)),
        unitCost: String(resolveSupplierUnitCost(product, supplierId || null)),
      },
    ]);
    setExtraSearch('');
  }

  async function handleQuickCreateSupplier() {
    if (!onSaveSupplier) return;
    if (!newSupplierName.trim()) {
      setError('Veuillez saisir le nom du fournisseur.');
      return;
    }
    setCreatingSupplier(true);
    setError('');
    try {
      const created = await onSaveSupplier({
        name: newSupplierName.trim(),
        phone: newSupplierPhone.trim(),
        email: '',
        address: '',
        active: true,
      });
      setLocalSuppliers(prev => [...prev, created]);
      setSupplierId(created.id);
      setNewSupplierName('');
      setNewSupplierPhone('');
      setShowNewSupplier(false);
    } catch (e) {
      setError(translateError(e instanceof Error ? e.message : String(e)));
    } finally {
      setCreatingSupplier(false);
    }
  }

  const selectedRows = rows.filter(r => r.selected);
  const allChecked = rows.length > 0 && selectedRows.length === rows.length;

  const estimatedTotal = useMemo(() => {
    return selectedRows.reduce((sum, r) => {
      const qty = Math.max(0, parseFloat(r.quantity) || 0);
      const cost = Math.max(0, parseFloat(r.unitCost) || 0);
      return sum + qty * cost;
    }, 0);
  }, [selectedRows]);

  async function submitRequest(downloadPdf: boolean) {
    setError('');
    if (!noteNumber.trim()) {
      setError('Le numéro de la demande est requis.');
      return;
    }
    if (!supplierId) {
      setError('Veuillez sélectionner ou créer un fournisseur.');
      return;
    }
    if (locations.length > 0 && !locationId) {
      setError('Veuillez choisir la boutique de destination.');
      return;
    }
    if (selectedRows.length === 0) {
      setError('Sélectionnez au moins un article à commander.');
      return;
    }

    const validItems: {
      product: Product;
      quantity: number;
      unitCost: number;
    }[] = [];

    for (const r of selectedRows) {
      const p = productMap.get(r.productId);
      const qty = parseFloat(r.quantity);
      const cost = parseFloat(r.unitCost) || 0;
      if (!p || !qty || qty <= 0) {
        setError(`Quantité invalide pour « ${p?.name ?? 'article'} ».`);
        return;
      }
      validItems.push({ product: p, quantity: qty, unitCost: Math.max(0, cost) });
    }

    setSaving(true);
    try {
      const targetLocId = locationId || null;
      const created = await onCreateSupplyRequest({
        note_number: noteNumber.trim(),
        supplier_id: supplierId,
        location_id: targetLocId,
        note_date: noteDate,
        notes: notes.trim(),
        items: validItems.map(item => ({
          product_id: item.product.id,
          location_id: targetLocId,
          quantity: item.quantity,
          unit_cost: item.unitCost,
        })),
      });

      const chosenSupplier = allSuppliers.find(s => s.id === supplierId);
      const chosenLocation = locations.find(l => l.id === targetLocId);
      const pdfLines = validItems.map(item => ({
        name: item.product.name,
        reference: item.product.reference,
        unit: item.product.unit,
        currentStock: item.product.stock_quantity,
        stockMin: item.product.stock_min,
        quantity: item.quantity,
        unitCost: item.unitCost,
      }));

      if (downloadPdf) {
        const html = buildSupplyRequestPdfHtml({
          companyName,
          noteNumber: created.note_number,
          noteDate: created.note_date,
          supplierName: chosenSupplier?.name ?? 'Fournisseur',
          supplierPhone: chosenSupplier?.phone || undefined,
          supplierEmail: chosenSupplier?.email || undefined,
          locationName: chosenLocation?.name ?? null,
          notes: created.notes,
          currency,
          lines: pdfLines,
        });
        await exportHtmlToPdf(html, `${created.note_number}.pdf`, 'a4');
      }

      onCreated({
        note: created,
        supplierName: chosenSupplier?.name ?? 'Fournisseur',
        supplierPhone: chosenSupplier?.phone || undefined,
        supplierEmail: chosenSupplier?.email || undefined,
        locationName: chosenLocation?.name ?? null,
        lines: pdfLines,
      });
    } catch (e) {
      setError(translateError(e instanceof Error ? e.message : String(e)));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Truck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Générer une demande d'approvisionnement</h2>
              <p className="text-xs text-slate-500">
                Crée un bon en brouillon dans Approvisionnement prêt à être envoyé au fournisseur et validé à réception
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Fermer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {/* Metadata Fields */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">N° de demande *</label>
              <input
                type="text"
                value={noteNumber}
                onChange={e => setNoteNumber(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono font-semibold text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Date *</label>
              <input
                type="date"
                value={noteDate}
                onChange={e => setNoteDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className={locations.length > 0 ? '' : 'sm:col-span-2'}>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-600">Fournisseur *</label>
                {onSaveSupplier && (
                  <button
                    type="button"
                    onClick={() => setShowNewSupplier(prev => !prev)}
                    className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-blue-600 hover:text-blue-800"
                  >
                    <Plus className="h-3 w-3" />
                    Nouveau
                  </button>
                )}
              </div>
              <select
                value={supplierId}
                onChange={e => handleSupplierChange(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                <option value="">Choisir un fournisseur…</option>
                {allSuppliers.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            {locations.length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Boutique destination *</label>
                <select
                  value={locationId}
                  onChange={e => setLocationId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">Choisir une boutique…</option>
                  {locations.map(l => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Inline New Supplier Quick Form */}
          {showNewSupplier && onSaveSupplier && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <Building2 className="h-3.5 w-3.5 text-blue-600" />
                  Nouveau fournisseur rapide
                </span>
                <button
                  type="button"
                  onClick={() => setShowNewSupplier(false)}
                  className="text-xs text-slate-500 hover:text-slate-700"
                >
                  Fermer
                </button>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={newSupplierName}
                  onChange={e => setNewSupplierName(e.target.value)}
                  placeholder="Nom du fournisseur *"
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                />
                <input
                  type="tel"
                  value={newSupplierPhone}
                  onChange={e => setNewSupplierPhone(e.target.value)}
                  placeholder="Téléphone (optionnel)"
                  className="sm:w-48 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleQuickCreateSupplier}
                  disabled={creatingSupplier}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap"
                >
                  <Check className="h-3.5 w-3.5" />
                  {creatingSupplier ? 'Création…' : 'Ajouter'}
                </button>
              </div>
            </div>
          )}

          {/* Supplier filter helper & Extra product search */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-semibold text-slate-800">
                {selectedRows.length} article{selectedRows.length > 1 ? 's' : ''} sélectionné{selectedRows.length > 1 ? 's' : ''}
              </span>
              {supplierId && supplierMatchedCount > 0 && (
                <>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={selectOnlySupplierProducts}
                    className="font-semibold text-blue-600 hover:underline"
                  >
                    Ne cocher que les {supplierMatchedCount} article{supplierMatchedCount > 1 ? 's' : ''} liés à ce fournisseur
                  </button>
                </>
              )}
            </div>

            <div className="relative sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={extraSearch}
                onChange={e => setExtraSearch(e.target.value)}
                placeholder="Ajouter un autre article…"
                className="w-full rounded-xl border border-slate-200 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
              />
              {extraCandidates.length > 0 && (
                <div className="absolute right-0 z-20 mt-1 w-full rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                  {extraCandidates.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addExtraProduct(p)}
                      className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-slate-50"
                    >
                      <span className="truncate font-medium text-slate-800">{p.name}</span>
                      <span className="ml-2 shrink-0 tabular-nums text-[11px] text-slate-400">
                        Stock : {fmtQty(p.stock_quantity)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Items Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="w-10 px-3 py-2.5 text-center">
                    <input
                      type="checkbox"
                      checked={allChecked}
                      onChange={e => {
                        const checked = e.target.checked;
                        setRows(prev => prev.map(r => ({ ...r, selected: checked })));
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      aria-label="Tout sélectionner"
                    />
                  </th>
                  <th className="px-3 py-2.5">Article</th>
                  <th className="px-3 py-2.5 text-right">Stock / Seuil</th>
                  <th className="w-32 px-3 py-2.5 text-right">Qté à commander</th>
                  <th className="w-36 px-3 py-2.5 text-right">Coût unitaire ({currency})</th>
                  <th className="px-3 py-2.5 text-right">Total HT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(row => {
                  const product = productMap.get(row.productId);
                  if (!product) return null;
                  const isRupture = product.stock_quantity <= 0;
                  const lineTotal = (parseFloat(row.quantity) || 0) * (parseFloat(row.unitCost) || 0);

                  return (
                    <tr
                      key={row.productId}
                      className={row.selected ? 'bg-white' : 'bg-slate-50/60 opacity-60'}
                    >
                      <td className="px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={e => {
                            const checked = e.target.checked;
                            setRows(prev =>
                              prev.map(r => (r.productId === row.productId ? { ...r, selected: checked } : r)),
                            );
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-slate-900">{product.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {product.reference ? `Réf. ${product.reference} · ` : ''}
                          Unité : {product.unit}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                        <span className={isRupture ? 'font-bold text-red-600' : 'font-semibold text-amber-700'}>
                          {fmtQty(product.stock_quantity)}
                        </span>
                        <span className="text-slate-400"> / {fmtQty(product.stock_min)}</span>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={row.quantity}
                          disabled={!row.selected}
                          onChange={e => {
                            const val = e.target.value;
                            setRows(prev =>
                              prev.map(r => (r.productId === row.productId ? { ...r, quantity: val } : r)),
                            );
                          }}
                          className="w-24 rounded-lg border border-slate-200 px-2.5 py-1 text-right font-semibold tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={row.unitCost}
                          disabled={!row.selected}
                          onChange={e => {
                            const val = e.target.value;
                            setRows(prev =>
                              prev.map(r => (r.productId === row.productId ? { ...r, unitCost: val } : r)),
                            );
                          }}
                          className="w-28 rounded-lg border border-slate-200 px-2.5 py-1 text-right tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold tabular-nums text-slate-900 whitespace-nowrap">
                        {fmt(lineTotal, currency)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Notes */}
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Notes / Instructions fournisseur</label>
            <input
              type="text"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Observations, délai souhaité…"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Modal Footer */}
        <div className="flex flex-col gap-3 border-t border-slate-100 bg-slate-50/70 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <span className="text-xs text-slate-500">Total estimé : </span>
            <span className="text-base font-bold tabular-nums text-slate-900">
              {fmt(estimatedTotal, currency)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => submitRequest(true)}
              disabled={saving || selectedRows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
            >
              <FileDown className="h-4 w-4" />
              {saving ? 'Traitement…' : 'Créer + Télécharger PDF'}
            </button>
            <button
              type="button"
              onClick={() => submitRequest(false)}
              disabled={saving || selectedRows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap"
            >
              <Truck className="h-4 w-4" />
              {saving ? 'Enregistrement…' : 'Créer la demande'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
