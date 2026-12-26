import { useState, useMemo, useRef, useEffect } from 'react';
import {
  Search, Plus, Minus, Trash2, ShoppingCart, X, CheckCircle, Printer,
  Users, ArrowLeft, Pause, Play, UserCheck, Tag, AlertTriangle, Unlock, FileDown, Receipt, Package, RotateCcw, MapPin, Keyboard, Banknote, ScanLine, Barcode, Wifi, WifiOff,
} from 'lucide-react';
import type { Product, Customer, CompanySettings, PaymentMethod, PosSale, ProductFamily, Commercial, HeldCart, PriceType, SalesLocation } from '../types';
import type { CaisseWithUser } from '../hooks/useCaisses';
import { ALL_PAYMENT_METHODS } from '../types';
import { getPosSalePaymentStatus, type CreateSaleInput, type TenderInput } from '../hooks/usePosSales';
import type { SaveHeldCartInput } from '../hooks/useHeldCarts';
import { ReturnItemsModal } from './ReturnItemsModal';
import { SettleCashReceiptModal } from './ConvertOrderToReceiptModal';
import { BarcodeScannerModal, type ScanFeedback } from './BarcodeScannerModal';
import { fmtQty } from '../lib/format';
import { exportHtmlToPdf } from '../lib/pdf';
import { printInIframe } from '../lib/printEngine';
import { translateError } from '../lib/translateError';
import { isPriceTypeForLocation } from '../lib/priceTypeLocations';

interface PosPageProps {
  posSales: PosSale[];
  products: Product[];
  customers: Customer[];
  settings: CompanySettings | null;
  families: ProductFamily[];
  commerciaux: Commercial[];
  heldCarts: HeldCart[];
  priceTypes: PriceType[];
  locationId: string | null;
  locations?: SalesLocation[];
  onLocationChange?: (id: string | null) => void;
  activeCaisseId: string | null;
  caisseOpenedAt: string | null;
  caisseOpeningAmount: number | null;
  openCaisses: CaisseWithUser[];
  onOpenCaisse: (input: { opening_amount?: number; notes?: string }) => Promise<void>;
  onCloseCaisse: (caisseId: string, input: { closing_amount?: number; notes?: string }) => Promise<void>;
  onCreateSale: (input: CreateSaleInput) => Promise<PosSale>;
  onSettleSale?: (saleId: string, tenders: TenderInput[]) => Promise<PosSale | null>;
  onHoldCart: (input: SaveHeldCartInput) => Promise<HeldCart>;
  onDeleteHeldCart: (id: string) => Promise<void>;
  isAdmin?: boolean;
  onDeleteSale?: (saleId: string) => Promise<void>;
  onReturnSaleItems?: (saleId: string, returns: { item_id: string; product_id: string | null; quantity: number }[], reason: string) => Promise<void>;
  manualOffline?: boolean;
  isOnline?: boolean;
  pendingCount?: number;
  onToggleManualOffline?: () => void;
}

interface CartLine {
  key: string;
  product_id: string | null;
  description: string;
  unit_price: number;
  unit_cost: number;
  quantity: number;
}

interface TenderLine {
  method: PaymentMethod;
  amount: string;
  reference: string;
}

function uid() { return Math.random().toString(36).slice(2); }

function fmtN(n: number, currency = 'FCFA') {
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n) + ' ' + currency;
}

const POS_METHODS = ALL_PAYMENT_METHODS.filter(m =>
  ['especes', 'carte', 'orange_money', 'wave', 'mtn_money', 'moov_money', 'virement', 'cheque', 'avoir', 'autre'].includes(m.value)
);

const NEEDS_REF = new Set(['orange_money', 'wave', 'mtn_money', 'moov_money', 'virement', 'cheque']);

