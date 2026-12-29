import { useState, useRef, useEffect, useMemo } from 'react';
import { ArrowRightLeft, Plus, MapPin, FileText, AlertTriangle, Search, Check, X, CheckCircle, Ban, Clock, Trash2, Printer, Download, Loader2 } from 'lucide-react';
import type { Product, PriceType, SalesLocation, StockTransfer, StockTransferItem } from '../types';
import type { CreateTransferInput, TransferItemInput } from '../hooks/useStockTransfers';
import { fmtQty } from '../lib/format';
import { translateError } from '../lib/translateError';
import { wrapDocument, printInIframe } from '../lib/printEngine';
import { exportHtmlToPdf } from '../lib/pdf';
import { supabase } from '../lib/supabase';

interface Props {
  products: Product[];
  locations: SalesLocation[];
  transfers: StockTransfer[];
  priceTypes?: PriceType[];
  currency?: string;
  companyName?: string;
  loading: boolean;
  onCreate: (input: CreateTransferInput) => Promise<void>;
  onValidate: (transferId: string) => Promise<void>;
  onCancel: (transferId: string) => Promise<void>;
}

function esc(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDate(d: string) {
  return new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
}

function SearchableProductSelect({
  products,
  value,
  onChange,
  stockMap,
  stockLoading,
  hasSourceLocation,
}: {
  products: Product[];
  value: string;
  onChange: (id: string) => void;
  stockMap?: Map<string, number>;
  stockLoading?: boolean;
  hasSourceLocation?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = products.find(p => p.id === value);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products;
    return products.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.reference ?? '').toLowerCase().includes(q)
    );
  }, [products, query]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  useEffect(() => {
    if (open) { setQuery(''); setTimeout(() => inputRef.current?.focus(), 50); }
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-700 outline-none focus:border-blue-500 focus:bg-white transition"
      >
        <span className={selected ? 'text-gray-800 truncate' : 'text-gray-400'}>
          {selected
            ? `${selected.name} (${selected.unit})${
                hasSourceLocation
                  ? stockLoading
                    ? ' — Stock…'
                    : ` — Stock : ${fmtQty(stockMap?.get(selected.id) ?? 0)}`
                  : ''
              }`
            : 'Rechercher un article…'}
        </span>
        {selected ? (
          <span className="flex items-center gap-1 shrink-0">
            <Check className="h-3.5 w-3.5 text-blue-500" />
            <X
              className="h-3.5 w-3.5 text-gray-400 hover:text-red-500"
              onClick={(e) => { e.stopPropagation(); onChange(''); }}
            />
          </span>
        ) : (
          <Search className="h-3.5 w-3.5 text-gray-400 shrink-0" />
        )}
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl">
          <div className="flex items-center gap-2 border-b border-gray-100 px-3 py-2">
            <Search className="h-3.5 w-3.5 text-gray-400 shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Tapez le nom de l'article…"
              className="flex-1 text-sm text-gray-800 outline-none placeholder:text-gray-400"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} className="text-gray-400 hover:text-gray-600">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="max-h-56 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs text-gray-400">Aucun article trouvé</p>
            ) : (
              filtered.map(p => {
                const avail = hasSourceLocation ? (stockMap?.get(p.id) ?? 0) : null;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => { onChange(p.id); setOpen(false); }}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-sm transition hover:bg-blue-50 ${
                      p.id === value ? 'bg-blue-50 text-blue-700' : 'text-gray-700'
                    }`}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="flex items-center gap-2 shrink-0">
                      {hasSourceLocation && (
                        stockLoading ? (
                          <span className="text-[11px] text-gray-400">Stock…</span>
                        ) : (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                              (avail ?? 0) > 0
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-red-50 text-red-600'
                            }`}
                          >
                            {fmtQty(avail ?? 0)} {p.unit}
                          </span>
                        )
                      )}
                      {!hasSourceLocation && <span className="text-[11px] text-gray-400">{p.unit}</span>}
                      {p.id === value && <Check className="h-3.5 w-3.5 text-blue-500" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const STATUS_CONFIG: Record<string, { label: string; icon: typeof Clock; color: string }> = {
  en_attente: { label: 'En attente', icon: Clock, color: 'bg-amber-50 text-amber-700 border-amber-200' },
  valide: { label: 'Validé', icon: CheckCircle, color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  annule: { label: 'Annulé', icon: Ban, color: 'bg-red-50 text-red-700 border-red-200' },
};

export default function StockTransferPage({
  products,
  locations,
  transfers,
  companyName,
  loading,
  onCreate,
  onValidate,
  onCancel,
}: Props) {
  const [showForm, setShowForm] = useState(false);
  const [fromLocation, setFromLocation] = useState('');
  const [toLocation, setToLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [lineItems, setLineItems] = useState<TransferItemInput[]>([{ product_id: '', quantity: '' as unknown as number }]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validatingId, setValidatingId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [sourceStockMap, setSourceStockMap] = useState<Map<string, number>>(new Map());
  const [sourceStockLoading, setSourceStockLoading] = useState(false);
  const [stockRefreshNonce, setStockRefreshNonce] = useState(0);

  const activeLocations = locations.filter(l => l.active);
  const trackedProducts = products.filter(p => p.active);

  useEffect(() => {
    if (!showForm || !fromLocation) {
      setSourceStockMap(new Map());
      setSourceStockLoading(false);
      return;
    }
    let cancelled = false;
    setSourceStockLoading(true);
    (async () => {
      try {
        const PAGE = 1000;
        const map = new Map<string, number>();
        let from = 0;
        while (true) {
          const { data, error: stockErr } = await supabase
            .from('location_stock')
            .select('product_id, stock_quantity')
            .eq('location_id', fromLocation)
            .range(from, from + PAGE - 1);
          if (cancelled) return;
          if (stockErr || !data) break;
          for (const row of data as { product_id: string; stock_quantity: number }[]) {
            map.set(row.product_id, Number(row.stock_quantity) || 0);
          }
          if (data.length < PAGE) break;
          from += PAGE;
        }
        if (!cancelled) setSourceStockMap(map);
      } finally {
        if (!cancelled) setSourceStockLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [showForm, fromLocation, stockRefreshNonce]);

  const requestedByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of lineItems) {
      if (!item.product_id) continue;
      map.set(item.product_id, (map.get(item.product_id) ?? 0) + (Number(item.quantity) || 0));
    }
    return map;
  }, [lineItems]);

  function addLine() {
    setLineItems(prev => [...prev, { product_id: '', quantity: '' as unknown as number }]);
  }

  function removeLine(index: number) {
    setLineItems(prev => prev.length > 1 ? prev.filter((_, i) => i !== index) : prev);
  }

  function updateLine(index: number, field: 'product_id' | 'quantity', value: string) {
    setLineItems(prev => prev.map((item, i) => {
      if (i !== index) return item;
      if (field === 'quantity') return { ...item, quantity: parseFloat(value) || 0 };
      return { ...item, product_id: value };
    }));
  }

  function resetForm() {
    setFromLocation('');
    setToLocation('');
    setNotes('');
    setLineItems([{ product_id: '', quantity: '' as unknown as number }]);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!fromLocation || !toLocation) {
      setError('Veuillez sélectionner les boutiques source et destination.');
      return;
    }
    if (fromLocation === toLocation) {
      setError('Les boutiques source et destination doivent être différentes.');
      return;
    }

    const validItems = lineItems.filter(item => item.product_id && Number(item.quantity) > 0);
    if (validItems.length === 0) {
      setError('Ajoutez au moins un article avec une quantité supérieure à 0.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreate({
        items: validItems.map(it => ({ product_id: it.product_id, quantity: Number(it.quantity) })),
        from_location_id: fromLocation,
        to_location_id: toLocation,
        notes,
      });
      setStockRefreshNonce(n => n + 1);
      setShowForm(false);
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? translateError(err.message) : 'Erreur lors du transfert');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleValidate(transferId: string) {
    setValidatingId(transferId);
    try {
      await onValidate(transferId);
      setStockRefreshNonce(n => n + 1);
    } catch (err) {
      setError(err instanceof Error ? translateError(err.message) : 'Erreur lors de la validation');
    } finally {
      setValidatingId(null);
    }
  }

  async function handleCancel(transferId: string) {
    setCancellingId(transferId);
    try {
      await onCancel(transferId);
      setStockRefreshNonce(n => n + 1);
    } catch (err) {
      setError(err instanceof Error ? translateError(err.message) : 'Erreur lors de l\'annulation');
    } finally {
      setCancellingId(null);
    }
  }

  const locName = (id: string) => locations.find(l => l.id === id)?.name ?? id;
  const [exportingPdfId, setExportingPdfId] = useState<string | null>(null);

  const statusLabel = (s: string) => STATUS_CONFIG[s]?.label ?? s;

  function getTransferItems(t: StockTransfer): StockTransferItem[] {
    if (t.items && t.items.length > 0) return t.items;
    if (t.product_id && t.quantity != null) {
      return [{
        id: 'legacy',
        transfer_id: t.id,
        product_id: t.product_id,
        product: t.product ?? undefined,
        quantity: t.quantity,
        created_at: t.created_at,
      }];
    }
    return [];
  }

  function resolveTransferItem(it: StockTransferItem) {
    const fallbackProd = products.find(p => p.id === it.product_id);
    const name = it.product?.name ?? fallbackProd?.name ?? '—';
    const reference = it.product?.reference ?? fallbackProd?.reference ?? null;
    const unit = it.product?.unit ?? fallbackProd?.unit ?? '';
    const qty = Number(it.quantity) || 0;
    return { name, reference, unit, qty };
  }

  const SHARED_PDF_CSS = `
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{background:#ffffff !important;color:#0f172a;font-family:'Segoe UI',-apple-system,Arial,sans-serif;font-size:11px;line-height:1.4}
    body{padding:16px 18px}
    .num{font-variant-numeric:tabular-nums}
    .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10px}
    .center{text-align:center}
    .right{text-align:right}
    .bold{font-weight:700}
    .semibold{font-weight:600}
    .muted{color:#475569}

    .doc-top{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:14px;padding-bottom:12px;border-bottom:2px solid #0f172a;background:#ffffff}
    .company{font-size:11px;font-weight:700;color:#0f172a;text-transform:uppercase;letter-spacing:.8px;margin-bottom:3px}
    h1{font-size:20px;font-weight:800;letter-spacing:-.3px;color:#0f172a;text-transform:uppercase;margin-bottom:3px}
    .meta{color:#334155;font-size:10.5px}
    .doc-top-right{text-align:right}
    .doc-num{font-size:12px;font-weight:700;color:#0f172a;margin-bottom:4px;font-variant-numeric:tabular-nums}

    .badge{display:inline-block;padding:2px 8px;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;background:#ffffff;border:1.5px solid #0f172a;color:#0f172a}
    .badge.en_attente{border-color:#92400e;color:#92400e}
    .badge.valide{border-color:#0f172a;color:#0f172a}
    .badge.annule{border-color:#b91c1c;color:#b91c1c}

    .route-grid{display:grid;grid-template-columns:1fr 34px 1fr 1.1fr;align-items:stretch;border:1px solid #94a3b8;margin-bottom:16px;background:#ffffff}
    .route-cell{padding:9px 12px;background:#ffffff}
    .route-cell+.route-cell{border-left:1px solid #cbd5e1}
    .route-arrow{display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:700;color:#0f172a;background:#ffffff;border-left:1px solid #cbd5e1}
    .route-label{display:block;font-size:8.5px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:#475569;margin-bottom:2px}
    .route-val{display:block;font-size:13px;font-weight:700;color:#0f172a}
    .route-sub{display:block;font-size:10px;color:#475569;margin-top:1px}

    .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:16px;background:#ffffff}
    .stat{background:#ffffff;border:1px solid #cbd5e1;padding:8px 10px}
    .stat span{display:block;font-size:8.5px;color:#475569;text-transform:uppercase;font-weight:700;letter-spacing:.45px}
    .stat b{display:block;font-size:13.5px;color:#0f172a;margin-top:2px;font-variant-numeric:tabular-nums}

    .transfer-block{margin-bottom:16px;border:1px solid #94a3b8;background:#ffffff;page-break-inside:avoid}
    .transfer-head{display:flex;align-items:center;justify-content:space-between;gap:8px;background:#ffffff;padding:8px 10px;border-bottom:1.5px solid #0f172a;font-size:11px}

    table{width:100%;border-collapse:collapse;background:#ffffff}
    thead th{background:#ffffff;color:#0f172a;padding:7px 6px;font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.45px;border-top:1.5px solid #0f172a;border-bottom:1.5px solid #0f172a;text-align:left;white-space:nowrap}
    .transfer-block thead th{border-top:none}
    tbody tr{background:#ffffff}
    tbody td{background:#ffffff;padding:6px;border-bottom:1px solid #cbd5e1;vertical-align:middle;color:#0f172a}
    tfoot td{background:#ffffff;font-weight:700;color:#0f172a;border-top:1.5px solid #0f172a;border-bottom:1.5px solid #0f172a;padding:7px 6px;white-space:nowrap}
    .transfer-block tfoot td{border-bottom:none}

    .ref{display:block;font-size:9.5px;color:#475569;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;margin-top:1px}
    .price-tag{display:inline-block;margin:1px 4px 1px 0;padding:1px 5px;border:1px solid #cbd5e1;background:#ffffff;color:#0f172a;font-size:9.5px;white-space:nowrap}
    .notes{margin-top:12px;font-size:10.5px;color:#0f172a;background:#ffffff;border:1px solid #cbd5e1;padding:8px 10px}
    .notes-label{font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:#475569;margin-right:6px}

    .signatures{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:22px;background:#ffffff}
    .signatures-2{display:grid;grid-template-columns:repeat(2,1fr);gap:20px;margin-top:22px;background:#ffffff}
    .sig-box{border:1px solid #cbd5e1;background:#ffffff;padding:8px 10px;height:72px;display:flex;flex-direction:column;justify-content:space-between}
    .sig-title{font-size:8.5px;font-weight:700;text-transform:uppercase;letter-spacing:.45px;color:#334155}
    .sig-line{font-size:9px;color:#64748b}

    .grand-total-bar{display:flex;justify-content:space-between;align-items:center;border-top:2px solid #0f172a;border-bottom:2px solid #0f172a;padding:8px 4px;margin-top:6px;background:#ffffff;font-size:12px;font-weight:700;color:#0f172a}
    .footer{margin-top:14px;padding-top:8px;border-top:1px solid #cbd5e1;font-size:9.5px;color:#475569;display:flex;justify-content:space-between;background:#ffffff}
    @media print{body{padding:0}}
  `;

  function buildTransferHtml(t: StockTransfer): string {
    const allItems = getTransferItems(t);
    const fromName = t.from_location?.name ?? locName(t.from_location_id);
    const toName = t.to_location?.name ?? locName(t.to_location_id);
    const now = new Date().toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
    const refDoc = `BT-${new Date(t.created_at).getFullYear()}-${t.id.slice(0, 6).toUpperCase()}`;

    let totalQty = 0;

    const itemRows = allItems.map((it, i) => {
      const r = resolveTransferItem(it);
      totalQty += r.qty;
      return `<tr class="doc-row">
        <td class="num center muted">${i + 1}</td>
        <td class="mono muted">${esc(r.reference || '—')}</td>
        <td><span class="semibold">${esc(r.name)}</span></td>
        <td class="center muted">${esc(r.unit || '—')}</td>
        <td class="num right bold">${esc(fmtQty(r.qty))}</td>
      </tr>`;
    }).join('');

    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><style>${SHARED_PDF_CSS}</style></head><body>
      <div class="doc-top">
        <div>
          ${companyName ? `<div class="company">${esc(companyName)}</div>` : ''}
          <h1>Bon de transfert de stock</h1>
          <div class="meta">Créé le <b>${esc(fmtDate(t.created_at))}</b> · Édité le ${esc(now)}</div>
        </div>
        <div class="doc-top-right">
          <div class="doc-num">N° ${esc(refDoc)}</div>
          <span class="badge ${esc(t.status)}">${esc(statusLabel(t.status))}</span>
        </div>
      </div>

      <div class="route-grid">
        <div class="route-cell">
          <span class="route-label">Boutique source (Expédition)</span>
          <span class="route-val">${esc(fromName)}</span>
        </div>
        <div class="route-arrow">→</div>
        <div class="route-cell">
          <span class="route-label">Boutique destination (Réception)</span>
          <span class="route-val">${esc(toName)}</span>
        </div>
        <div class="route-cell right">
          <span class="route-label">Quantité totale transférée</span>
          <span class="route-val num">${esc(fmtQty(totalQty))}</span>
          <span class="route-sub num">${allItems.length} référence${allItems.length > 1 ? 's' : ''}</span>
        </div>
      </div>

      <table>
        <thead><tr>
          <th class="center" style="width:36px">#</th>
          <th style="width:130px">Référence</th>
          <th>Désignation</th>
          <th class="center" style="width:72px">Unité</th>
          <th class="right" style="width:96px">Quantité</th>
        </tr></thead>
        <tbody>
          ${itemRows || '<tr><td colspan="5" class="center muted" style="padding:16px">Aucun article</td></tr>'}
        </tbody>
        ${allItems.length > 0 ? `<tfoot>
          <tr>
            <td colspan="4" class="right">TOTAL (${allItems.length} article${allItems.length > 1 ? 's' : ''})</td>
            <td class="num right">${esc(fmtQty(totalQty))}</td>
          </tr>
        </tfoot>` : ''}
      </table>

      ${t.notes ? `<div class="notes"><span class="notes-label">Observations :</span>${esc(t.notes)}</div>` : ''}

      <div class="signatures doc-section">
        <div class="sig-box">
          <span class="sig-title">Boutique source (${esc(fromName)})</span>
          <span class="sig-line">Date, nom et signature :</span>
        </div>
        <div class="sig-box">
          <span class="sig-title">Transporteur / Livreur</span>
          <span class="sig-line">Date, nom et signature :</span>
        </div>
        <div class="sig-box">
          <span class="sig-title">Boutique destination (${esc(toName)})</span>
          <span class="sig-line">Date, contrôle et réception :</span>
        </div>
      </div>

      <div class="footer">
        <span>${companyName ? `${esc(companyName)} — ` : ''}Bon ${esc(refDoc)} (${esc(fromName)} → ${esc(toName)})</span>
        <span>Statut : ${esc(statusLabel(t.status))}</span>
      </div>
    </body></html>`;
  }

  function buildSyntheseHtml(): string {
    const now = new Date().toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
    const enAttente = transfers.filter(t => t.status === 'en_attente').length;
    const valide = transfers.filter(t => t.status === 'valide').length;
    const annule = transfers.filter(t => t.status === 'annule').length;

    let grandTotalQty = 0;

    const blocks = transfers.map((t, idx) => {
      const allItems = getTransferItems(t);
      const fromName = t.from_location?.name ?? locName(t.from_location_id);
      const toName = t.to_location?.name ?? locName(t.to_location_id);
      const refDoc = `BT-${new Date(t.created_at).getFullYear()}-${t.id.slice(0, 6).toUpperCase()}`;
      let subQty = 0;

      const rowsHtml = allItems.map((it, j) => {
        const r = resolveTransferItem(it);
        subQty += r.qty;
        return `<tr class="doc-row">
          <td class="num center muted">${j + 1}</td>
          <td class="mono muted">${esc(r.reference || '—')}</td>
          <td><span class="semibold">${esc(r.name)}</span></td>
          <td class="center muted">${esc(r.unit || '—')}</td>
          <td class="num right bold">${esc(fmtQty(r.qty))}</td>
        </tr>`;
      }).join('');

      if (t.status !== 'annule') {
        grandTotalQty += subQty;
      }

      return `<div class="transfer-block doc-section">
        <div class="transfer-head">
          <div>
            <b class="num">#${idx + 1} · ${esc(refDoc)}</b>
            <span style="margin-left:8px;font-weight:700">${esc(fromName)} → ${esc(toName)}</span>
            <span style="margin-left:8px" class="muted">${esc(fmtDate(t.created_at))}</span>
            ${t.notes ? `<span style="margin-left:8px" class="muted">· ${esc(t.notes)}</span>` : ''}
          </div>
          <span class="badge ${esc(t.status)}">${esc(statusLabel(t.status))}</span>
        </div>
        <table>
          <thead><tr>
            <th class="center" style="width:36px">#</th>
            <th style="width:130px">Référence</th>
            <th>Désignation</th>
            <th class="center" style="width:72px">Unité</th>
            <th class="right" style="width:96px">Quantité</th>
          </tr></thead>
          <tbody>
            ${rowsHtml || '<tr><td colspan="5" class="center muted" style="padding:12px">Aucun article</td></tr>'}
          </tbody>
          ${allItems.length > 0 ? `<tfoot>
            <tr>
              <td colspan="4" class="right">Sous-total transfert (${allItems.length} réf.)</td>
              <td class="num right">${esc(fmtQty(subQty))}</td>
            </tr>
          </tfoot>` : ''}
        </table>
      </div>`;
    }).join('');

    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><style>${SHARED_PDF_CSS}</style></head><body>
      <div class="doc-top">
        <div>
          ${companyName ? `<div class="company">${esc(companyName)}</div>` : ''}
          <h1>État des transferts de stock</h1>
          <div class="meta">Édité le <b>${esc(now)}</b></div>
        </div>
        <div class="doc-top-right meta">
          <div class="doc-num">${transfers.length} transfert${transfers.length > 1 ? 's' : ''}</div>
          <div>${annule} annulé${annule > 1 ? 's' : ''}</div>
        </div>
      </div>

      <div class="stats">
        <div class="stat"><span>Total transferts</span><b>${transfers.length}</b></div>
        <div class="stat"><span>En attente</span><b>${enAttente}</b></div>
        <div class="stat"><span>Validés</span><b>${valide}</b></div>
        <div class="stat"><span>Quantité totale (hors annulés)</span><b>${esc(fmtQty(grandTotalQty))}</b></div>
      </div>

      ${blocks || '<p class="center muted" style="padding:24px;border:1px solid #cbd5e1">Aucun transfert enregistré.</p>'}

      ${transfers.length > 0 ? `<div class="grand-total-bar doc-section">
        <span>TOTAL QUANTITÉS TRANSFÉRÉES (HORS ANNULÉS)</span>
        <span class="num">${esc(fmtQty(grandTotalQty))}</span>
      </div>` : ''}

      <div class="signatures-2 doc-section">
        <div class="sig-box">
          <span class="sig-title">Établi par (Gestionnaire de stock)</span>
          <span class="sig-line">Date, nom et signature :</span>
        </div>
        <div class="sig-box">
          <span class="sig-title">Vérifié et approuvé par (Direction)</span>
          <span class="sig-line">Date, nom et cachet :</span>
        </div>
      </div>

      <div class="footer">
        <span>${companyName ? `${esc(companyName)} — ` : ''}État récapitulatif des transferts de stock</span>
        <span>Édité le ${esc(now)}</span>
      </div>
    </body></html>`;
  }

  function printTransfer(t: StockTransfer) {
    const html = buildTransferHtml(t);
    printInIframe(wrapDocument(html, { format: 'a4', title: 'Bon de transfert de stock', printOnly: true }));
  }

  async function downloadTransferPdf(t: StockTransfer) {
    setExportingPdfId(t.id);
    try {
      const html = buildTransferHtml(t);
      const datePart = new Date(t.created_at).toISOString().slice(0, 10);
      await exportHtmlToPdf(html, `bon_transfert_${datePart}_${t.id.slice(0, 6)}.pdf`, 'a4');
    } finally {
      setExportingPdfId(null);
    }
  }

  function printSynthese() {
    const html = buildSyntheseHtml();
    printInIframe(wrapDocument(html, { format: 'a4', title: 'État des transferts de stock', printOnly: true }));
  }

  async function downloadSynthesePdf() {
    setExportingPdfId('synthese');
    try {
      const html = buildSyntheseHtml();
      const datePart = new Date().toISOString().slice(0, 10);
      await exportHtmlToPdf(html, `etat_transferts_${datePart}.pdf`, 'a4');
    } finally {
      setExportingPdfId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Transferts de stock</h1>
          <p className="text-sm text-gray-500 mt-0.5">{transfers.length} transfert{transfers.length !== 1 ? 's' : ''} enregistré{transfers.length !== 1 ? 's' : ''}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => void downloadSynthesePdf()}
            disabled={transfers.length === 0 || exportingPdfId !== null}
            className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
          >
            {exportingPdfId === 'synthese' ? <Loader2 className="h-4 w-4 animate-spin text-blue-600" /> : <Download className="h-4 w-4 text-blue-600" />}
            État PDF
          </button>
          <button
            onClick={printSynthese}
            disabled={transfers.length === 0}
            className="flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
          >
            <Printer className="h-4 w-4" />
            Imprimer synthèse
          </button>
          <button
            onClick={() => { setShowForm(true); setError(null); }}
            className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-500 transition active:scale-95"
          >
            <Plus className="h-4 w-4" />
            Nouveau transfert
          </button>
        </div>
      </div>

      {/* No locations warning */}
      {activeLocations.length < 2 && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
          <p className="text-xs text-amber-700">
            Il faut au moins 2 boutiques actives pour effectuer un transfert. Configurez vos boutiques dans les Paramètres.
          </p>
        </div>
      )}

      {/* Transfer history */}
      {loading ? (
        <div className="space-y-2">
          {[...Array(4)].map((_, i) => <div key={i} className="h-16 rounded-xl bg-gray-100 animate-pulse" />)}
        </div>
      ) : transfers.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 py-16 text-center">
          <ArrowRightLeft className="h-10 w-10 text-gray-300 mb-3" />
          <p className="text-sm font-medium text-gray-400">Aucun transfert</p>
          <p className="text-xs text-gray-400 mt-1">Les transferts inter-boutiques apparaîtront ici.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white divide-y divide-gray-100">
          {transfers.map(t => {
            const statusCfg = STATUS_CONFIG[t.status] ?? STATUS_CONFIG.en_attente;
            const StatusIcon = statusCfg.icon;
            const allItems = t.items && t.items.length > 0
              ? t.items
              : t.product_id && t.quantity != null
                ? [{ id: 'legacy', transfer_id: t.id, product_id: t.product_id, product: t.product ?? undefined, quantity: t.quantity, created_at: t.created_at }]
                : [];
            return (
              <div key={t.id} className="px-5 py-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="h-9 w-9 rounded-lg bg-blue-50 flex items-center justify-center shrink-0">
                      <ArrowRightLeft className="h-4 w-4 text-blue-600" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-gray-900">
                          {allItems.length} article{allItems.length !== 1 ? 's' : ''}
                        </span>
                        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusCfg.color}`}>
                          <StatusIcon className="h-2.5 w-2.5" />
                          {statusCfg.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-gray-500 mt-0.5 flex-wrap">
                        <MapPin className="h-3 w-3" />
                        <span>{t.from_location?.name ?? locName(t.from_location_id)}</span>
                        <ArrowRightLeft className="h-3 w-3 text-gray-400" />
                        <span>{t.to_location?.name ?? locName(t.to_location_id)}</span>
                      </div>
                      {allItems.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {allItems.map((it, i) => {
                            const r = resolveTransferItem(it);
                            return (
                              <span key={i} className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-0.5 text-[11px] text-gray-700">
                                {r.name}
                                <span className="font-medium text-gray-900">{fmtQty(r.qty)}</span>
                                <span className="text-gray-400">{r.unit}</span>
                              </span>
                            );
                          })}
                        </div>
                      )}
                      {t.notes && <p className="text-xs text-gray-400 mt-1 flex items-center gap-1"><FileText className="h-3 w-3" />{t.notes}</p>}
                    </div>
                  </div>
                  <div className="shrink-0 flex flex-col items-end gap-2">
                    <p className="text-xs text-gray-400">{fmtDate(t.created_at)}</p>
                    {t.status === 'en_attente' && (
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => handleValidate(t.id)}
                          disabled={validatingId === t.id}
                          className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 transition disabled:opacity-50"
                        >
                          <CheckCircle className="h-3.5 w-3.5" />
                          {validatingId === t.id ? '…' : 'Valider'}
                        </button>
                        <button
                          onClick={() => handleCancel(t.id)}
                          disabled={cancellingId === t.id}
                          className="flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-100 transition disabled:opacity-50"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          {cancellingId === t.id ? '…' : 'Annuler'}
                        </button>
                      </div>
                    )}
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => void downloadTransferPdf(t)}
                        disabled={exportingPdfId !== null}
                        className="flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50/60 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition disabled:opacity-50"
                        title="Télécharger l'état PDF de ce transfert"
                      >
                        {exportingPdfId === t.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                        État PDF
                      </button>
                      <button
                        onClick={() => printTransfer(t)}
                        className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-50 transition"
                        title="Imprimer ce transfert"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        Imprimer
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Transfer form modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="border-b border-gray-100 px-6 py-4 shrink-0">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="h-4 w-4 text-blue-600" />
                <h2 className="text-base font-semibold text-gray-900">Nouveau transfert de stock</h2>
              </div>
            </div>
            <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4 overflow-y-auto">
              {error && (
                <div className="flex items-start gap-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2.5">
                  <AlertTriangle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-red-700">{error}</p>
                </div>
              )}

              {/* From / To */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Boutique source *</label>
                  <select
                    value={fromLocation}
                    onChange={e => setFromLocation(e.target.value)}
                    required
                    className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-700 outline-none focus:border-blue-500 focus:bg-white transition"
                  >
                    <option value="">Source…</option>
                    {activeLocations.filter(l => l.id !== toLocation).map(l => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">Boutique destination *</label>
                  <select
                    value={toLocation}
                    onChange={e => setToLocation(e.target.value)}
                    required
                    className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-700 outline-none focus:border-blue-500 focus:bg-white transition"
                  >
                    <option value="">Destination…</option>
                    {activeLocations.filter(l => l.id !== fromLocation).map(l => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Arrow visual */}
              {fromLocation && toLocation && (
                <div className="flex items-center justify-center gap-3 rounded-lg bg-gray-50 border border-gray-200 py-2.5 text-xs">
                  <span className="font-semibold text-gray-700">{locName(fromLocation)}</span>
                  <ArrowRightLeft className="h-4 w-4 text-blue-500" />
                  <span className="font-semibold text-gray-700">{locName(toLocation)}</span>
                </div>
              )}

              {/* Articles */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-xs font-medium text-gray-600">Articles à transférer *</label>
                  <button
                    type="button"
                    onClick={addLine}
                    className="flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Ajouter
                  </button>
                </div>
                <div className="space-y-2">
                  {lineItems.map((item, index) => {
                    const selectedProduct = trackedProducts.find(p => p.id === item.product_id);
                    const hasSource = Boolean(fromLocation);
                    const availableStock = selectedProduct && hasSource && !sourceStockLoading
                      ? (sourceStockMap.get(selectedProduct.id) ?? 0)
                      : null;
                    const totalRequested = selectedProduct
                      ? (requestedByProduct.get(selectedProduct.id) ?? 0)
                      : 0;
                    const exceedsStock = Boolean(
                      availableStock !== null &&
                      totalRequested > availableStock,
                    );
                    return (
                      <div key={index} className="space-y-1">
                        <div className="flex gap-2 items-start">
                          <div className="flex-1 min-w-0">
                            <SearchableProductSelect
                              products={trackedProducts}
                              value={item.product_id}
                              onChange={id => updateLine(index, 'product_id', id)}
                              stockMap={sourceStockMap}
                              stockLoading={sourceStockLoading}
                              hasSourceLocation={hasSource}
                            />
                          </div>
                          <div className="w-24">
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={item.quantity || ''}
                              onChange={e => updateLine(index, 'quantity', e.target.value)}
                              className={`w-full rounded-lg border px-3 py-2.5 text-sm outline-none transition tabular-nums ${
                                exceedsStock
                                  ? 'border-red-400 bg-red-50/50 text-red-700 focus:border-red-500'
                                  : 'border-gray-200 bg-gray-50 text-gray-800 focus:border-blue-500 focus:bg-white'
                              }`}
                              placeholder="Qté"
                            />
                          </div>
                          {selectedProduct && (
                            <span className="text-xs text-gray-400 w-10 text-center pt-2.5">{selectedProduct.unit}</span>
                          )}
                          {lineItems.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeLine(index)}
                              className="rounded-lg p-2.5 text-gray-400 hover:bg-red-50 hover:text-red-500 transition shrink-0"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                        {selectedProduct && hasSource && (
                          <div className="flex flex-wrap items-center gap-2 pl-1 text-[11px]">
                            {sourceStockLoading ? (
                              <span className="text-gray-400">Chargement du stock de {locName(fromLocation)}…</span>
                            ) : (
                              <>
                                <span
                                  className={`font-semibold tabular-nums ${
                                    (availableStock ?? 0) > 0 ? 'text-emerald-700' : 'text-red-600'
                                  }`}
                                >
                                  Stock {locName(fromLocation)} : {fmtQty(availableStock ?? 0)} {selectedProduct.unit}
                                </span>
                                {exceedsStock && (
                                  <span className="font-semibold text-red-600">
                                    • Quantité demandée ({fmtQty(totalRequested)}) supérieure au stock disponible
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Notes</label>
                <input
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-800 outline-none focus:border-blue-500 focus:bg-white transition"
                  placeholder="Raison du transfert…"
                />
              </div>

              <div className="flex gap-3 pt-2 shrink-0">
                <button
                  type="button"
                  onClick={() => { setShowForm(false); resetForm(); }}
                  className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-medium text-gray-600 hover:bg-gray-50 transition"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={submitting || activeLocations.length < 2}
                  className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 transition disabled:opacity-50"
                >
                  <ArrowRightLeft className="h-4 w-4" />
                  {submitting ? 'Création…' : 'Créer le transfert'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