// ── Receipt HTML (customer ticket) ─────────────────────────────────
function buildReceiptHtml(sale: PosSale, settings: CompanySettings | null, products: Product[]) {
  const currency = settings?.currency ?? 'FCFA';
  const f = (n: number | string | null | undefined) =>
    new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Number(n) || 0);
  const date = new Date(sale.created_at).toLocaleString('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
  const { status: payStatus, totalPaid, remaining: remainingDue, change } = getPosSalePaymentStatus(sale);

  const itemsHtml = (sale.items ?? []).map(i => {
    const prod = i.product_id ? products.find(p => p.id === i.product_id) : undefined;
    const ref = prod?.reference ? `<span class="article-ref">${prod.reference}</span> ` : '';
    return `<tr>
      <td class="desc">${ref}${i.description}</td>
      <td class="qty">${f(i.quantity)}</td>
      <td class="price">${f(i.unit_price)}</td>
      <td class="total">${f(i.total)}</td>
    </tr>`;
  }).join('');

  const paymentsHtml = (sale.payments ?? []).map(p => {
    const label = ALL_PAYMENT_METHODS.find(m => m.value === p.method)?.label ?? p.method;
    return `<tr>
      <td>${label}${p.reference ? ` <span class="ref">(${p.reference})</span>` : ''}</td>
      <td class="total bold">${f(p.amount)} ${currency}</td>
    </tr>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8">
<title>Ticket ${sale.sale_number}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Courier New', monospace; font-size: 13px; color: #000; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @media screen {
    html { background: #e8e8e8; min-height: 100vh; }
    body { width: 80mm; max-width: 100%; margin: 20px auto; padding: 6mm 5mm 12mm;
           box-shadow: 0 4px 20px rgba(0,0,0,.18); border-radius: 2px; }
  }
  @media print {
    body { width: 80mm; padding: 3mm 4mm 8mm; }
  }

  .header { text-align: center; padding-bottom: 4px; }
  .company-name { font-size: 18px; font-weight: 900; letter-spacing: 1px; text-transform: uppercase; color: #000; }
  .company-sub  { font-size: 11px; font-weight: 700; color: #000; margin-top: 1px; }
  .sep       { border: none; border-top: 1px dashed #000; margin: 5px 0; }
  .sep-solid { border: none; border-top: 2px solid #000; margin: 5px 0; }
  .ticket-title { text-align: center; font-weight: 900; font-size: 14px; letter-spacing: 2px; text-transform: uppercase; padding: 2px 0; color: #000; }
  .ticket-meta  { text-align: center; font-size: 11px; font-weight: 700; color: #000; margin-top: 1px; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 2px 2px; vertical-align: top; font-size: 12px; font-weight: 700; color: #000; }
  .items-header td { font-weight: 900; font-size: 11px; text-transform: uppercase; border-bottom: 2px solid #000; padding-bottom: 3px; color: #000; }
  .desc  { width: 45%; }
  .qty   { width: 10%; text-align: center; }
  .price { width: 22%; text-align: right; }
  .total { width: 23%; text-align: right; }
  .ref   { font-size: 11px; font-weight: 700; color: #000; }
  .article-ref { font-size: 10px; font-weight: 700; color: #555; }
  .totals-table td { font-size: 13px; font-weight: 700; color: #000; }
  .totals-table .lbl { text-align: left; }
  .totals-table .val { text-align: right; }
  .total-row td { font-weight: 900; font-size: 17px; padding-top: 4px; color: #000; }
  .discount td { color: #000; font-weight: 900; }
  .tax td      { color: #000; font-weight: 700; }
  .pay-label { font-weight: 900; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 2px; color: #000; }
  .bold { font-weight: 900; }
  .change-row { border: 1px dashed #000; background: #fff; padding: 3px 4px; margin-top: 2px; }
  .change-row td { font-weight: 900; font-size: 14px; color: #000; }
  .status-unpaid { border: 1.5px solid #000; padding: 3px 5px; margin: 5px 0 2px; text-align: center; font-weight: 900; font-size: 11.5px; letter-spacing: 0.8px; text-transform: uppercase; background: #fff; color: #000; }
  .footer { text-align: center; font-size: 11px; font-weight: 700; color: #000; margin-top: 4px; line-height: 1.5; }
  .customer { font-size: 12px; text-align: center; font-weight: 700; color: #000; }

  @media print {
    @page { size: 80mm 200mm; margin: 0; }
    body { padding: 2mm 3mm 5mm; }
  }
</style></head>
<body>

<div class="header">
  <div class="company-name">${settings?.name ?? 'MON ENTREPRISE'}</div>
  ${settings?.address ? `<div class="company-sub">${settings.address}${settings.city ? ', ' + settings.city : ''}</div>` : ''}
  ${settings?.phone ? `<div class="company-sub">Tél : ${settings.phone}</div>` : ''}
  ${settings?.email ? `<div class="company-sub">${settings.email}</div>` : ''}
</div>

<hr class="sep-solid">

<div class="ticket-title">Ticket de caisse</div>
<div class="ticket-meta"><strong>FACTURE</strong></div>
<div class="ticket-meta">${sale.sale_number}</div>
<div class="ticket-meta">${date}</div>
${sale.customer ? `<div class="customer">Client : ${sale.customer.name}</div>` : ''}
${sale.commercial ? `<div class="customer">Commercial : ${sale.commercial.name}</div>` : ''}
${payStatus === 'non_regle' ? `<div class="status-unpaid">NON RÉGLÉ — À PAYER</div>` : payStatus === 'partiel' ? `<div class="status-unpaid">RÈGLEMENT PARTIEL</div>` : ''}

<hr class="sep">

<table>
  <tr class="items-header">
    <td class="desc">Article</td>
    <td class="qty">Qté</td>
    <td class="price">P.U.</td>
    <td class="total">Total</td>
  </tr>
  ${itemsHtml}
</table>

<hr class="sep">

<table class="totals-table">
  <tr>
    <td class="lbl">Sous-total</td>
    <td class="val">${f(sale.subtotal)} ${currency}</td>
  </tr>
  ${sale.discount_amount > 0 ? `
  <tr class="discount">
    <td class="lbl">Remise</td>
    <td class="val">- ${f(sale.discount_amount)} ${currency}</td>
  </tr>` : ''}
  ${sale.tax_rate > 0 ? `
  <tr class="tax">
    <td class="lbl">TVA (${sale.tax_rate}%)</td>
    <td class="val">${f(sale.tax_amount)} ${currency}</td>
  </tr>` : ''}
  <tr class="total-row">
    <td class="lbl">TOTAL</td>
    <td class="val">${f(sale.total)} ${currency}</td>
  </tr>
</table>

<hr class="sep">

${payStatus === 'non_regle' ? `
<div class="pay-label">Statut du règlement</div>
<table>
  <tr class="change-row">
    <td>NON RÉGLÉ · Reste à payer</td>
    <td class="total bold">${f(remainingDue)} ${currency}</td>
  </tr>
</table>` : `
<div class="pay-label">Règlement</div>
<table>
  ${paymentsHtml}
  <tr class="total-row" style="font-size:12px">
    <td class="lbl">Total réglé</td>
    <td class="val">${f(totalPaid)} ${currency}</td>
  </tr>
</table>
${remainingDue > 0 ? `
<table>
  <tr class="change-row">
    <td>Reste à payer</td>
    <td class="total bold">${f(remainingDue)} ${currency}</td>
  </tr>
</table>` : change > 0 ? `
<table>
  <tr class="change-row">
    <td>Monnaie rendue</td>
    <td class="total bold">${f(change)} ${currency}</td>
  </tr>
</table>` : ''}`}

<hr class="sep">

<div class="footer">
  ${settings?.invoice_footer ?? 'Merci pour votre visite !'}
  <br>— Conservez ce ticket —
</div>

</body></html>`;
}

// ── Order ticket HTML (kitchen/bar printer) ────────────────────────
function buildOrderTicketHtml(sale: PosSale, settings: CompanySettings | null, printerName: string, families: ProductFamily[], products: Product[]) {
  const f = (n: number | string | null | undefined) =>
    new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Number(n) || 0);
  const date = new Date(sale.created_at).toLocaleString('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });

  const items = (sale.items ?? []).filter(i => {
    if (!i.product_id) return false;
    const prod = products.find(p => p.id === i.product_id);
    const fam = prod ? families.find(fa => fa.id === prod.family_id) : undefined;
    return fam?.printer_name === printerName;
  });
  if (items.length === 0) return null;

  const itemsHtml = items.map(i =>
    `<tr>
      <td class="qty">${f(i.quantity)}</td>
      <td class="desc">${i.description}</td>
    </tr>`
  ).join('');

  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8">
<title>Bon de commande ${printerName} — ${sale.sale_number}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Courier New', monospace; font-size: 14px; color: #000; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @media screen {
    html { background: #e8e8e8; min-height: 100vh; }
    body { width: 80mm; max-width: 100%; margin: 20px auto; padding: 6mm 5mm 12mm;
           box-shadow: 0 4px 20px rgba(0,0,0,.18); border-radius: 2px; }
  }
  @media print {
    body { width: 80mm; padding: 3mm 4mm 8mm; }
  }

  .printer-label { text-align: center; font-weight: 900; font-size: 18px; background: #000; color: #fff; padding: 6px; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 2px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .title { text-align: center; font-weight: 900; font-size: 15px; letter-spacing: 1px; text-transform: uppercase; color: #000; }
  .meta  { text-align: center; font-size: 12px; font-weight: 700; color: #000; margin-top: 1px; }
  .customer { font-size: 13px; text-align: center; font-weight: 900; color: #000; margin-top: 3px; }
  .sep       { border: none; border-top: 1px dashed #000; margin: 5px 0; }
  .sep-solid { border: none; border-top: 2px solid #000; margin: 5px 0; }

  table { width: 100%; border-collapse: collapse; }
  td { padding: 4px 2px; vertical-align: top; font-size: 14px; font-weight: 700; color: #000; }
  .items-header td { font-weight: 900; font-size: 11px; text-transform: uppercase; border-bottom: 2px solid #000; padding-bottom: 3px; color: #000; }
  .qty  { width: 15%; text-align: center; font-weight: 900; font-size: 17px; color: #000; }
  .desc { width: 85%; font-weight: 700; color: #000; }

  .footer { text-align: center; font-size: 11px; font-weight: 700; color: #000; margin-top: 6px; }

  @media print {
    @page { size: 80mm 200mm; margin: 0; }
    body { padding: 2mm 3mm 5mm; }
  }
</style></head>
<body>

<div class="printer-label">${printerName}</div>
<div class="title">Bon de commande</div>
<div class="meta">${sale.sale_number}</div>
<div class="meta">${date}</div>
${sale.customer ? `<div class="customer">${sale.customer.name}</div>` : ''}
${sale.commercial ? `<div class="meta">Commercial : ${sale.commercial.name}</div>` : ''}

<hr class="sep-solid">

<table>
  <tr class="items-header">
    <td class="qty">Qté</td>
    <td class="desc">Article</td>
  </tr>
  ${itemsHtml}
</table>

<hr class="sep-solid">

<div class="footer">
  ${settings?.name ?? ''}
</div>

</body></html>`;
}

// ── Main POS component ──────────────────────────────────────────
export function PosPage({ posSales, products, customers, settings, families, commerciaux, heldCarts, priceTypes, locationId, locations = [], onLocationChange, activeCaisseId, caisseOpenedAt, caisseOpeningAmount, openCaisses, onOpenCaisse, onCreateSale, onSettleSale, onHoldCart, onDeleteHeldCart, isAdmin, onDeleteSale, onReturnSaleItems, manualOffline = false, isOnline = true, pendingCount = 0, onToggleManualOffline }: PosPageProps) {
  const [, setReturnSaving] = useState(false);
  const [returnSale, setReturnSale] = useState<PosSale | null>(null);
  const [settleSaleTarget, setSettleSaleTarget] = useState<PosSale | null>(null);
  const [recentFilter, setRecentFilter] = useState<'all' | 'unpaid'>('all');
  const currency = settings?.currency ?? 'FCFA';

  const unpaidSalesCount = useMemo(
    () => posSales.filter(s => getPosSalePaymentStatus(s).remaining > 0).length,
    [posSales],
  );
  const visibleRecentSales = useMemo(() => {
    const base = recentFilter === 'unpaid'
      ? posSales.filter(s => getPosSalePaymentStatus(s).remaining > 0)
      : posSales;
    return base.slice(0, 50);
  }, [posSales, recentFilter]);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [discountAmt, setDiscountAmt] = useState('0');
  const [taxRate, setTaxRate] = useState('0');
  const [selectedCustomer, setSelectedCustomer] = useState<string>('');
  const [selectedCommercial, setSelectedCommercial] = useState<string>('');
  const [selectedPriceType, setSelectedPriceType] = useState<string>('');
  const [notes, setNotes] = useState('');

  const [tenders, setTenders] = useState<TenderLine[]>([]);
  const [, setShowPayment] = useState(false);

  const [query, setQuery] = useState('');
  const [familyFilter, setFamilyFilter] = useState<string>('all');
  const [category, setCategory] = useState<'all' | 'low'>('all');

  const [showRecent, setShowRecent] = useState(false);
  const [lastSale, setLastSale] = useState<PosSale | null>(null);
  const [saving, setSaving] = useState(false);
  const [posError, setPosError] = useState<string | null>(null);

  // Hold cart modal
  const [showHold, setShowHold] = useState(false);
  const [holdLabel, setHoldLabel] = useState('');
  const [holdSaving, setHoldSaving] = useState(false);

  // Caisse open/close modal
  const [showCaisse, setShowCaisse] = useState(false);
  const [openingAmount, setOpeningAmount] = useState('0');
  const [caisseNotes, setCaisseNotes] = useState('');
  const [caisseSaving, setCaisseSaving] = useState(false);
  const [caisseError, setCaisseError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [showManualBarcode, setShowManualBarcode] = useState(false);
  const [manualBarcode, setManualBarcode] = useState('');
  const [autoAddBarcode, setAutoAddBarcode] = useState(true);
  const [manualBarcodeFeedback, setManualBarcodeFeedback] = useState<ScanFeedback | null>(null);

  useEffect(() => {
    if (!caisseOpenedAt) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [caisseOpenedAt]);

  const caisseElapsed = useMemo(() => {
    if (!caisseOpenedAt) return '';
    const ms = nowTick - new Date(caisseOpenedAt).getTime();
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }, [caisseOpenedAt, nowTick]);

  // Mobile: 'products' | 'cart' | 'held'
  const [mobileView, setMobileView] = useState<'products' | 'cart' | 'held'>('products');

  const searchRef = useRef<HTMLInputElement>(null);
  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const barcodeFeedbackTimerRef = useRef<number | null>(null);

  const activeProducts = useMemo(() => {
    const q = query.toLowerCase();
    return products.filter(p => p.active && (
      category !== 'low' || (p.track_stock && p.stock_quantity <= p.stock_min)
    ) && (
      !q ||
      p.name.toLowerCase().includes(q) ||
      (p.reference ?? '').toLowerCase().includes(q) ||
      (p.barcode ?? '').toLowerCase().includes(q)
    ) && (
      familyFilter === 'all' || p.family_id === familyFilter
    ));
  }, [products, query, category, familyFilter]);

  const subtotal    = useMemo(() => cart.reduce((s, l) => s + l.unit_price * l.quantity, 0), [cart]);
  const discAmt     = Math.min(Math.round((parseFloat(discountAmt) || 0) * 100) / 100, subtotal);
  const afterDisc   = subtotal - discAmt;
  const taxAmt      = Math.round(afterDisc * (parseFloat(taxRate) || 0) / 100);
  const total       = afterDisc + taxAmt;
  const totalTendered = useMemo(() => tenders.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0), [tenders]);
  const change      = Math.max(0, totalTendered - total);
  const remaining   = Math.max(0, total - totalTendered);
  const cartQty     = cart.reduce((s, l) => s + l.quantity, 0);

  const posPriceTypes = useMemo(() => {
    return priceTypes
      .filter(pt => {
        if (!pt.active) return false;
        const norm = pt.name.trim().toLowerCase();
        if (norm === 'prix mini' || norm === 'prix maxi') return false;
        return isPriceTypeForLocation(pt, locationId);
      })
      .sort((a, b) => a.sort_order - b.sort_order);
  }, [priceTypes, locationId]);

  useEffect(() => {
    if (!selectedPriceType) return;
    if (!posPriceTypes.some(pt => pt.id === selectedPriceType)) {
      setSelectedPriceType('');
      setCart(prev => prev.map(line => {
        const prod = products.find(p => p.id === line.product_id);
        return prod ? { ...line, unit_price: prod.price } : line;
      }));
    }
  }, [posPriceTypes, selectedPriceType, products]);

  function getPriceForProduct(p: Product): number {
    if (!selectedPriceType) return p.price;
    const entry = (p.prices ?? []).find(e =>
      e.price_type_id === selectedPriceType &&
      (!locationId || !e.location_id || e.location_id === locationId)
    );
    return entry != null ? entry.price : p.price;
  }

  function stockFor(productId: string | null): number | null {
    if (!productId) return null;
    const p = products.find(pr => pr.id === productId);
    if (!p || !p.track_stock) return null;
    return p.stock_quantity;
  }

  function clampQty(productId: string | null, requested: number): number {
    const max = stockFor(productId);
    if (max == null) return requested;
    return Math.min(requested, Math.max(0, max));
  }

  function addToCart(p: Product) {
    setPosError(null);
    const unitPrice = getPriceForProduct(p);
    setCart(prev => {
      const existing = prev.find(l => l.product_id === p.id);
      if (existing) {
        const next = clampQty(p.id, existing.quantity + 1);
        if (next === existing.quantity) return prev;
        return prev.map(l => l.product_id === p.id ? { ...l, quantity: next } : l);
      }
      if (p.track_stock && p.stock_quantity <= 0) return prev;
      return [...prev, { key: uid(), product_id: p.id, description: p.name, unit_price: unitPrice, unit_cost: Number(p.purchase_price) || 0, quantity: 1 }];
    });
  }

  function handleBarcodeScan(rawCode: string): ScanFeedback {
    const code = rawCode.trim();
    const codeLower = code.toLowerCase();
    const isNumericBarcode = /^\d{8,14}$/.test(code);
    const strippedCode = isNumericBarcode ? code.replace(/^0+/, '') : '';

    const activeCatalog = products.filter(p => p.active);
    const matched =
      activeCatalog.find(p => (p.barcode ?? '').trim().toLowerCase() === codeLower) ??
      (isNumericBarcode
        ? activeCatalog.find(p => {
            const bc = (p.barcode ?? '').trim();
            return /^\d{8,14}$/.test(bc) && bc.replace(/^0+/, '') === strippedCode;
          })
        : undefined) ??
      activeCatalog.find(p => (p.reference ?? '').trim().toLowerCase() === codeLower) ??
      (isNumericBarcode
        ? activeCatalog.find(p => {
            const ref = (p.reference ?? '').trim();
            return /^\d{8,14}$/.test(ref) && ref.replace(/^0+/, '') === strippedCode;
          })
        : undefined) ??
      activeCatalog.find(p => p.id === code);

    if (!matched) {
      return {
        status: 'not_found',
        code,
        message: 'Aucun article trouvé pour ce code-barres',
      };
    }

    const inCartQty = cart.find(l => l.product_id === matched.id)?.quantity ?? 0;
    if (matched.track_stock) {
      if (matched.stock_quantity <= 0) {
        return {
          status: 'out_of_stock',
          code,
          product: matched,
          message: `Rupture de stock : ${matched.name}`,
        };
      }
      if (inCartQty + 1 > matched.stock_quantity) {
        return {
          status: 'out_of_stock',
          code,
          product: matched,
          message: `Stock maximum atteint (${fmtQty(matched.stock_quantity)}) : ${matched.name}`,
        };
      }
    }

    addToCart(matched);
    const nextQty = inCartQty + 1;
    return {
      status: 'added',
      code,
      product: matched,
      newQty: nextQty,
      message: `${matched.name} ajouté au panier (×${fmtQty(nextQty)})`,
    };
  }

  function showTransientBarcodeFeedback(fb: ScanFeedback) {
    setManualBarcodeFeedback(fb);
    if (barcodeFeedbackTimerRef.current !== null) {
      window.clearTimeout(barcodeFeedbackTimerRef.current);
    }
    barcodeFeedbackTimerRef.current = window.setTimeout(() => {
      setManualBarcodeFeedback(null);
      barcodeFeedbackTimerRef.current = null;
    }, 4000);
  }

  useEffect(() => {
    return () => {
      if (barcodeFeedbackTimerRef.current !== null) {
        window.clearTimeout(barcodeFeedbackTimerRef.current);
      }
    };
  }, []);

  // Automatic real-time product lookup from manual barcode input
  const manualBarcodeLookup = useMemo(() => {
    const code = manualBarcode.trim();
    if (!code) {
      return { exact: undefined as Product | undefined, hasLongerPrefix: false, suggestions: [] as Product[] };
    }
    const codeLower = code.toLowerCase();
    const isNumericBarcode = /^\d{8,14}$/.test(code);
    const strippedCode = isNumericBarcode ? code.replace(/^0+/, '') : '';
    const activeCatalog = products.filter(p => p.active);

    const exact =
      activeCatalog.find(p => (p.barcode ?? '').trim().toLowerCase() === codeLower) ??
      (isNumericBarcode
        ? activeCatalog.find(p => {
            const bc = (p.barcode ?? '').trim();
            return /^\d{8,14}$/.test(bc) && bc.replace(/^0+/, '') === strippedCode;
          })
        : undefined) ??
      activeCatalog.find(p => (p.reference ?? '').trim().toLowerCase() === codeLower) ??
      (isNumericBarcode
        ? activeCatalog.find(p => {
            const ref = (p.reference ?? '').trim();
            return /^\d{8,14}$/.test(ref) && ref.replace(/^0+/, '') === strippedCode;
          })
        : undefined) ??
      activeCatalog.find(p => p.id === code);

    const hasLongerPrefix = activeCatalog.some(p => {
      if (exact && p.id === exact.id) return false;
      const bcLower = (p.barcode ?? '').trim().toLowerCase();
      const refLower = (p.reference ?? '').trim().toLowerCase();
      return (
        (bcLower.length > codeLower.length && bcLower.startsWith(codeLower)) ||
        (refLower.length > codeLower.length && refLower.startsWith(codeLower))
      );
    });

    const codeStarts = activeCatalog.filter(p => {
      const bcLower = (p.barcode ?? '').trim().toLowerCase();
      const refLower = (p.reference ?? '').trim().toLowerCase();
      return (bcLower && bcLower.startsWith(codeLower)) || (refLower && refLower.startsWith(codeLower));
    });
    const codeContains = activeCatalog.filter(p => {
      const bcLower = (p.barcode ?? '').trim().toLowerCase();
      const refLower = (p.reference ?? '').trim().toLowerCase();
      const starts = (bcLower && bcLower.startsWith(codeLower)) || (refLower && refLower.startsWith(codeLower));
      return !starts && (bcLower.includes(codeLower) || refLower.includes(codeLower));
    });
    const nameContains = code.length >= 2
      ? activeCatalog.filter(p => {
          const bcLower = (p.barcode ?? '').trim().toLowerCase();
          const refLower = (p.reference ?? '').trim().toLowerCase();
          return !bcLower.includes(codeLower) && !refLower.includes(codeLower) && p.name.toLowerCase().includes(codeLower);
        })
      : [];

    const combined = [...codeStarts, ...codeContains, ...nameContains];
    if (exact && !combined.some(p => p.id === exact.id)) {
      combined.unshift(exact);
    }

    return {
      exact,
      hasLongerPrefix,
      suggestions: combined.slice(0, 5),
    };
  }, [manualBarcode, products]);

  function submitManualBarcode(codeOverride?: string) {
    const raw = (codeOverride ?? manualBarcode).trim();
    if (!raw) return;

    // If exact match exists (or a single unambiguous suggestion on manual submit), process it
    let fb = handleBarcodeScan(raw);
    if (fb.status === 'not_found' && !codeOverride && manualBarcodeLookup.suggestions.length === 1) {
      const only = manualBarcodeLookup.suggestions[0];
      fb = handleBarcodeScan(only.barcode?.trim() || only.reference?.trim() || only.id);
    }

    showTransientBarcodeFeedback(fb);
    if (fb.status === 'added') {
      setManualBarcode('');
      barcodeInputRef.current?.focus();
    }
  }

  // Automatically trigger product addition when a valid barcode is typed and autoAddBarcode is active
  const autoSubmitRef = useRef(submitManualBarcode);
  autoSubmitRef.current = submitManualBarcode;

  useEffect(() => {
    if (!showManualBarcode || !autoAddBarcode) return;
    const trimmed = manualBarcode.trim();
    if (trimmed.length < 3 || !manualBarcodeLookup.exact) return;

    const delay = manualBarcodeLookup.hasLongerPrefix ? 650 : 280;
    const timer = window.setTimeout(() => {
      autoSubmitRef.current(trimmed);
    }, delay);

    return () => window.clearTimeout(timer);
  }, [showManualBarcode, autoAddBarcode, manualBarcode, manualBarcodeLookup.exact, manualBarcodeLookup.hasLongerPrefix]);

  function updateQty(key: string, delta: number) {
    setPosError(null);
    setCart(prev => prev.map(l => {
      if (l.key !== key) return l;
      const next = clampQty(l.product_id, l.quantity + delta);
      return { ...l, quantity: next };
    }).filter(l => l.quantity > 0));
  }

  function setQty(key: string, val: string) {
    setPosError(null);
    if (val === '') { setCart(prev => prev.map(l => l.key === key ? { ...l, quantity: 0 } : l)); return; }
    const q = parseFloat(val) || 0;
    setCart(prev => prev.map(l => {
      if (l.key !== key) return l;
      return { ...l, quantity: clampQty(l.product_id, q) };
    }));
  }

  function setPrice(key: string, val: string) {
    setCart(prev => prev.map(l => l.key === key ? { ...l, unit_price: parseFloat(val) || 0 } : l));
  }

  function setDescription(key: string, val: string) {
    setCart(prev => prev.map(l => l.key === key ? { ...l, description: val } : l));
  }

  function removeFromCart(key: string) {
    setPosError(null);
    setCart(prev => prev.filter(l => l.key !== key));
  }

  function clearCart() {
    setCart([]); setDiscountAmt('0'); setTaxRate('0');
    setSelectedCustomer(''); setSelectedCommercial(''); setSelectedPriceType(''); setNotes(''); setTenders([]);
    setShowPayment(false); setLastSale(null); setPosError(null); setMobileView('products');
  }

  async function handleHoldCart() {
    const validCart = cart.filter(l => l.quantity > 0);
    if (validCart.length === 0) return;
    setHoldSaving(true);
    try {
      await onHoldCart({
        label: holdLabel.trim() || `Panier ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`,
        commercial_id: selectedCommercial || null,
        customer_id: selectedCustomer || null,
        items: validCart,
        discount_pct: 0,
        discount_amount: parseFloat(discountAmt) || 0,
        tax_rate: parseFloat(taxRate) || 0,
        notes,
        location_id: locationId,
      });
      setShowHold(false);
      setHoldLabel('');
      clearCart();
    } finally {
      setHoldSaving(false);
    }
  }

  function resumeHeldCart(held: HeldCart) {
    setCart(held.items.map(i => ({ ...i, unit_cost: 0 })));
    setDiscountAmt(String(held.discount_amount ?? 0));
    setTaxRate(String(held.tax_rate));
    setSelectedCustomer(held.customer_id ?? '');
    setSelectedCommercial(held.commercial_id ?? '');
    setSelectedPriceType('');
    setNotes(held.notes);
    setTenders([]);
    onDeleteHeldCart(held.id);
    setMobileView('products');
  }

  function addTender(method: PaymentMethod) {
    setPosError(null);
    if (tenders.find(t => t.method === method)) return;
    const amt = remaining > 0 ? String(Math.ceil(remaining)) : '';
    setTenders(prev => [...prev, { method, amount: amt, reference: '' }]);
  }

  function removeTender(method: PaymentMethod) {
    setPosError(null);
    setTenders(prev => prev.filter(t => t.method !== method));
  }

  function updateTender(method: PaymentMethod, patch: Partial<TenderLine>) {
    setPosError(null);
    setTenders(prev => prev.map(t => t.method === method ? { ...t, ...patch } : t));
  }

  function applyExactCash(): TenderLine[] {
    if (cart.length === 0) return tenders;
    setPosError(null);
    setShowRecent(false);
    const existingCash = tenders.find(t => t.method === 'especes');
    let nextTenders: TenderLine[];
    if (existingCash) {
      const otherTotal = tenders
        .filter(t => t.method !== 'especes')
        .reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
      const needed = Math.max(0, Math.ceil(total - otherTotal));
      nextTenders = tenders.map(t => t.method === 'especes' ? { ...t, amount: String(needed) } : t);
    } else {
      const needed = remaining > 0 ? Math.ceil(remaining) : Math.ceil(total);
      nextTenders = [...tenders, { method: 'especes', amount: String(needed), reference: '' }];
    }
    setTenders(nextTenders);
    return nextTenders;
  }

  const stockErrors = useMemo(() => {
    return cart
      .map(l => {
        const max = stockFor(l.product_id);
        if (max == null) return null;
        if (l.quantity > max) return { name: l.description, max };
        return null;
      })
      .filter((x): x is { name: string; max: number } => x != null);
  }, [cart, products]);

  async function handleCaisseSubmit() {
    setCaisseSaving(true);
    setCaisseError(null);
    try {
      await onOpenCaisse({
        opening_amount: parseFloat(openingAmount) || 0,
        notes: caisseNotes,
      });
      setShowCaisse(false);
    } catch (e) {
      setCaisseError(e instanceof Error ? translateError(e.message) : 'Erreur lors de l’ouverture de la caisse');
    } finally {
      setCaisseSaving(false);
    }
  }

  async function submitSale(overrideTenders?: TenderLine[]) {
    if (saving || cart.length === 0) return;
    const validCart = cart.filter(l => l.quantity > 0);
    if (validCart.length === 0) return;

    if (!locationId) {
      setPosError('Sélectionnez d’abord une boutique pour valider la vente.');
      return;
    }
    if (!activeCaisseId) {
      setOpeningAmount('0');
      setCaisseNotes('');
      setCaisseError(null);
      setShowCaisse(true);
      setPosError('Ouvrez d’abord la caisse pour pouvoir enregistrer la vente.');
      return;
    }
    if (stockErrors.length > 0) {
      setPosError(`Stock insuffisant pour : ${stockErrors.map(e => `${e.name} (dispo. ${e.max})`).join(', ')}`);
      return;
    }

    const effectiveTenders = overrideTenders ?? tenders;
    const effectivePaid = effectiveTenders.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    if (total - effectivePaid > 0) {
      setMobileView('cart');
      setPosError('Règlement incomplet : ajoutez un mode de règlement (F9 pour Espèces exact ou Ctrl+Maj+S pour encaisser directement).');
      return;
    }

    setPosError(null);
    setSaving(true);
    try {
      const input: CreateSaleInput = {
        customer_id: selectedCustomer || null,
        commercial_id: selectedCommercial || null,
        caisse_id: activeCaisseId ?? null,
        items: validCart.map(l => ({ product_id: l.product_id, description: l.description, quantity: l.quantity, unit_price: l.unit_price, unit_cost: l.unit_cost })),
        tenders: effectiveTenders.map(t => ({ method: t.method, amount: parseFloat(t.amount) || 0, reference: t.reference })).filter(t => t.amount > 0),
        discount_pct: 0,
        discount_amount: parseFloat(discountAmt) || 0,
        tax_rate: parseFloat(taxRate) || 0,
        notes,
      };
      const sale = await onCreateSale(input);
      const enrichedSale: PosSale = {
        ...sale,
        customer: sale.customer ?? (sale.customer_id ? customers.find(c => c.id === sale.customer_id) : undefined),
        commercial: sale.commercial ?? (sale.commercial_id ? commerciaux.find(c => c.id === sale.commercial_id) : undefined),
      };
      setLastSale(enrichedSale);
    } catch (e) {
      setPosError(e instanceof Error ? translateError(e.message) : 'Erreur lors de l’enregistrement de la vente');
    } finally {
      setSaving(false);
    }
  }

  async function handleValidate() {
    await submitSale();
  }

  function enrichSaleForReceipt(sale: PosSale): PosSale {
    return {
      ...sale,
      customer: sale.customer ?? (sale.customer_id ? customers.find(c => c.id === sale.customer_id) : undefined),
      commercial: sale.commercial ?? (sale.commercial_id ? commerciaux.find(c => c.id === sale.commercial_id) : undefined),
    };
  }

  function printReceipt(sale: PosSale) {
    const fullSale = enrichSaleForReceipt(sale);
    printInIframe(buildReceiptHtml(fullSale, settings, products));

    const printerNames = new Set<string>();
    for (const item of (fullSale.items ?? [])) {
      if (!item.product_id) continue;
      const prod = products.find(p => p.id === item.product_id);
      const fam = prod ? families.find(fa => fa.id === prod.family_id) : undefined;
      if (fam?.printer_name) printerNames.add(fam.printer_name);
    }

    let delay = 800;
    for (const pn of printerNames) {
      const html = buildOrderTicketHtml(fullSale, settings, pn, families, products);
      if (!html) continue;
      setTimeout(() => printInIframe(html), delay);
      delay += 800;
    }
  }

  const [pdfExporting, setPdfExporting] = useState(false);

  async function exportReceiptPdf(sale: PosSale) {
    setPdfExporting(true);
    try {
      const fullSale = enrichSaleForReceipt(sale);
      await exportHtmlToPdf(buildReceiptHtml(fullSale, settings, products), `${fullSale.sale_number}.pdf`, 'receipt');
    } finally {
      setPdfExporting(false);
    }
  }

  // ── Keyboard shortcuts (ref-synced listener) ──────────────────
  const shortcutHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutHandlerRef.current = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const isInput = Boolean(
      target && (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      )
    );
    const mod = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();

    // F1 or '?' (outside inputs): Toggle keyboard shortcuts help
    if (e.key === 'F1' || (!mod && !e.altKey && !isInput && e.key === '?')) {
      e.preventDefault();
      setShowShortcuts(v => !v);
      return;
    }

    // Escape: close active modal, return from post-sale screen, or clear search
    if (e.key === 'Escape') {
      if (showScanner) { e.preventDefault(); setShowScanner(false); return; }
      if (showShortcuts) { e.preventDefault(); setShowShortcuts(false); return; }
      if (showHold) { e.preventDefault(); setShowHold(false); return; }
      if (showCaisse) { e.preventDefault(); setShowCaisse(false); return; }
      if (returnSale) { e.preventDefault(); setReturnSale(null); return; }
      if (lastSale) { e.preventDefault(); clearCart(); return; }
      if (showRecent) { e.preventDefault(); setShowRecent(false); return; }
      if (target === barcodeInputRef.current) {
        e.preventDefault();
        if (manualBarcode) {
          setManualBarcode('');
        } else {
          setShowManualBarcode(false);
          barcodeInputRef.current?.blur();
        }
        return;
      }
      if (query) { e.preventDefault(); setQuery(''); return; }
      if (showManualBarcode) { e.preventDefault(); setShowManualBarcode(false); return; }
      if (isInput && target) { target.blur(); }
      return;
    }

    // Block POS action shortcuts while a sub-modal is open
    if (showScanner || showShortcuts || showHold || showCaisse || returnSale) return;

    // Post-sale confirmation screen shortcuts
    if (lastSale) {
      if (mod && keyLower === 'p') {
        e.preventDefault();
        printReceipt(lastSale);
        return;
      }
      if ((mod && keyLower === 'e') || (!mod && !isInput && e.key === 'Enter')) {
        e.preventDefault();
        clearCart();
        setTimeout(() => searchRef.current?.focus(), 50);
        return;
      }
      return;
    }

    // Ctrl+S / Cmd+S: Validate sale (Ctrl+Shift+S: auto-fill exact cash + validate)
    if (mod && keyLower === 's') {
      e.preventDefault();
      if (cart.length === 0 || saving) return;
      if (e.shiftKey) {
        const updatedTenders = remaining > 0 ? applyExactCash() : tenders;
        void submitSale(updatedTenders);
      } else {
        void submitSale();
      }
      return;
    }

    // Ctrl+E / Cmd+E: Clear cart
    if (mod && keyLower === 'e') {
      e.preventDefault();
      if (cart.length > 0 || query || showRecent) {
        clearCart();
        setShowRecent(false);
      }
      setTimeout(() => searchRef.current?.focus(), 30);
      return;
    }

    // F3 or Alt+B: Open camera barcode scanner
    if (e.key === 'F3' || (e.altKey && !mod && keyLower === 'b')) {
      e.preventDefault();
      setShowRecent(false);
      setShowScanner(true);
      return;
    }

    // F6 or Alt+M: Open / focus manual barcode input
    if (e.key === 'F6' || (e.altKey && !mod && keyLower === 'm')) {
      e.preventDefault();
      setShowRecent(false);
      setMobileView('products');
      setShowManualBarcode(true);
      setTimeout(() => {
        barcodeInputRef.current?.focus();
        barcodeInputRef.current?.select();
      }, 20);
      return;
    }

    // F2, Ctrl+F / Cmd+F, or '/' outside inputs: Focus product search
    if (e.key === 'F2' || (mod && !e.shiftKey && keyLower === 'f') || (!mod && !e.altKey && !isInput && e.key === '/')) {
      e.preventDefault();
      setShowRecent(false);
      setMobileView('products');
      setTimeout(() => {
        searchRef.current?.focus();
        searchRef.current?.select();
      }, 20);
      return;
    }

    // F9 or Ctrl+D / Cmd+D: Exact cash tender ("Espèces exact")
    if (e.key === 'F9' || (mod && !e.shiftKey && keyLower === 'd')) {
      e.preventDefault();
      if (cart.length > 0) {
        applyExactCash();
      }
      return;
    }

    // F4 or Ctrl+H / Cmd+H: Put cart on hold ("Mettre en attente")
    if (e.key === 'F4' || (mod && !e.shiftKey && keyLower === 'h')) {
      e.preventDefault();
      if (cart.length > 0 && !saving) {
        setHoldLabel('');
        setShowHold(true);
      }
      return;
    }

    // F8 or Alt+R: Toggle recent receipts
    if (e.key === 'F8' || (e.altKey && !mod && keyLower === 'r')) {
      e.preventDefault();
      setShowRecent(v => !v);
      setMobileView('cart');
      return;
    }

    // Outside inputs: +/- adjust quantity of last cart line, Delete removes last cart line
    if (!isInput && !mod && !e.altKey && cart.length > 0 && !showRecent) {
      const lastLine = cart[cart.length - 1];
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        updateQty(lastLine.key, 1);
        return;
      }
      if (e.key === '-') {
        e.preventDefault();
        updateQty(lastLine.key, -1);
        return;
      }
      if (e.key === 'Delete') {
        e.preventDefault();
        removeFromCart(lastLine.key);
      }
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => shortcutHandlerRef.current(e);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // ── Sale confirmation screen ──────────────────────────────────
  if (lastSale) {
    const paidTotal = (lastSale.payments ?? []).reduce((s, p) => s + Number(p.amount), 0);
    const saleChange = Math.max(0, paidTotal - Number(lastSale.total));
    return (
      <div className="flex h-full flex-col items-center justify-center p-6">
        {/* Receipt card */}
        <div className="w-full max-w-xs bg-white rounded-2xl border border-gray-200 shadow-xl overflow-hidden">
          {/* Header band */}
          <div className="bg-emerald-600 px-5 py-4 text-white text-center">
            <CheckCircle className="h-10 w-10 mx-auto mb-2 opacity-90" />
            <p className="font-bold text-lg">Vente enregistrée</p>
            <p className="text-emerald-100 text-sm">{lastSale.sale_number}</p>
          </div>

          {/* Items summary */}
          <div className="px-5 py-3 divide-y divide-gray-100">
            {(lastSale.items ?? []).map((item, i) => (
              <div key={i} className="flex justify-between py-2 text-base">
                <span className="text-gray-800 font-semibold flex-1 pr-2 truncate">{item.description} × {fmtQty(item.quantity)}</span>
                <span className="font-bold tabular-nums text-gray-900">{fmtN(item.total, '')}</span>
              </div>
            ))}
          </div>

          {/* Totals */}
          <div className="border-t border-dashed border-gray-300 mx-4" />
          <div className="px-5 py-3 space-y-1.5">
            {lastSale.discount_amount > 0 && (
              <div className="flex justify-between text-base text-red-500">
                <span>Remise</span>
                <span className="tabular-nums">− {fmtN(lastSale.discount_amount, '')}</span>
              </div>
            )}
            {lastSale.tax_rate > 0 && (
              <div className="flex justify-between text-base font-semibold text-gray-600">
                <span>TVA ({lastSale.tax_rate}%)</span>
                <span className="tabular-nums">{fmtN(lastSale.tax_amount, '')}</span>
              </div>
            )}
            <div className="flex justify-between text-lg font-bold text-gray-900">
              <span>TOTAL</span>
              <span className="tabular-nums">{fmtN(lastSale.total, currency)}</span>
            </div>
          </div>

          {/* Payments */}
          <div className="border-t border-gray-100 px-5 py-3 space-y-1">
            <p className="text-xs font-bold text-gray-600 uppercase tracking-wider mb-1.5">Règlement</p>
            {(lastSale.payments ?? []).map((p, i) => {
              const label = ALL_PAYMENT_METHODS.find(m => m.value === p.method)?.label ?? p.method;
              return (
                <div key={i} className="flex justify-between text-base">
                  <span className="font-semibold text-gray-700">{label}</span>
                  <span className="font-bold tabular-nums text-gray-900">{fmtN(p.amount, currency)}</span>
                </div>
              );
            })}
          </div>

          {/* Change */}
          {saleChange > 0 && (
            <div className="mx-4 mb-3 flex justify-between rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-base font-bold text-amber-700">
              <span>Monnaie à rendre</span>
              <span className="tabular-nums">{fmtN(saleChange, currency)}</span>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="mt-5 flex gap-3 w-full max-w-sm">
          <button
            onClick={() => printReceipt(lastSale)}
            title="Imprimer le reçu (Ctrl+P)"
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition shadow-sm"
          >
            <Printer className="h-4 w-4 shrink-0" />
            <span>Imprimer</span>
            <kbd className="hidden sm:inline rounded border border-gray-200 bg-gray-50 px-1 py-0.5 font-mono text-[10px] font-semibold text-gray-400">Ctrl+P</kbd>
          </button>
          <button
            onClick={() => exportReceiptPdf(lastSale)}
            disabled={pdfExporting}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition shadow-sm disabled:opacity-50"
          >
            <FileDown className="h-4 w-4 shrink-0" />
            <span>{pdfExporting ? 'PDF…' : 'PDF'}</span>
          </button>
          <button
            onClick={clearCart}
            title="Nouvelle vente (Entrée ou Ctrl+E)"
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-3 text-sm font-semibold text-white hover:bg-blue-500 transition shadow-sm"
          >
            <span>Nouvelle vente</span>
            <kbd className="hidden sm:inline rounded bg-blue-700/60 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-100">Entrée</kbd>
          </button>
        </div>
      </div>
    );
  }

  // ── Caisse status bar (page-level, above panels) ──────────────
  const CaisseBar = !locationId ? (
    isAdmin && locations.length > 0 && onLocationChange ? (
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-blue-200 bg-blue-50/80 px-3.5 py-2.5 shadow-sm">
        <div className="flex items-center gap-2 text-xs text-blue-900">
          <MapPin className="h-4 w-4 text-blue-600 shrink-0" />
          <span className="font-semibold">Sélectionnez la boutique dans laquelle enregistrer vos ventes :</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {locations.map(loc => (
            <button
              key={loc.id}
              type="button"
              onClick={() => onLocationChange(loc.id)}
              className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-blue-500 transition active:scale-95"
            >
              {loc.name}
            </button>
          ))}
        </div>
      </div>
    ) : (
      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
        <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
        <p className="text-xs text-amber-700">
          {isAdmin
            ? 'Aucun lieu de vente actif. Créez d’abord une boutique dans Utilisateurs → Lieux de vente pour pouvoir encaisser.'
            : 'Aucune boutique rattachée à votre compte. La vente est bloquée. Contactez un administrateur.'}
        </p>
      </div>
    )
  ) : (
    <div>
      {activeCaisseId ? (
        <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-50/60 px-3.5 py-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold text-emerald-800 tracking-wide uppercase">Caisse ouverte</p>
                <p className="text-[10px] text-emerald-600/80 truncate">
                  {caisseOpenedAt ? `Ouverte ${new Date(caisseOpenedAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}
                </p>
              </div>
            </div>
            {onToggleManualOffline && (
              <button
                type="button"
                onClick={onToggleManualOffline}
                title={
                  manualOffline
                    ? 'Mode hors ligne actif : les ventes sont enregistrées localement pour une impression instantanée. Cliquer pour repasser en ligne et synchroniser.'
                    : 'Activer le mode hors ligne pour enregistrer les ventes localement et imprimer les reçus instantanément'
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold shadow-xs transition active:scale-95 shrink-0 ${
                  manualOffline
                    ? 'border-amber-400 bg-amber-500 text-white hover:bg-amber-600'
                    : !isOnline
                      ? 'border-amber-300 bg-amber-100 text-amber-800 hover:bg-amber-200'
                      : 'border-slate-300 bg-white text-slate-700 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800'
                }`}
              >
                {manualOffline ? (
                  <>
                    <Wifi className="h-3.5 w-3.5 shrink-0" />
                    <span>Hors ligne actif · Repasser en ligne</span>
                    {pendingCount > 0 && (
                      <span className="rounded bg-white/25 px-1.5 py-0.5 text-[10px] font-bold tabular-nums">
                        {pendingCount}
                      </span>
                    )}
                  </>
                ) : !isOnline ? (
                  <>
                    <WifiOff className="h-3.5 w-3.5 shrink-0" />
                    <span>Réseau absent · Rester hors ligne</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3.5 w-3.5 shrink-0" />
                    <span>Mode hors ligne</span>
                  </>
                )}
              </button>
            )}
          </div>
          <div className="mt-2.5 flex items-center gap-3 text-[11px]">
            <div className="flex items-center gap-1.5 rounded-md bg-white/70 px-2 py-1">
              <span className="text-emerald-600/70 font-medium">Durée</span>
              <span className="font-bold tabular-nums text-emerald-800">{caisseElapsed || '—'}</span>
            </div>
            {caisseOpeningAmount != null && (
              <div className="flex items-center gap-1.5 rounded-md bg-white/70 px-2 py-1">
                <span className="text-emerald-600/70 font-medium">Fond</span>
                <span className="font-bold tabular-nums text-emerald-800">{fmtN(caisseOpeningAmount, currency)}</span>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 to-orange-50/60 px-3.5 py-3 shadow-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 shrink-0">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-amber-800 tracking-wide uppercase">Caisse fermée</p>
              <p className="text-[10px] text-amber-600/80 truncate">Ouvrez la caisse pour encaisser</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onToggleManualOffline && (
              <button
                type="button"
                onClick={onToggleManualOffline}
                title={
                  manualOffline
                    ? 'Mode hors ligne actif : cliquer pour repasser en ligne et synchroniser.'
                    : 'Activer le mode hors ligne pour enregistrer et imprimer les reçus instantanément'
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold shadow-xs transition active:scale-95 ${
                  manualOffline
                    ? 'border-amber-400 bg-amber-500 text-white hover:bg-amber-600'
                    : 'border-amber-300 bg-white text-amber-800 hover:bg-amber-100'
                }`}
              >
                {manualOffline ? <Wifi className="h-3.5 w-3.5 shrink-0" /> : <WifiOff className="h-3.5 w-3.5 shrink-0" />}
                <span>{manualOffline ? 'Repasser en ligne' : 'Mode hors ligne'}</span>
              </button>
            )}
            <button
              onClick={() => { setOpeningAmount('0'); setCaisseNotes(''); setCaisseError(null); setShowCaisse(true); }}
              className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-amber-500 transition active:scale-95"
            >
              Ouvrir
            </button>
          </div>
        </div>
      )}
    </div>
  );

  // ── Product panel ─────────────────────────────────────────────
  const ProductPanel = (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="border-b border-gray-200 p-3 flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            ref={searchRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && query.trim()) {
                const q = query.trim().toLowerCase();
                const exactCode = activeProducts.find(
                  p => (p.barcode ?? '').toLowerCase() === q || (p.reference ?? '').toLowerCase() === q
                );
                const target = exactCode ?? (activeProducts.length === 1 ? activeProducts[0] : null);
                if (target && !(target.track_stock && target.stock_quantity <= 0)) {
                  e.preventDefault();
                  addToCart(target);
                  setQuery('');
                }
              }
            }}
            placeholder="Rechercher par nom, référence ou code-barres… (Entrée pour ajouter)"
            className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2.5 pl-9 pr-12 text-sm text-gray-800 placeholder-gray-400 outline-none focus:border-blue-500 focus:bg-white transition"
          />
          {query ? (
            <button
              type="button"
              onClick={() => { setQuery(''); searchRef.current?.focus(); }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-400 hover:bg-gray-200 hover:text-gray-600 transition"
              title="Effacer la recherche (Échap)"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none hidden sm:inline-flex absolute right-2.5 top-1/2 -translate-y-1/2 items-center rounded border border-gray-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-gray-400">
              F2
            </kbd>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowScanner(true)}
          title="Scanner un code-barres avec la caméra (F3 ou Alt+B)"
          className="flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition shrink-0"
        >
          <ScanLine className="h-4 w-4 shrink-0" />
          <span className="hidden sm:inline">Scanner</span>
          <kbd className="hidden xl:inline rounded border border-blue-200 bg-white/80 px-1 py-0.5 font-mono text-[10px] font-semibold text-blue-600">F3</kbd>
        </button>
        <button
          type="button"
          onClick={() => {
            setShowManualBarcode(prev => {
              const next = !prev;
              if (next) {
                setTimeout(() => barcodeInputRef.current?.focus(), 20);
              }
              return next;
            });
          }}
          title="Saisie manuelle de code-barres (F6 ou Alt+M)"
          className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition shrink-0 ${
            showManualBarcode
              ? 'border-indigo-300 bg-indigo-600 text-white shadow-2xs'
              : 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
          }`}
        >
          <Barcode className="h-4 w-4 shrink-0" />
          <span className="hidden sm:inline">Code manuel</span>
          <kbd
            className={`hidden xl:inline rounded border px-1 py-0.5 font-mono text-[10px] font-semibold ${
              showManualBarcode
                ? 'border-indigo-400 bg-indigo-700 text-indigo-100'
                : 'border-indigo-200 bg-white/80 text-indigo-600'
            }`}
          >
            F6
          </kbd>
        </button>
        <button
          onClick={() => setCategory(c => c === 'low' ? 'all' : 'low')}
          className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${category === 'low' ? 'border-amber-400 bg-amber-50 text-amber-700' : 'border-gray-200 text-gray-500 hover:bg-gray-100'}`}
        >
          Stock bas
        </button>
        <button
          type="button"
          onClick={() => setShowShortcuts(true)}
          title="Afficher les raccourcis clavier (F1)"
          className="hidden sm:flex items-center gap-1.5 rounded-lg border border-gray-200 px-2.5 py-2 text-xs font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-700 transition"
        >
          <Keyboard className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Raccourcis</span>
          <kbd className="rounded border border-gray-200 bg-gray-50 px-1 py-0.5 font-mono text-[10px] font-semibold text-gray-500">F1</kbd>
        </button>
        {heldCarts.length > 0 && (
          <button
            onClick={() => setMobileView('held')}
            className="lg:hidden relative rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700"
          >
            <Pause className="h-4 w-4" />
            <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-blue-600 text-[9px] font-bold text-white">{heldCarts.length}</span>
          </button>
        )}
      </div>

      {/* Dedicated Manual Barcode Entry Bar */}
      {showManualBarcode && (
        <div className="border-b border-indigo-100 bg-indigo-50/60 px-3 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Barcode className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-indigo-500" />
              <input
                ref={barcodeInputRef}
                type="text"
                value={manualBarcode}
                onChange={e => setManualBarcode(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && manualBarcode.trim()) {
                    e.preventDefault();
                    submitManualBarcode();
                  }
                }}
                placeholder="Tapez le code-barres (ex. EAN-13, référence SKU)…"
                className="w-full rounded-lg border border-indigo-200 bg-white py-2 pl-9 pr-8 font-mono text-sm text-gray-900 placeholder-gray-400 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition"
              />
              {manualBarcode && (
                <button
                  type="button"
                  onClick={() => {
                    setManualBarcode('');
                    barcodeInputRef.current?.focus();
                  }}
                  title="Effacer le code"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => submitManualBarcode()}
              disabled={!manualBarcode.trim()}
              className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white shadow-2xs hover:bg-indigo-500 disabled:opacity-40 transition shrink-0"
            >
              Ajouter
            </button>

            <label
              title="Ajoute automatiquement l'article au panier dès que le code-barres complet est reconnu"
              className="flex items-center gap-1.5 cursor-pointer select-none rounded-lg border border-indigo-200/80 bg-white/80 px-2.5 py-1.5 text-xs font-medium text-indigo-900"
            >
              <input
                type="checkbox"
                checked={autoAddBarcode}
                onChange={e => setAutoAddBarcode(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Ajout auto</span>
            </label>

            <button
              type="button"
              onClick={() => {
                setShowManualBarcode(false);
                setManualBarcode('');
              }}
              title="Masquer la saisie manuelle (Échap)"
              className="rounded-lg p-1.5 text-indigo-400 hover:bg-indigo-100 hover:text-indigo-700 transition"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Live automatic lookup suggestions while typing */}
          {manualBarcode.trim().length > 0 && (
            manualBarcodeLookup.suggestions.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {manualBarcodeLookup.suggestions.map(prod => {
                  const isExact = manualBarcodeLookup.exact?.id === prod.id;
                  const outOfStock = prod.track_stock && prod.stock_quantity <= 0;
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      disabled={outOfStock}
                      onClick={() => {
                        const fb = handleBarcodeScan(prod.barcode?.trim() || prod.reference?.trim() || prod.id);
                        showTransientBarcodeFeedback(fb);
                        if (fb.status === 'added') {
                          setManualBarcode('');
                          barcodeInputRef.current?.focus();
                        }
                      }}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                        outOfStock
                          ? 'border-gray-200 bg-gray-100 text-gray-400 cursor-not-allowed'
                          : isExact
                          ? 'border-emerald-400 bg-emerald-50 text-emerald-900 shadow-2xs hover:bg-emerald-100'
                          : 'border-indigo-200 bg-white text-gray-800 hover:border-indigo-400 hover:bg-indigo-50/40'
                      }`}
                    >
                      {(prod.barcode || prod.reference) && (
                        <span className="rounded bg-gray-900/5 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-700">
                          {prod.barcode || prod.reference}
                        </span>
                      )}
                      <span className="font-semibold truncate max-w-[180px]">{prod.name}</span>
                      <span className="font-bold tabular-nums text-blue-600">{fmtN(getPriceForProduct(prod), currency)}</span>
                      {outOfStock ? (
                        <span className="text-[10px] font-bold uppercase text-red-500">Rupture</span>
                      ) : (
                        <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold text-white">+ Panier</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : manualBarcode.trim().length >= 2 ? (
              <p className="text-xs font-medium text-amber-700 flex items-center gap-1.5 px-1">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                <span>Aucun article actif ne correspond au code « <span className="font-mono font-bold">{manualBarcode.trim()}</span> »</span>
              </p>
            ) : null
          )}

          {/* Last scan / manual entry confirmation pill */}
          {manualBarcodeFeedback && (
            <div
              className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                manualBarcodeFeedback.status === 'added'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : manualBarcodeFeedback.status === 'out_of_stock'
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-red-200 bg-red-50 text-red-700'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {manualBarcodeFeedback.status === 'added' ? (
                  <CheckCircle className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="font-semibold truncate">{manualBarcodeFeedback.message}</span>
                <span className="font-mono text-[10px] opacity-75 shrink-0">({manualBarcodeFeedback.code})</span>
              </div>
              <button
                type="button"
                onClick={() => setManualBarcodeFeedback(null)}
                className="shrink-0 opacity-60 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Held carts banner (desktop) */}
      {heldCarts.length > 0 && (
        <div className="hidden lg:block border-b border-amber-200 bg-amber-50 px-3 py-2">
          <div className="flex items-center gap-2 mb-2">
            <Pause className="h-3.5 w-3.5 text-amber-600" />
            <span className="text-xs font-semibold text-amber-700">{heldCarts.length} panier{heldCarts.length > 1 ? 's' : ''} en attente</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {heldCarts.map(hc => (
              <div key={hc.id} className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 shadow-sm">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-gray-800 truncate max-w-[120px]">{hc.label || 'Panier'}</p>
                  {(hc.commercial || hc.customer) && (
                    <p className="text-[10px] text-gray-400 truncate max-w-[120px]">
                      {hc.commercial?.name ?? hc.customer?.name}
                    </p>
                  )}
                </div>
                <button
                  onClick={() => resumeHeldCart(hc)}
                  className="shrink-0 flex items-center gap-1 rounded-md bg-amber-500 px-2 py-1 text-[10px] font-bold text-white hover:bg-amber-400 transition"
                >
                  <Play className="h-2.5 w-2.5" />
                  Reprendre
                </button>
                <button
                  onClick={() => onDeleteHeldCart(hc.id)}
                  className="shrink-0 text-gray-300 hover:text-red-400 transition"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Family tabs */}
      {families.length > 0 && (
        <div className="flex gap-1 overflow-x-auto border-b border-gray-100 px-3 py-2 scrollbar-none">
          <button
            onClick={() => setFamilyFilter('all')}
            className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium transition ${familyFilter === 'all' ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
          >
            Tous
          </button>
          {families.map(f => (
            <button key={f.id}
              onClick={() => setFamilyFilter(familyFilter === f.id ? 'all' : f.id)}
              className="shrink-0 flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition"
              style={familyFilter === f.id
                ? { backgroundColor: f.color, color: '#fff' }
                : { backgroundColor: f.color + '1a', color: f.color }
              }
            >
              <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: familyFilter === f.id ? 'rgba(255,255,255,0.6)' : f.color }} />
              {f.name}
            </button>
          ))}
        </div>
      )}
      <div className="cart-scroll flex-1 min-h-0 overflow-y-auto p-3">
        {activeProducts.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-gray-400">
            {query ? 'Aucun article trouvé.' : 'Aucun article actif.'}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {activeProducts.map(p => {
              const inCart = cart.find(l => l.product_id === p.id);
              const lowStock = p.track_stock && p.stock_quantity <= p.stock_min;
              const outOfStock = p.track_stock && p.stock_quantity <= 0;
              return (
                <button
                  key={p.id}
                  onClick={() => { addToCart(p); }}
                  disabled={outOfStock}
                  className={`relative rounded-xl border p-3 text-left transition active:scale-95 ${
                    outOfStock ? 'border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed'
                    : inCart ? 'border-blue-500 bg-blue-50 shadow-sm' : 'border-gray-200 bg-white hover:border-blue-300 hover:bg-blue-50/40'
                  }`}
                >
                  {lowStock && !outOfStock && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-amber-400" title="Stock bas" />}
                  {outOfStock && <span className="absolute right-2 top-1 text-[9px] font-bold uppercase text-red-500">Rupture</span>}
                  {inCart && (
                    <span className="absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-[10px] font-bold text-white shadow">
                      {fmtQty(inCart.quantity)}
                    </span>
                  )}
                  {p.photo_url ? (
                    <div className="relative -mx-3 -mt-3 mb-2 h-24 overflow-hidden rounded-t-xl bg-gray-100">
                      <img src={p.photo_url} alt="" className="h-full w-full object-cover" />
                      {lowStock && !outOfStock && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-amber-400" title="Stock bas" />}
                      {outOfStock && <span className="absolute right-2 top-1 text-[9px] font-bold uppercase text-red-500 bg-white/80 px-1 rounded">Rupture</span>}
                    </div>
                  ) : (
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-gray-100 mb-1">
                      <Package className="h-5 w-5 text-gray-300" />
                    </div>
                  )}
                  {!p.photo_url && lowStock && !outOfStock && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-amber-400" title="Stock bas" />}
                  {!p.photo_url && outOfStock && <span className="absolute right-2 top-1 text-[9px] font-bold uppercase text-red-500">Rupture</span>}
                  <p className="mt-1 text-sm font-semibold leading-tight text-gray-800 line-clamp-2">{p.name}</p>
                  <p className="mt-1.5 text-sm font-bold text-blue-600 tabular-nums">{fmtN(getPriceForProduct(p), currency)}</p>
                  {(() => {
                    const visiblePrices = (p.prices ?? [])
                      .filter(pr =>
                        pr.price_type?.active !== false &&
                        isPriceTypeForLocation(pr.price_type, locationId) &&
                        (!locationId || !pr.location_id || pr.location_id === locationId)
                      )
                      .sort((a, b) => (a.price_type?.sort_order ?? 0) - (b.price_type?.sort_order ?? 0));
                    if (visiblePrices.length === 0) return null;
                    return (
                      <div className="flex gap-0.5 mt-1 flex-wrap">
                        {visiblePrices.map(pr => (
                          <span
                            key={pr.id}
                            title={`${pr.price_type?.name}: ${fmtN(pr.price, currency)}`}
                            className="h-1.5 w-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: selectedPriceType === pr.price_type_id ? pr.price_type?.color : `${pr.price_type?.color}60` }}
                          />
                        ))}
                      </div>
                    );
                  })()}
                  {p.track_stock && (
                    <p className={`text-xs mt-0.5 ${p.stock_quantity <= 0 ? 'text-red-500' : 'text-gray-400'}`}>
                      {fmtQty(p.stock_quantity)} {p.unit}
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  // ── Cart panel ────────────────────────────────────────────────
  const CartPanel = (
    <div className="flex w-full flex-1 min-h-0 lg:flex-none lg:h-full lg:w-[30rem] xl:w-[34rem] lg:shrink-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      {/* Cart header — fixed */}
      <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3 shrink-0 bg-gradient-to-r from-gray-50 to-white">
        <div className="flex items-center gap-2">
          <button onClick={() => setMobileView('products')} className="mr-1 text-gray-400 hover:text-gray-700 lg:hidden">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50">
            <ShoppingCart className="h-4 w-4 text-blue-600" />
          </div>
          <span className="text-sm font-bold text-gray-800">
            Panier
            {cartQty > 0 && (
              <span className="ml-2 rounded-full bg-blue-600 px-2 py-0.5 text-xs font-bold text-white">{cartQty}</span>
            )}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {cart.length > 0 && (
            <button
              onClick={clearCart}
              title="Vider le panier (Ctrl+E)"
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-gray-400 hover:bg-red-50 hover:text-red-500 transition"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Vider</span>
              <kbd className="hidden sm:inline rounded border border-gray-200 bg-white px-1 py-0.5 font-mono text-[10px] font-semibold text-gray-400">Ctrl+E</kbd>
            </button>
          )}
          <button
            onClick={() => setShowRecent(v => !v)}
            title="Ventes récentes et reçus à régler (F8 ou Alt+R)"
            className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition ${
              showRecent
                ? 'text-blue-600 bg-blue-50'
                : unpaidSalesCount > 0
                  ? 'text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100'
                  : 'text-gray-400 hover:bg-gray-100 hover:text-gray-600'
            }`}
          >
            <Receipt className="h-3.5 w-3.5" />
            <span>Reçus</span>
            {unpaidSalesCount > 0 && (
              <span className="rounded-full bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                {unpaidSalesCount}
              </span>
            )}
            <kbd className="hidden sm:inline rounded border border-gray-200 bg-white px-1 py-0.5 font-mono text-[10px] font-semibold text-gray-400">F8</kbd>
          </button>
        </div>
      </div>

      {showRecent ? (
        <div className="cart-scroll flex-1 overflow-y-auto min-h-0">
          <div className="px-3 py-2 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setRecentFilter('all')}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                  recentFilter === 'all' ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                Tous ({posSales.length})
              </button>
              <button
                type="button"
                onClick={() => setRecentFilter('unpaid')}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                  recentFilter === 'unpaid'
                    ? 'bg-amber-600 text-white'
                    : unpaidSalesCount > 0
                      ? 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                      : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                }`}
              >
                Non réglés ({unpaidSalesCount})
              </button>
            </div>
            <button onClick={() => setShowRecent(false)} className="text-gray-400 hover:text-gray-600">
              <X className="h-4 w-4" />
            </button>
          </div>
          {visibleRecentSales.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-gray-300">
              <Receipt className="h-8 w-8 mb-2 opacity-40" />
              <p className="text-sm">
                {recentFilter === 'unpaid' ? 'Aucun reçu en attente de règlement' : 'Aucune vente récente'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {visibleRecentSales.map(s => {
                const st = getPosSalePaymentStatus(s);
                const isUnsettled = st.remaining > 0;
                return (
                  <div
                    key={s.id}
                    className={`flex items-center justify-between px-3 py-2.5 transition ${
                      isUnsettled ? 'bg-amber-50/40 hover:bg-amber-50' : 'hover:bg-gray-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-gray-800 truncate">{s.sale_number}</span>
                        <span className="text-xs text-gray-400 shrink-0">
                          {new Date(s.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        </span>
                        {st.status === 'non_regle' ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-300">
                            Non réglé
                          </span>
                        ) : st.status === 'partiel' ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-300">
                            Partiel · reste {fmtN(st.remaining, currency)}
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                            Réglé
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-500 mt-0.5">
                        {s.customer?.name ?? 'Comptant'} — <strong className="text-gray-800">{fmtN(s.total, currency)}</strong>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 ml-2">
                      {isUnsettled && onSettleSale && (
                        <button
                          type="button"
                          onClick={() => setSettleSaleTarget(s)}
                          className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 active:scale-95 transition"
                          title={`Régler le reçu ${s.sale_number}`}
                        >
                          <Banknote className="h-3.5 w-3.5" />
                          Régler
                        </button>
                      )}
                      {isAdmin && onDeleteSale && (
                        <button
                          onClick={async () => {
                            if (!confirm(`Supprimer la vente ${s.sale_number} ? Le stock sera restitué.`)) return;
                            try {
                              setPosError(null);
                              await onDeleteSale(s.id);
                            } catch (e) {
                              setPosError(e instanceof Error ? translateError(e.message) : 'Erreur lors de la suppression');
                            }
                          }}
                          className="flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 hover:border-red-300 transition"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Supprimer
                        </button>
                      )}
                      {onReturnSaleItems && (s.items ?? []).some(i => i.product_id) && (
                        <button
                          onClick={() => setReturnSale(s)}
                          className="flex items-center gap-1 rounded-lg border border-amber-200 px-2 py-1.5 text-xs font-medium text-amber-600 hover:bg-amber-50 hover:border-amber-300 transition"
                          title="Retour en stock"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => printReceipt(s)}
                        className="flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-600 transition"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        Re-imprimer
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : cart.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center text-center p-6">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gray-50 mb-3">
            <ShoppingCart className="h-7 w-7 text-gray-300" />
          </div>
          <p className="text-sm font-medium text-gray-400">Panier vide</p>
          <p className="text-xs text-gray-300 mt-0.5">Cliquez sur un article pour l'ajouter</p>
        </div>
      ) : (
        <>
          {/* Scrollable area: items + form + summary + payment */}
          <div className="cart-scroll flex-1 overflow-y-auto min-h-0">
            {/* Mobile compact cart cards (avoids horizontal overflow on smartphones) */}
            <div className="sm:hidden divide-y divide-gray-200">
              {cart.map((line, idx) => {
                const max = stockFor(line.product_id);
                const over = max != null && line.quantity > max;
                return (
                  <div
                    key={line.key}
                    className={`px-3 py-2.5 space-y-2 ${idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/70'}`}
                  >
                    <div className="flex items-start gap-2">
                      <div className="flex-1 min-w-0">
                        <input
                          type="text"
                          value={line.description}
                          onChange={e => setDescription(line.key, e.target.value)}
                          placeholder="Nom de l'article"
                          className="w-full rounded-md border border-gray-200 bg-white px-2 py-1 text-sm font-semibold text-gray-900 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 transition"
                        />
                        {max != null && (
                          <span className={`ml-1 text-[10px] font-medium ${over ? 'text-red-500' : 'text-gray-400'}`}>
                            Stock : {fmtQty(max)}{over ? ' !' : ''}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeFromCart(line.key)}
                        className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500 transition shrink-0"
                        title="Retirer du panier"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-gray-400">P.U.</span>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={line.unit_price}
                          onChange={e => setPrice(line.key, e.target.value)}
                          className="w-20 rounded-md border border-gray-200 bg-white px-1.5 py-1 text-sm font-semibold tabular-nums text-blue-700 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 transition text-right"
                        />
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateQty(line.key, -1)}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-100 active:scale-95 transition"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={line.quantity}
                          onChange={e => setQty(line.key, e.target.value)}
                          className="w-12 rounded-md border border-gray-200 bg-white px-1 py-1 text-center text-sm font-semibold tabular-nums text-gray-900 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 transition"
                        />
                        <button
                          type="button"
                          onClick={() => updateQty(line.key, 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-100 active:scale-95 transition"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <span className="text-sm font-bold tabular-nums text-gray-900 shrink-0">
                        {fmtN(line.unit_price * line.quantity, '')}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop / tablet cart items — table */}
            <table className="hidden sm:table w-full text-sm border-collapse">
              <thead className="sticky top-0 z-10 bg-gray-200 text-[11px] font-bold uppercase tracking-wide text-gray-700">
                <tr>
                  <th className="px-3 py-2.5 text-left border-b-2 border-gray-300">Article</th>
                  <th className="px-2 py-2.5 text-right border-b-2 border-gray-300 w-24">P.U.</th>
                  <th className="px-2 py-2.5 text-center border-b-2 border-gray-300 w-28">Qté</th>
                  <th className="px-3 py-2.5 text-right border-b-2 border-gray-300 w-24">Total</th>
                  <th className="w-10 border-b-2 border-gray-300"></th>
                </tr>
              </thead>
              <tbody>
                {cart.map((line, idx) => {
                  const max = stockFor(line.product_id);
                  const over = max != null && line.quantity > max;
                  return (
                    <tr key={line.key} className={`align-middle border-b border-gray-200 ${idx % 2 === 0 ? 'bg-white' : 'bg-gray-50'} hover:bg-blue-50 transition`}>
                      <td className="px-3 py-2">
                        <input
                          type="text" value={line.description}
                          onChange={e => setDescription(line.key, e.target.value)}
                          placeholder="Nom de l'article"
                          className="w-full rounded-md border border-gray-200 bg-white px-2 py-1 text-sm font-semibold text-gray-900 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 transition"
                        />
                        {max != null && (
                          <span className={`ml-1 text-[10px] font-medium ${over ? 'text-red-500' : 'text-gray-400'}`}>
                            Stock : {fmtQty(max)}{over ? ' !' : ''}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <input
                          type="number" step="any" min="0" value={line.unit_price}
                          onChange={e => setPrice(line.key, e.target.value)}
                          className="w-20 rounded-md border border-gray-200 bg-white px-1.5 py-1 text-sm font-semibold tabular-nums text-blue-700 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 transition text-right"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex items-center justify-center gap-1">
                          <button onClick={() => updateQty(line.key, -1)} className="rounded-md border border-gray-200 bg-white p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-700 transition">
                            <Minus className="h-3 w-3" />
                          </button>
                          <input
                            type="number" min="0.01" step="0.01" value={line.quantity}
                            onChange={e => setQty(line.key, e.target.value)}
                            className="w-14 rounded-md border border-gray-200 bg-white px-1 py-1 text-center text-sm font-semibold tabular-nums text-gray-900 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 transition"
                          />
                          <button onClick={() => updateQty(line.key, 1)} className="rounded-md border border-gray-200 bg-white p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-700 transition">
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right text-sm font-bold tabular-nums text-gray-900">
                        {fmtN(line.unit_price * line.quantity, '')}
                      </td>
                      <td className="px-1 py-2 text-center">
                        <button onClick={() => removeFromCart(line.key)} className="text-gray-300 hover:text-red-400 transition">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Form + summary + payment — inside scroll */}
            <div className="border-t-2 border-gray-100 bg-gray-50/50">
            {/* Form fields */}
            <div className="px-3 pt-3 pb-2 space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 mb-0.5 uppercase tracking-wide">Remise (montant)</label>
                  <input type="number" min="0" step="any" value={discountAmt}
                    onChange={e => setDiscountAmt(e.target.value)}
                    className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 transition" />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 mb-0.5 uppercase tracking-wide">TVA %</label>
                  <input type="number" min="0" max="100" step="any" value={taxRate}
                    onChange={e => setTaxRate(e.target.value)}
                    className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 transition" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="flex items-center gap-1 text-[11px] font-bold text-gray-600 mb-0.5 uppercase tracking-wide">
                    <Users className="h-3 w-3" /> Client
                  </label>
                  <select className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-700 outline-none focus:border-blue-400 transition"
                    value={selectedCustomer} onChange={e => setSelectedCustomer(e.target.value)}>
                    <option value="">Comptant</option>
                    {customers.filter(c => !c.location_id || c.location_id === locationId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                {commerciaux.filter(c => c.active).length > 0 ? (
                  <div>
                    <label className="flex items-center gap-1 text-[11px] font-bold text-gray-600 mb-0.5 uppercase tracking-wide">
                      <UserCheck className="h-3 w-3" /> Commercial
                    </label>
                    <select className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-700 outline-none focus:border-blue-400 transition"
                      value={selectedCommercial} onChange={e => setSelectedCommercial(e.target.value)}>
                      <option value="">Aucun</option>
                      {commerciaux.filter(c => c.active).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>
                ) : posPriceTypes.length > 0 ? (
                  <div>
                    <label className="flex items-center gap-1 text-[11px] font-bold text-gray-600 mb-0.5 uppercase tracking-wide">
                      <Tag className="h-3 w-3" /> Prix
                    </label>
                    <select
                      className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-700 outline-none focus:border-blue-400 transition"
                      value={selectedPriceType}
                      onChange={e => {
                        const typeId = e.target.value;
                        setSelectedPriceType(typeId);
                        if (typeId) {
                          setCart(prev => prev.map(line => {
                            const prod = products.find(p => p.id === line.product_id);
                            if (!prod) return line;
                            const entry = (prod.prices ?? []).find(pr =>
                              pr.price_type_id === typeId &&
                              (!locationId || !pr.location_id || pr.location_id === locationId)
                            );
                            return { ...line, unit_price: entry != null ? entry.price : prod.price };
                          }));
                        } else {
                          setCart(prev => prev.map(line => {
                            const prod = products.find(p => p.id === line.product_id);
                            return prod ? { ...line, unit_price: prod.price } : line;
                          }));
                        }
                      }}
                    >
                      <option value="">Standard</option>
                      {posPriceTypes.map(pt => (
                        <option key={pt.id} value={pt.id}>{pt.name}</option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
              {commerciaux.filter(c => c.active).length > 0 && posPriceTypes.length > 0 && (
                <div>
                  <label className="flex items-center gap-1 text-[11px] font-bold text-gray-600 mb-0.5 uppercase tracking-wide">
                    <Tag className="h-3 w-3" /> Type de prix
                  </label>
                  <select
                    className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-700 outline-none focus:border-blue-400 transition"
                    value={selectedPriceType}
                    onChange={e => {
                      const typeId = e.target.value;
                      setSelectedPriceType(typeId);
                      if (typeId) {
                        setCart(prev => prev.map(line => {
                          const prod = products.find(p => p.id === line.product_id);
                          if (!prod) return line;
                          const entry = (prod.prices ?? []).find(pr =>
                            pr.price_type_id === typeId &&
                            (!locationId || !pr.location_id || pr.location_id === locationId)
                          );
                          return { ...line, unit_price: entry != null ? entry.price : prod.price };
                        }));
                      } else {
                        setCart(prev => prev.map(line => {
                          const prod = products.find(p => p.id === line.product_id);
                          return prod ? { ...line, unit_price: prod.price } : line;
                        }));
                      }
                    }}
                  >
                    <option value="">Prix standard</option>
                    {posPriceTypes.map(pt => (
                      <option key={pt.id} value={pt.id}>{pt.name}</option>
                    ))}
                  </select>
                  {selectedPriceType && (
                    <p className="mt-0.5 text-[10px] font-medium text-blue-500">
                      Tarif {posPriceTypes.find(pt => pt.id === selectedPriceType)?.name} appliqué
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Summary card */}
            <div className="mx-3 mb-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 space-y-1 shadow-sm">
              <div className="flex justify-between text-sm font-semibold text-gray-600">
                <span>Sous-total</span>
                <span className="tabular-nums">{fmtN(subtotal, currency)}</span>
              </div>
              {discAmt > 0 && (
                <div className="flex justify-between text-sm font-semibold text-red-500">
                  <span>Remise</span>
                  <span className="tabular-nums">− {fmtN(discAmt, currency)}</span>
                </div>
              )}
              {taxAmt > 0 && (
                <div className="flex justify-between text-sm font-semibold text-gray-600">
                  <span>TVA ({taxRate}%)</span>
                  <span className="tabular-nums">{fmtN(taxAmt, currency)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-gray-100 pt-1.5">
                <span className="text-base font-bold text-gray-900">TOTAL</span>
                <span className="text-base font-bold tabular-nums text-gray-900">{fmtN(total, currency)}</span>
              </div>
            </div>

            {/* Payment methods — dropdown */}
            <div className="px-3 pb-2">
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-[11px] font-bold text-gray-600 uppercase tracking-wide">Règlement</p>
                {remaining > 0 && (
                  <button
                    type="button"
                    onClick={() => { applyExactCash(); }}
                    title="Régler le reste en espèces exact (F9 ou Ctrl+D)"
                    className="flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 transition"
                  >
                    <Banknote className="h-3 w-3" />
                    <span>Espèces exact</span>
                    <kbd className="rounded border border-emerald-300/80 bg-white/80 px-1 font-mono text-[9px] font-bold text-emerald-700">F9</kbd>
                  </button>
                )}
              </div>
              <select
                value=""
                onChange={e => { if (e.target.value) addTender(e.target.value as PaymentMethod); }}
                className="w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm text-gray-700 outline-none focus:border-blue-400 transition cursor-pointer"
              >
                <option value="">+ Ajouter un mode de règlement…</option>
                {POS_METHODS.filter(m => !tenders.find(t => t.method === m.value)).map(m => (
                  <option key={m.value} value={m.value}>{m.icon} {m.label}</option>
                ))}
              </select>

              {tenders.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {tenders.map(t => {
                    const meta = ALL_PAYMENT_METHODS.find(m => m.value === t.method)!;
                    return (
                      <div key={t.method} className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 shadow-sm">
                        <span className="text-xs font-bold text-gray-800 shrink-0 w-24">{meta.icon} {meta.label}</span>
                        <input
                          type="number" step="any" min="0" placeholder="Montant" value={t.amount}
                          onChange={e => updateTender(t.method, { amount: e.target.value })}
                          className="flex-1 rounded border border-gray-200 bg-gray-50 px-2 py-1 text-sm tabular-nums text-gray-900 outline-none focus:border-blue-500 focus:bg-white transition"
                        />
                        {NEEDS_REF.has(t.method) && (
                          <input
                            type="text" placeholder="Réf." value={t.reference}
                            onChange={e => updateTender(t.method, { reference: e.target.value })}
                            className="w-16 rounded border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-500 outline-none focus:border-blue-500 focus:bg-white transition"
                          />
                        )}
                        <button onClick={() => removeTender(t.method)} className="text-gray-300 hover:text-red-400 transition shrink-0">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {tenders.length > 0 && (
                <div className="rounded-lg bg-gray-100 px-3 py-2 text-sm space-y-1">
                  <div className="flex justify-between">
                    <span className="font-semibold text-gray-600">Reçu</span>
                    <span className="tabular-nums font-semibold text-gray-900">{fmtN(totalTendered, currency)}</span>
                  </div>
                  {remaining > 0 && (
                    <div className="flex justify-between">
                      <span className="font-bold text-red-500">Reste</span>
                      <span className="tabular-nums font-bold text-red-500">{fmtN(remaining, currency)}</span>
                    </div>
                  )}
                  {change > 0 && (
                    <div className="flex justify-between">
                      <span className="font-bold text-emerald-600">Monnaie</span>
                      <span className="tabular-nums font-bold text-emerald-600">{fmtN(change, currency)}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
            </div>
          </div>

          {/* Validate + Hold — pinned at bottom */}
          <div className="shrink-0 border-t border-gray-200 p-3 pb-safe space-y-2 bg-white">
            {posError && (
              <div className="flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                <span>{posError}</span>
                <button type="button" onClick={() => setPosError(null)} className="shrink-0 text-red-400 hover:text-red-600">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <button
              onClick={handleValidate}
              disabled={saving || cart.length === 0 || remaining > 0 || stockErrors.length > 0 || !locationId || !activeCaisseId}
              title="Valider la vente (Ctrl+S) • Encaissement espèces direct (Ctrl+Maj+S)"
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 px-4 text-sm font-bold text-white shadow shadow-emerald-200 transition hover:bg-emerald-500 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span>
                {saving ? 'Enregistrement…' : !locationId ? 'Sélectionnez une boutique' : !activeCaisseId ? 'Ouvrez une caisse' : stockErrors.length > 0 ? 'Stock insuffisant' : `✓  Valider — ${fmtN(total, currency)}`}
              </span>
              {!saving && locationId && activeCaisseId && stockErrors.length === 0 && (
                <kbd className="hidden sm:inline-block rounded bg-emerald-700/60 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-50">
                  Ctrl+S
                </kbd>
              )}
            </button>
            <button
              onClick={() => { setHoldLabel(''); setShowHold(true); }}
              title="Mettre le panier en attente (Ctrl+H ou F4)"
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-gray-200 py-2 text-sm font-medium text-gray-500 hover:bg-amber-50 hover:border-amber-300 hover:text-amber-700 transition"
            >
              <Pause className="h-4 w-4" />
              <span>Mettre en attente</span>
              <kbd className="hidden sm:inline-block rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-gray-400">
                Ctrl+H
              </kbd>
            </button>
          </div>
        </>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop layout */}
      <div className="hidden lg:flex flex-1 h-full min-h-0 flex-col gap-3 overflow-hidden p-4">
        <div className="shrink-0">{CaisseBar}</div>
        <div className="flex flex-1 min-h-0 gap-4 overflow-hidden">
          {ProductPanel}
          {CartPanel}
        </div>
      </div>

      {/* Mobile layout */}
      <div className="flex lg:hidden flex-1 h-full min-h-0 flex-col overflow-hidden">
        <div className="shrink-0 px-2.5 pt-2.5">{CaisseBar}</div>
        {mobileView === 'products' ? (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="flex flex-col flex-1 min-h-0 overflow-hidden p-2.5 pb-0">
              {ProductPanel}
            </div>
            {cart.length > 0 && (
              <div className="shrink-0 p-2.5 pt-2 pb-safe">
                <button
                  onClick={() => setMobileView('cart')}
                  className="w-full flex items-center justify-between rounded-xl bg-blue-600 px-4 py-3.5 text-sm font-bold text-white shadow-lg shadow-blue-200 active:scale-[0.98] transition"
                >
                  <div className="flex items-center gap-2">
                    <ShoppingCart className="h-4 w-4" />
                    <span>{cartQty} article{cartQty > 1 ? 's' : ''}</span>
                  </div>
                  <span className="tabular-nums">{fmtN(total, currency)}</span>
                </button>
              </div>
            )}
          </div>
        ) : mobileView === 'held' ? (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden p-2.5">
            <div className="flex shrink-0 items-center gap-3 mb-4">
              <button onClick={() => setMobileView('products')} className="text-gray-400 hover:text-gray-700">
                <ArrowLeft className="h-5 w-5" />
              </button>
              <h2 className="text-sm font-semibold text-gray-800">Paniers en attente</h2>
            </div>
            <div className="cart-scroll flex-1 min-h-0 overflow-y-auto space-y-3">
              {heldCarts.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-gray-300">
                  <Pause className="h-10 w-10 mb-2 opacity-40" />
                  <p className="text-sm">Aucun panier en attente</p>
                </div>
              ) : heldCarts.map(hc => (
                <div key={hc.id} className="rounded-xl border border-gray-200 bg-white p-4 space-y-2">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-sm font-semibold text-gray-900">{hc.label || 'Panier'}</p>
                      {hc.commercial && <p className="text-xs text-gray-400">{hc.commercial.name}</p>}
                      {hc.customer && <p className="text-xs text-gray-400">{hc.customer.name}</p>}
                    </div>
                    <button onClick={() => onDeleteHeldCart(hc.id)} className="text-gray-300 hover:text-red-400 transition">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <p className="text-xs text-gray-500">{hc.items.length} article{hc.items.length > 1 ? 's' : ''}</p>
                  <button
                    onClick={() => resumeHeldCart(hc)}
                    className="w-full flex items-center justify-center gap-2 rounded-lg bg-amber-500 py-2.5 text-sm font-semibold text-white hover:bg-amber-400 transition"
                  >
                    <Play className="h-4 w-4" />
                    Reprendre
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden p-2.5">
            {CartPanel}
          </div>
        )}
      </div>

      {/* Caisse open modal */}
      {showCaisse && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl overflow-hidden">
            <div className="border-b border-gray-100 px-5 py-4">
              <div className="flex items-center gap-2">
                <Unlock className="h-4 w-4 text-emerald-500" />
                <h2 className="text-base font-semibold text-gray-900">Ouvrir la caisse</h2>
              </div>
              <p className="text-xs text-gray-400 mt-0.5">Déclarez le fond de caisse initial pour démarrer les ventes.</p>
            </div>
            <div className="px-5 py-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Fond de caisse initial</label>
                <input
                  autoFocus
                  inputMode="decimal"
                  value={openingAmount}
                  onChange={e => setOpeningAmount(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleCaisseSubmit(); }}
                  className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-800 outline-none focus:border-blue-500 focus:bg-white transition"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Notes (optionnel)</label>
                <textarea
                  value={caisseNotes}
                  onChange={e => setCaisseNotes(e.target.value)}
                  rows={2}
                  className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-800 outline-none focus:border-blue-500 focus:bg-white transition resize-none"
                />
              </div>
              {caisseError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {caisseError}
                </div>
              )}
              <div className="flex gap-3">
                <button onClick={() => setShowCaisse(false)} className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-50 transition">
                  Annuler
                </button>
                <button
                  onClick={handleCaisseSubmit}
                  disabled={caisseSaving}
                  className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white transition disabled:opacity-50 hover:bg-emerald-500"
                >
                  {caisseSaving ? 'Enregistrement…' : 'Ouvrir'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hold cart modal */}
      {showHold && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl overflow-hidden">
            <div className="border-b border-gray-100 px-5 py-4">
              <div className="flex items-center gap-2">
                <Pause className="h-4 w-4 text-amber-500" />
                <h2 className="text-base font-semibold text-gray-900">Mettre en attente</h2>
              </div>
              <p className="text-xs text-gray-400 mt-0.5">Le panier sera sauvegardé et récupérable à tout moment.</p>
            </div>
            <div className="px-5 py-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Étiquette (optionnel)</label>
                <input
                  autoFocus
                  value={holdLabel}
                  onChange={e => setHoldLabel(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleHoldCart(); }}
                  placeholder="Ex : Table 3, Client VIP…"
                  className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-800 outline-none focus:border-blue-500 focus:bg-white transition"
                />
              </div>
              <div className="flex gap-3">
                <button onClick={() => setShowHold(false)} className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-50 transition">
                  Annuler
                </button>
                <button
                  onClick={handleHoldCart}
                  disabled={holdSaving}
                  className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-amber-500 py-2.5 text-sm font-semibold text-white hover:bg-amber-400 transition disabled:opacity-50"
                >
                  <Pause className="h-4 w-4" />
                  {holdSaving ? 'Sauvegarde…' : 'Mettre en attente'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Keyboard shortcuts modal */}
      {showShortcuts && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <Keyboard className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-gray-900">Raccourcis clavier Caisse</h2>
                  <p className="text-xs text-gray-400">Accélérez la saisie et l'encaissement au comptoir</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowShortcuts(false)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[70vh] overflow-y-auto px-5 py-4 space-y-4 text-xs">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2">Encaissement & Panier</p>
                <div className="space-y-2">
                  {[
                    { keys: ['Ctrl', 'S'], desc: 'Valider et enregistrer la vente' },
                    { keys: ['Ctrl', 'Maj', 'S'], desc: 'Espèces exact + valider immédiatement' },
                    { keys: ['F9'], alt: 'Ctrl+D', desc: 'Régler le solde en Espèces exact' },
                    { keys: ['Ctrl', 'E'], desc: 'Effacer / vider le panier' },
                    { keys: ['Ctrl', 'H'], alt: 'F4', desc: 'Mettre le panier en attente' },
                    { keys: ['+'], alt: '-', desc: 'Ajuster la quantité du dernier article (hors saisie)' },
                    { keys: ['Suppr'], desc: 'Retirer le dernier article du panier (hors saisie)' },
                  ].map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2">
                      <span className="font-medium text-gray-700">{item.desc}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.keys.map((k, ki) => (
                          <kbd key={ki} className="rounded border border-gray-200 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-gray-700 shadow-2xs">
                            {k}
                          </kbd>
                        ))}
                        {item.alt && (
                          <span className="ml-1 text-[10px] font-medium text-gray-400">ou {item.alt}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2">Recherche & Navigation</p>
                <div className="space-y-2">
                  {[
                    { keys: ['F3'], alt: 'Alt+B', desc: 'Scanner un code-barres via la caméra' },
                    { keys: ['F6'], alt: 'Alt+M', desc: 'Saisie manuelle dédiée de code-barres' },
                    { keys: ['F2'], alt: 'Ctrl+F', desc: 'Aller à la recherche d’article' },
                    { keys: ['Entrée'], desc: 'Ajouter l’article trouvé / scanné au panier' },
                    { keys: ['F8'], alt: 'Alt+R', desc: 'Afficher / masquer les reçus récents' },
                    { keys: ['F1'], alt: '?', desc: 'Afficher cette aide des raccourcis' },
                    { keys: ['Échap'], desc: 'Fermer une fenêtre ou vider la recherche' },
                  ].map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2">
                      <span className="font-medium text-gray-700">{item.desc}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.keys.map((k, ki) => (
                          <kbd key={ki} className="rounded border border-gray-200 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-gray-700 shadow-2xs">
                            {k}
                          </kbd>
                        ))}
                        {item.alt && (
                          <span className="ml-1 text-[10px] font-medium text-gray-400">ou {item.alt}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-2">Après validation de la vente</p>
                <div className="space-y-2">
                  {[
                    { keys: ['Ctrl', 'P'], desc: 'Imprimer le ticket de caisse' },
                    { keys: ['Entrée'], alt: 'Ctrl+E', desc: 'Démarrer une nouvelle vente' },
                  ].map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-3 rounded-lg bg-gray-50 px-3 py-2">
                      <span className="font-medium text-gray-700">{item.desc}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.keys.map((k, ki) => (
                          <kbd key={ki} className="rounded border border-gray-200 bg-white px-1.5 py-0.5 font-mono text-[11px] font-semibold text-gray-700 shadow-2xs">
                            {k}
                          </kbd>
                        ))}
                        {item.alt && (
                          <span className="ml-1 text-[10px] font-medium text-gray-400">ou {item.alt}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="border-t border-gray-100 bg-gray-50/70 px-5 py-3 flex justify-end">
              <button
                type="button"
                onClick={() => setShowShortcuts(false)}
                className="rounded-xl bg-gray-900 px-4 py-2 text-xs font-semibold text-white hover:bg-gray-800 transition"
              >
                Fermer (Échap)
              </button>
            </div>
          </div>
        </div>
      )}

      {showScanner && (
        <BarcodeScannerModal
          onScanCode={handleBarcodeScan}
          onClose={() => setShowScanner(false)}
          onSwitchToManual={() => {
            setShowScanner(false);
            setShowManualBarcode(true);
            setTimeout(() => barcodeInputRef.current?.focus(), 40);
          }}
          cartCount={cartQty}
        />
      )}

      {settleSaleTarget && onSettleSale && (
        <SettleCashReceiptModal
          sale={settleSaleTarget}
          settings={settings}
          products={products}
          onSettleSale={onSettleSale}
          onClose={() => setSettleSaleTarget(null)}
        />
      )}

      {returnSale && onReturnSaleItems && (
        <ReturnItemsModal
          title={`Retour en stock — ${returnSale.sale_number}`}
          items={(returnSale.items ?? []).map(i => ({ id: i.id, product_id: i.product_id, description: i.description, quantity: i.quantity, unit_price: i.unit_price }))}
          onSubmit={async (returns, reason) => {
            setReturnSaving(true);
            try {
              await onReturnSaleItems(returnSale.id, returns, reason);
            } catch (e) {
              throw e;
            } finally {
              setReturnSaving(false);
            }
          }}
          onClose={() => setReturnSale(null)}
        />
      )}
    </>
  );
}
