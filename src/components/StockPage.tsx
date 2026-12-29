import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Package, TrendingUp, TrendingDown, AlertTriangle, ArrowUpCircle,
  ArrowDownCircle, SlidersHorizontal, History, Search, MapPin, Printer, Banknote, Download, Loader2,
  ChevronLeft, ChevronRight, Scale,
} from 'lucide-react';
import type { Product, ProductFamily, PriceType, ProductPriceType, StockMovement, StockMovementType } from '../types';
import { MOVEMENT_LABELS } from '../types';
import { Modal } from './Modal';
import { fmtQty } from '../lib/format';
import { translateError } from '../lib/translateError';
import { supabase } from '../lib/supabase';
import { exportStockReportPdf } from '../lib/pdfLayoutEngine';
import { wrapDocument, printInIframe } from '../lib/printEngine';
import { isPriceTypeForLocation } from '../lib/priceTypeLocations';

function esc(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface LocationStockRow {
  product_id: string;
  stock_quantity: number;
  stock_min: number;
  price?: number | null;
}

interface StockPageProps {
  products: Product[];
  families?: ProductFamily[];
  priceTypes?: PriceType[];
  currency: string;
  companyName?: string;
  onAddMovement: (payload: {
    product_id: string;
    type: StockMovementType;
    quantity: number;
    unit_cost?: number;
    reference?: string;
    notes?: string;
  }) => Promise<void>;
  fetchMovements: (productId?: string) => Promise<void>;
  movements: StockMovement[];
  movementsLoading: boolean;
  locations?: { id: string; name: string }[];
  activeLocationId?: string | null;
  readOnly?: boolean;
  showPurchasePrice?: boolean;
}

type StockFilter = 'all' | 'low' | 'out' | 'untracked';

const TYPE_COLORS: Record<StockMovementType, string> = {
  entree:      'text-emerald-400',
  sortie:      'text-red-400',
  ajustement:  'text-amber-400',
  vente:       'text-blue-400',
  retour:      'text-purple-400',
};

interface MovementFormProps {
  products: Product[];
  type: 'entree' | 'sortie' | 'ajustement';
  preselectedId?: string;
  onSubmit: (p: { product_id: string; type: StockMovementType; quantity: number; unit_cost: number; reference: string; notes: string }) => Promise<void>;
  onClose: () => void;
}

function MovementForm({ products, type, preselectedId, onSubmit, onClose }: MovementFormProps) {
  const [productId, setProductId] = useState(preselectedId ?? '');
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const product = products.find(p => p.id === productId);

  const titles: Record<string, string> = {
    entree: 'Entrée de stock',
    sortie: 'Sortie de stock',
    ajustement: 'Inventaire',
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!productId) { setErr('Sélectionnez un article.'); return; }
    const q = parseFloat(quantity);
    if (Number.isNaN(q) || q < 0 || (type !== 'ajustement' && q <= 0)) { setErr('Quantité invalide.'); return; }
    setSaving(true);
    try {
      await onSubmit({ product_id: productId, type, quantity: q, unit_cost: parseFloat(unitCost) || 0, reference, notes });
      onClose();
    } catch (e) { setErr(e instanceof Error ? translateError(e.message) : 'Erreur'); setSaving(false); }
  }

  const labelQty = type === 'ajustement' ? 'Nouvelle quantité (stock réel)' : 'Quantité';

  return (
    <form onSubmit={submit} className="space-y-4 p-5">
      <div>
        <label className="label">Article *</label>
        <select className="input" value={productId} onChange={e => setProductId(e.target.value)}>
          <option value="">— Sélectionner —</option>
          {products.filter(p => p.active).map(p => (
            <option key={p.id} value={p.id}>
              {p.name} (stock actuel : {fmtQty(p.stock_quantity)} {p.unit})
            </option>
          ))}
        </select>
        {product && type !== 'ajustement' && (
          <p className="mt-1 text-xs text-gray-400">
            Stock actuel : <span className="font-semibold text-gray-700">
              {fmtQty(product.stock_quantity)} {product.unit}
            </span>
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label">{labelQty} *</label>
          <input type="number" step="0.01" min={type === 'ajustement' ? 0 : 0.01} className="input" value={quantity} onChange={e => setQuantity(e.target.value)} placeholder="0" />
        </div>
        {type === 'entree' && (
          <div>
            <label className="label">Coût unitaire</label>
            <input type="number" step="any" min="0" className="input" value={unitCost} onChange={e => setUnitCost(e.target.value)} placeholder="0" />
          </div>
        )}
      </div>
      <div>
        <label className="label">Référence</label>
        <input className="input" value={reference} onChange={e => setReference(e.target.value)} placeholder="N° BL, facture fournisseur…" />
      </div>
      <div>
        <label className="label">Notes</label>
        <input className="input" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Motif, commentaire…" />
      </div>
      {err && <p className="text-xs text-red-400">{err}</p>}
      <div className="flex gap-2 pt-1">
        <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-gray-300 py-2.5 text-sm text-gray-500 hover:bg-gray-100">Annuler</button>
        <button type="submit" disabled={saving} className="flex-1 rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50">
          {saving ? 'Enregistrement…' : titles[type]}
        </button>
      </div>
    </form>
  );
}

export function StockPage({ products, families = [], priceTypes = [], currency, companyName, onAddMovement, fetchMovements, movements, movementsLoading, locations, activeLocationId, readOnly, showPurchasePrice }: StockPageProps) {
  const [filter, setFilter] = useState<StockFilter>('all');
  const [familyFilter, setFamilyFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [activeTab, setActiveTab] = useState<'stock' | 'movements'>('stock');
  const [modalType, setModalType] = useState<'entree' | 'sortie' | 'ajustement' | null>(null);
  const [preselectedId, setPreselectedId] = useState<string | undefined>();
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingComPdf, setExportingComPdf] = useState(false);
  const [selectedLocId, setSelectedLocId] = useState<string>(() => {
    if (activeLocationId) return activeLocationId;
    try {
      const saved = sessionStorage.getItem('facturation_selected_location_id');
      if (saved && locations?.some(l => l.id === saved)) return saved;
    } catch {
      // ignore storage errors
    }
    return 'all';
  });
  const [crossStock, setCrossStock] = useState<Map<string, LocationStockRow> | null>(null);
  const [crossLocPrices, setCrossLocPrices] = useState<Map<string, Map<string, number>> | null>(null);
  const [crossLoading, setCrossLoading] = useState(false);
  const [crossMovements, setCrossMovements] = useState<StockMovement[]>([]);
  const [crossMovLoading, setCrossMovLoading] = useState(false);
  const [locRefCounts, setLocRefCounts] = useState<{ locationId: string; count: number }[]>([]);

  const isViewingOtherLocation = selectedLocId !== 'all' && selectedLocId !== activeLocationId;
  const isViewingSpecificLocation = selectedLocId !== 'all';

  useEffect(() => {
    try {
      if (selectedLocId !== 'all') {
        sessionStorage.setItem('facturation_selected_location_id', selectedLocId);
      } else {
        sessionStorage.removeItem('facturation_selected_location_id');
      }
    } catch {
      // ignore storage errors
    }
  }, [selectedLocId]);

  const fetchCrossStock = useCallback(async (locId: string) => {
    setCrossLoading(true);
    const map = new Map<string, LocationStockRow>();
    const ptPricesMap = new Map<string, Map<string, number>>();
    const PAGE = 1000;

    const loadStock = async () => {
      let from = 0;
      while (true) {
        const { data, error } = await supabase
          .from('location_stock')
          .select('product_id, stock_quantity, stock_min, price')
          .eq('location_id', locId)
          .range(from, from + PAGE - 1);
        if (error || !data) break;
        for (const row of data as LocationStockRow[]) {
          map.set(row.product_id, {
            product_id: row.product_id,
            stock_quantity: Number(row.stock_quantity),
            stock_min: Number(row.stock_min),
            price: row.price != null ? Number(row.price) : null,
          });
        }
        if (data.length < PAGE) break;
        from += PAGE;
      }
    };

    const loadLocPrices = async () => {
      let ptFrom = 0;
      while (true) {
        const { data: lpData, error: lpError } = await supabase
          .from('location_product_price_types')
          .select('product_id, price_type_id, price')
          .eq('location_id', locId)
          .range(ptFrom, ptFrom + PAGE - 1);
        if (lpError || !lpData) break;
        for (const row of lpData as { product_id: string; price_type_id: string; price: number }[]) {
          const val = Number(row.price);
          if (val >= 0) {
            let inner = ptPricesMap.get(row.product_id);
            if (!inner) {
              inner = new Map();
              ptPricesMap.set(row.product_id, inner);
            }
            inner.set(row.price_type_id, val);
          }
        }
        if (lpData.length < PAGE) break;
        ptFrom += PAGE;
      }
    };

    await Promise.all([loadStock(), loadLocPrices()]);

    setCrossStock(map);
    setCrossLocPrices(ptPricesMap);
    setCrossLoading(false);
  }, []);

  useEffect(() => {
    if (isViewingSpecificLocation) {
      fetchCrossStock(selectedLocId);
    } else {
      setCrossStock(null);
      setCrossLocPrices(null);
    }
  }, [selectedLocId, isViewingSpecificLocation, fetchCrossStock]);

  // Reset when global activeLocationId changes explicitly
  useEffect(() => {
    if (activeLocationId) {
      setSelectedLocId(activeLocationId);
    }
  }, [activeLocationId]);

  // Fetch reference counts per location in parallel
  useEffect(() => {
    if (!locations || locations.length === 0) return;
    let cancelled = false;
    (async () => {
      const results = await Promise.all(
        locations.map(async loc => {
          const { count, error } = await supabase
            .from('location_stock')
            .select('*', { count: 'exact', head: true })
            .eq('location_id', loc.id);
          return error ? null : { locationId: loc.id, count: count ?? 0 };
        }),
      );
      if (!cancelled) {
        setLocRefCounts(results.filter((r): r is { locationId: string; count: number } => r !== null));
      }
    })();
    return () => { cancelled = true; };
  }, [locations]);

  const fetchCrossMovements = useCallback(async (locId: string) => {
    setCrossMovLoading(true);
    const { data: rows, error } = await supabase
      .from('stock_movements')
      .select('*')
      .eq('location_id', locId)
      .order('created_at', { ascending: false })
      .limit(200);
    if (!error && rows) {
      const mvRows = rows as StockMovement[];
      const productIds = [...new Set(mvRows.map(m => m.product_id).filter(Boolean) as string[])];
      const prodMap = new Map<string, { id: string; name: string; unit: string }>();
      if (productIds.length) {
        const { data: prods } = await supabase.from('products').select('id, name, unit').in('id', productIds);
        for (const p of (prods ?? []) as { id: string; name: string; unit: string }[]) {
          prodMap.set(p.id, p);
        }
      }
      const stockAfterMap = new Map<string, number>();
      if (productIds.length) {
        const { data: lsRows } = await supabase.from('location_stock').select('product_id, stock_quantity').eq('location_id', locId);
        for (const ls of (lsRows ?? []) as { product_id: string; stock_quantity: number }[]) {
          stockAfterMap.set(ls.product_id, Number(ls.stock_quantity));
        }
      }
      const withStockAfter: StockMovement[] = mvRows.map(m => {
        let current = stockAfterMap.get(m.product_id) ?? null;
        if (current !== null) {
          const qty = Number(m.quantity);
          if (m.type === 'entree' || m.type === 'retour') current -= qty;
          else if (m.type === 'sortie' || m.type === 'vente') current += qty;
          stockAfterMap.set(m.product_id, current);
        }
        return {
          ...m,
          product: prodMap.get(m.product_id) ? { id: m.product_id, name: prodMap.get(m.product_id)!.name, unit: prodMap.get(m.product_id)!.unit } : undefined,
          stock_after: current,
        };
      });
      setCrossMovements(withStockAfter);
    } else {
      setCrossMovements([]);
    }
    setCrossMovLoading(false);
  }, []);

  useEffect(() => {
    if (activeTab === 'movements') {
      if (isViewingOtherLocation) {
        fetchCrossMovements(selectedLocId);
      } else {
        fetchMovements();
      }
    }
  }, [activeTab, isViewingOtherLocation, selectedLocId, fetchMovements, fetchCrossMovements]);

  const locationPriceTypes = useMemo(() => {
    return priceTypes
      .filter(pt => {
        if (!pt.active) return false;
        const norm = pt.name.trim().toLowerCase();
        if (norm === 'prix mini' || norm === 'prix maxi') return false;
        return isPriceTypeForLocation(pt, isViewingSpecificLocation ? selectedLocId : null);
      })
      .sort((a, b) => a.sort_order - b.sort_order);
  }, [priceTypes, isViewingSpecificLocation, selectedLocId]);

  const displayProducts = useMemo(() => {
    if (!isViewingSpecificLocation || !crossStock) return products;
    return products
      .filter(p => crossStock.has(p.id))
      .map(p => {
        const ls = crossStock.get(p.id)!;
        const effectivePrice = ls.price != null && ls.price > 0 ? ls.price : p.price;
        const prodLocPtMap = crossLocPrices?.get(p.id);
        const locPrices: ProductPriceType[] = [];

        for (const pt of locationPriceTypes) {
          const explicitLocVal = prodLocPtMap?.get(pt.id);
          if (explicitLocVal != null) {
            if (explicitLocVal > 0) {
              locPrices.push({
                id: `${p.id}_${selectedLocId}_${pt.id}`,
                product_id: p.id,
                location_id: selectedLocId,
                price_type_id: pt.id,
                price_type: pt,
                price: explicitLocVal,
                created_at: '',
              });
            }
            continue;
          }
          // Fallback to legacy global entry ONLY if this boutique has no explicit rows for this product
          if (!prodLocPtMap) {
            const existingGlobal = (p.prices ?? []).find(pr => pr.price_type_id === pt.id && (!pr.location_id || pr.location_id === selectedLocId));
            if (existingGlobal && existingGlobal.price > 0) {
              locPrices.push({
                ...existingGlobal,
                location_id: selectedLocId,
                price_type: pt,
              });
            }
          }
        }

        return {
          ...p,
          stock_quantity: ls.stock_quantity,
          stock_min: ls.stock_min,
          price: effectivePrice,
          prices: locPrices,
        };
      });
  }, [products, isViewingSpecificLocation, selectedLocId, crossStock, crossLocPrices, locationPriceTypes]);

  const locationNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of locations ?? []) m.set(l.id, l.name);
    return m;
  }, [locations]);

  const locRefCountById = useMemo(() => {
    const m = new Map<string, number>();
    for (const rc of locRefCounts) m.set(rc.locationId, rc.count);
    return m;
  }, [locRefCounts]);

  const familyMap = useMemo(() => {
    const m = new Map<string, { id: string; name: string; color: string; sort_order: number }>();
    for (const f of families) {
      m.set(f.id, { id: f.id, name: f.name, color: f.color, sort_order: f.sort_order ?? 0 });
    }
    for (const p of products) {
      if (p.family && p.family_id && !m.has(p.family_id)) {
        m.set(p.family_id, {
          id: p.family_id,
          name: p.family.name,
          color: p.family.color,
          sort_order: p.family.sort_order ?? 0,
        });
      }
    }
    return m;
  }, [families, products]);

  const { familyOptions, unassignedActiveCount } = useMemo(() => {
    const counts = new Map<string, number>();
    let unassigned = 0;
    for (const p of displayProducts) {
      if (!p.active) continue;
      if (!p.family_id) unassigned++;
      else counts.set(p.family_id, (counts.get(p.family_id) ?? 0) + 1);
    }
    const opts = Array.from(familyMap.values())
      .map(f => ({ ...f, count: counts.get(f.id) ?? 0 }))
      .filter(f => f.count > 0 || f.id === familyFilter)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'fr'));
    return { familyOptions: opts, unassignedActiveCount: unassigned };
  }, [displayProducts, familyMap, familyFilter]);

  const trackedProducts = useMemo(() => displayProducts.filter(p => p.track_stock), [displayProducts]);

  const filtered = useMemo(() => {
    const base = displayProducts.filter(p => p.active);
    const q = search.trim().toLowerCase();
    const matchFamily = (p: Product) => {
      if (familyFilter === 'all') return true;
      if (familyFilter === '__none') return !p.family_id;
      return p.family_id === familyFilter;
    };
    const matchSearch = (p: Product) => {
      if (!q) return true;
      const famName = (p.family_id ? familyMap.get(p.family_id)?.name : undefined) ?? p.family?.name ?? '';
      return (
        p.name.toLowerCase().includes(q) ||
        (p.reference ?? '').toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q) ||
        famName.toLowerCase().includes(q)
      );
    };
    let res = base.filter(matchFamily);
    switch (filter) {
      case 'low':       res = res.filter(p => p.track_stock && p.stock_quantity > 0 && p.stock_quantity <= p.stock_min); break;
      case 'out':       res = res.filter(p => p.track_stock && p.stock_quantity <= 0); break;
      case 'untracked': res = res.filter(p => !p.track_stock); break;
      default: break;
    }
    return q ? res.filter(matchSearch) : res;
  }, [displayProducts, filter, familyFilter, search, familyMap]);

  useEffect(() => {
    setPage(1);
  }, [filter, familyFilter, search, selectedLocId, pageSize]);

  const totalPages = pageSize > 0 ? Math.max(1, Math.ceil(filtered.length / pageSize)) : 1;
  const safePage = Math.min(page, totalPages);
  const pagedFiltered = useMemo(() => {
    if (pageSize <= 0) return filtered;
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  const stats = useMemo(() => {
    const tracked = displayProducts.filter(p => p.track_stock && p.active);
    const stockValue = tracked.reduce((s, p) => s + p.stock_quantity * p.purchase_price, 0);
    const caPotentiel = tracked.reduce((s, p) => s + p.stock_quantity * p.price, 0);
    const margeTotale = tracked.reduce((s, p) => s + (p.stock_quantity * (p.price - p.purchase_price)), 0);
    const totalPieces = tracked.reduce((s, p) => s + (p.stock_quantity > 0 ? p.stock_quantity : 0), 0);
    const totalWeight = tracked.reduce((s, p) => {
      const w = p.weight != null ? Number(p.weight) : 0;
      return s + (p.stock_quantity > 0 && w > 0 ? p.stock_quantity * w : 0);
    }, 0);
    const low = tracked.filter(p => p.stock_quantity > 0 && p.stock_quantity <= p.stock_min).length;
    const out = tracked.filter(p => p.stock_quantity <= 0).length;
    return { stockValue, caPotentiel, margeTotale, totalPieces, totalWeight, low, out, total: tracked.length };
  }, [displayProducts]);

  const filteredTotalWeight = useMemo(
    () =>
      filtered.reduce((s, p) => {
        if (!p.track_stock || p.stock_quantity <= 0) return s;
        const w = p.weight != null ? Number(p.weight) : 0;
        return s + (w > 0 ? p.stock_quantity * w : 0);
      }, 0),
    [filtered],
  );

  function openModal(type: 'entree' | 'sortie' | 'ajustement', productId?: string) {
    setPreselectedId(productId);
    setModalType(type);
  }

  async function handleMovement(payload: Parameters<typeof onAddMovement>[0]) {
    await onAddMovement(payload);
    setModalType(null);
    if (isViewingSpecificLocation) {
      fetchCrossStock(selectedLocId);
    }
  }

  const fmt = (n: number) =>
    new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n) + ' ' + currency;

  const canEdit = !readOnly && !isViewingOtherLocation && isViewingSpecificLocation;
  const selectedLocName = locationNameById.get(selectedLocId) ?? 'Ma boutique';

  function buildStockHtml(mode: 'standard' | 'commercial' = 'standard'): string {
    const isCommercial = mode === 'commercial';
    const showFinancialCols = !isCommercial && Boolean(showPurchasePrice);
    const showCaPotentielCol = showFinancialCols || isCommercial;
    const docTitle = isCommercial ? 'État commercial du stock' : 'État du stock';

    const now = new Date().toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
    const locLabel = isViewingSpecificLocation ? selectedLocName : 'Toutes boutiques';
    const filterLabel = { all: 'Tous', low: 'Stock bas', out: 'Rupture', untracked: 'Non suivis' }[filter];
    const familyFilterLabel =
      familyFilter === 'all'
        ? null
        : familyFilter === '__none'
          ? 'Sans famille'
          : (familyMap.get(familyFilter)?.name ?? null);

    const docPriceTypes = isViewingSpecificLocation
      ? locationPriceTypes.filter(pt =>
          pt.location_id === selectedLocId ||
          filtered.some(p => (p.prices ?? []).some(pr => pr.price_type_id === pt.id && pr.price > 0))
        )
      : [];
    const useDedicatedDocPts = docPriceTypes.length >= 1 && docPriceTypes.length <= 2;
    const extraPtCols = docPriceTypes.length === 0 ? 0 : (useDedicatedDocPts ? docPriceTypes.length : 1);

    let totalFilteredPieces = 0;
    let totalFilteredWeight = 0;
    let totalFilteredStockVal = 0;
    let totalFilteredCaPotentiel = 0;
    let totalFilteredMarge = 0;
    let countLow = 0;
    let countOut = 0;

    const fmtPdfNum = (n: number, maxFrac = 0) =>
      new Intl.NumberFormat('fr-FR', { maximumFractionDigits: maxFrac })
        .format(n)
        .replace(/[\u202F\u00A0]/g, ' ');

    const fmtPdfQty = (n: number) => fmtQty(n).replace(/[\u202F\u00A0]/g, ' ');
    const fmtPdfWeight = (n: number) => `${fmtPdfNum(n, 2)} kg`;

    const renderMoney = (n: number) =>
      `<span class="money"><span class="amt">${esc(fmtPdfNum(n, 0))}</span><span class="cur">${esc(currency)}</span></span>`;

    // Group filtered articles by family, sorted by family sort_order then name ("Sans famille" last)
    const groupedMap = new Map<string, { key: string; name: string; color: string; sort_order: number; isNone: boolean; items: Product[] }>();
    for (const p of filtered) {
      const famInfo = p.family_id ? familyMap.get(p.family_id) : undefined;
      const key = famInfo ? famInfo.id : '__none';
      let grp = groupedMap.get(key);
      if (!grp) {
        grp = {
          key,
          name: famInfo ? famInfo.name : 'Sans famille',
          color: famInfo ? famInfo.color : '#94a3b8',
          sort_order: famInfo ? famInfo.sort_order : Number.MAX_SAFE_INTEGER,
          isNone: !famInfo,
          items: [],
        };
        groupedMap.set(key, grp);
      }
      grp.items.push(p);
    }
    const groups = Array.from(groupedMap.values()).sort((a, b) => {
      if (a.isNone !== b.isNone) return a.isNone ? 1 : -1;
      return a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'fr');
    });
    for (const grp of groups) {
      grp.items.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    }

    const totalCols = (isCommercial ? 8 : (showFinancialCols ? 13 : 9)) + extraPtCols;

    let rowIndex = 0;
    const rows = groups.map(grp => {
      let grpPieces = 0;
      let grpWeight = 0;
      let grpStockVal = 0;
      let grpCaPotentiel = 0;
      let grpMarge = 0;

      const headerRow = `<tr class="group-header">
        <td colspan="${totalCols}">
          <span class="fam-dot" style="background:${esc(grp.color)}"></span>
          <span class="fam-title">${esc(grp.name)}</span>
          <span class="fam-count">(${grp.items.length} réf.)</span>
        </td>
      </tr>`;

      const itemRows = grp.items.map(p => {
        rowIndex++;
        const isOut = p.track_stock && p.stock_quantity <= 0;
        const isLow = p.track_stock && p.stock_quantity > 0 && p.stock_quantity <= p.stock_min;
        if (isOut) countOut++;
        if (isLow) countLow++;

        const stateLabel = !p.track_stock ? 'Non suivi' : isOut ? 'Rupture' : isLow ? 'Bas' : 'OK';
        const stateClass = !p.track_stock ? 'st-muted' : isOut ? 'st-out' : isLow ? 'st-low' : 'st-ok';

        const qtyPositive = p.track_stock && p.stock_quantity > 0 ? p.stock_quantity : 0;
        const unitWeight = p.weight != null && Number(p.weight) > 0 ? Number(p.weight) : 0;
        const lineWeight = qtyPositive > 0 && unitWeight > 0 ? qtyPositive * unitWeight : 0;
        const stockVal = p.track_stock ? p.stock_quantity * p.purchase_price : 0;
        const caPotentiel = p.track_stock ? p.stock_quantity * p.price : 0;
        const margeProd = p.track_stock ? p.stock_quantity * (p.price - p.purchase_price) : 0;
        const margeUnit = p.price > 0 && p.purchase_price > 0 ? p.price - p.purchase_price : 0;
        const margePct = p.price > 0 && p.purchase_price > 0 ? ((p.price - p.purchase_price) / p.price) * 100 : 0;

        totalFilteredPieces += qtyPositive;
        totalFilteredWeight += lineWeight;
        totalFilteredStockVal += stockVal;
        totalFilteredCaPotentiel += caPotentiel;
        totalFilteredMarge += margeProd;

        grpPieces += qtyPositive;
        grpWeight += lineWeight;
        grpStockVal += stockVal;
        grpCaPotentiel += caPotentiel;
        grpMarge += margeProd;

        let specificPtCells = '';
        if (extraPtCols > 0) {
          if (useDedicatedDocPts) {
            specificPtCells = docPriceTypes.map(pt => {
              const match = (p.prices ?? []).find(pr => pr.price_type_id === pt.id);
              const v = match?.price ?? 0;
              return `<td class="num right muted">${v > 0 ? renderMoney(v) : '—'}</td>`;
            }).join('');
          } else {
            const allowed = new Set(docPriceTypes.map(pt => pt.id));
            const items = (p.prices ?? []).filter(pr => allowed.has(pr.price_type_id) && pr.price > 0);
            specificPtCells = items.length === 0
              ? '<td class="muted">—</td>'
              : `<td class="pt-cell">${items.map(pr => `<div class="pt-line">${esc(pr.price_type?.name ?? '')} : <b class="num">${renderMoney(pr.price)}</b></div>`).join('')}</td>`;
          }
        }

        return `<tr class="doc-row">
          <td class="num center muted">${rowIndex}</td>
          <td class="name-cell">
            <span class="prod-name">${esc(p.name)}</span>
            ${p.unit ? `<span class="prod-unit">(${esc(p.unit)})</span>` : ''}
          </td>
          <td class="mono muted">${p.reference ? esc(p.reference) : '—'}</td>
          <td class="num right muted">${unitWeight > 0 ? `${esc(fmtPdfQty(unitWeight))} kg` : '—'}</td>
          <td class="num right muted">${lineWeight > 0 ? esc(fmtPdfWeight(lineWeight)) : '—'}</td>
          <td class="num right bold ${isOut ? 'txt-danger' : !isCommercial && isLow ? 'txt-warn' : ''}">${p.track_stock ? esc(fmtPdfQty(p.stock_quantity)) : '—'}</td>
          ${!isCommercial ? `<td class="num right muted">${p.track_stock ? esc(fmtPdfQty(p.stock_min)) : '—'}</td>` : ''}
          <td class="num right">${p.price > 0 ? renderMoney(p.price) : '—'}</td>
          ${specificPtCells}
          ${showFinancialCols ? `<td class="num right">${p.purchase_price > 0 ? renderMoney(p.purchase_price) : '—'}</td>` : ''}
          ${showFinancialCols ? `<td class="num right semibold">${p.track_stock && p.purchase_price > 0 ? renderMoney(stockVal) : '—'}</td>` : ''}
          ${showCaPotentielCol ? `<td class="num right">${p.track_stock && p.price > 0 ? renderMoney(caPotentiel) : '—'}</td>` : ''}
          ${showFinancialCols ? `<td class="num right">${margeUnit > 0 ? `${renderMoney(margeUnit)} <span class="pct">(${margePct.toFixed(0)}%)</span>` : '—'}</td>` : ''}
          ${!isCommercial ? `<td class="center"><span class="status-tag ${stateClass}">${stateLabel}</span></td>` : ''}
        </tr>`;
      }).join('');

      const subtotalRow = `<tr class="group-subtotal">
        <td colspan="3" class="right sub-label">Sous-total ${esc(grp.name)} (${grp.items.length} réf.)</td>
        <td></td>
        <td class="num right">${grpWeight > 0 ? esc(fmtPdfWeight(grpWeight)) : '—'}</td>
        <td class="num right">${esc(fmtPdfNum(grpPieces, 2))}</td>
        ${!isCommercial ? '<td></td>' : ''}
        <td></td>
        ${Array.from({ length: extraPtCols }).map(() => '<td></td>').join('')}
        ${showFinancialCols ? '<td></td>' : ''}
        ${showFinancialCols ? `<td class="num right">${renderMoney(grpStockVal)}</td>` : ''}
        ${showCaPotentielCol ? `<td class="num right">${renderMoney(grpCaPotentiel)}</td>` : ''}
        ${showFinancialCols ? `<td class="num right">${renderMoney(grpMarge)}</td>` : ''}
        ${!isCommercial ? '<td></td>' : ''}
      </tr>`;

      return headerRow + itemRows + subtotalRow;
    }).join('');

    const specificPtHeaders = extraPtCols === 0
      ? ''
      : useDedicatedDocPts
        ? docPriceTypes.map(pt => `<th class="right">${esc(pt.name)}</th>`).join('')
        : '<th>Autres tarifs</th>';

    const summaryCardsArr = isCommercial
      ? [
          `<div class="kpi"><span class="kpi-label">Références</span><b class="kpi-val num">${filtered.length}</b></div>`,
          `<div class="kpi"><span class="kpi-label">Pièces</span><b class="kpi-val num">${esc(fmtPdfNum(totalFilteredPieces, 2))}</b></div>`,
          `<div class="kpi"><span class="kpi-label">Poids total</span><b class="kpi-val num">${esc(fmtPdfWeight(totalFilteredWeight))}</b></div>`,
          `<div class="kpi kpi-money"><span class="kpi-label">CA potentiel</span><b class="kpi-val num">${renderMoney(totalFilteredCaPotentiel)}</b></div>`,
        ]
      : [
          `<div class="kpi"><span class="kpi-label">Références</span><b class="kpi-val num">${filtered.length}</b></div>`,
          `<div class="kpi"><span class="kpi-label">Pièces</span><b class="kpi-val num">${esc(fmtPdfNum(totalFilteredPieces, 2))}</b></div>`,
          `<div class="kpi"><span class="kpi-label">Poids total</span><b class="kpi-val num">${esc(fmtPdfWeight(totalFilteredWeight))}</b></div>`,
          `<div class="kpi"><span class="kpi-label">Bas / Rupture</span><b class="kpi-val num">${countLow} / ${countOut}</b></div>`,
          ...(showFinancialCols ? [
            `<div class="kpi kpi-money"><span class="kpi-label">Valeur d'achat</span><b class="kpi-val num">${renderMoney(totalFilteredStockVal)}</b></div>`,
            `<div class="kpi kpi-money"><span class="kpi-label">CA potentiel</span><b class="kpi-val num">${renderMoney(totalFilteredCaPotentiel)}</b></div>`,
            `<div class="kpi kpi-money"><span class="kpi-label">Marge pot.</span><b class="kpi-val num">${renderMoney(totalFilteredMarge)}</b></div>`,
          ] : []),
        ];
    const summaryCards = summaryCardsArr.join('');
    const kpiGridTemplate = 'repeat(4,1fr)';

    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><style>
      @page{size:A4 landscape;margin:10mm 9mm 11mm 9mm}
      *{box-sizing:border-box;margin:0;padding:0}
      html,body{background:#ffffff !important;color:#0f172a;font-family:Arial,Helvetica,'Segoe UI',sans-serif;font-size:9px;line-height:1.3}
      body{padding:10px 12px}
      .num{white-space:nowrap}
      .mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:8px;word-break:break-all}
      .center{text-align:center}
      .right{text-align:right}
      .bold{font-weight:700}
      .semibold{font-weight:600}
      .muted{color:#475569}
      .txt-danger{color:#b91c1c}
      .txt-warn{color:#92400e}

      .money{display:inline-block;white-space:nowrap}
      .money .amt{display:inline-block;white-space:nowrap}
      .money .cur{display:inline-block;margin-left:3px;font-size:0.78em;font-weight:600;color:#64748b;white-space:nowrap}

      .doc-header{display:flex;justify-content:space-between;align-items:flex-end;padding-bottom:9px;margin-bottom:11px;border-bottom:2px solid #0f172a;background:#ffffff}
      .company{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:#0f172a;margin-bottom:2px}
      .doc-title{font-size:16px;font-weight:800;letter-spacing:-.1px;color:#0f172a;text-transform:uppercase}
      .doc-sub{font-size:9.5px;color:#334155;margin-top:2px}
      .doc-meta{text-align:right;font-size:9px;color:#334155}
      .doc-meta div+div{margin-top:2px}

      .kpi-grid{display:grid;grid-template-columns:${kpiGridTemplate};gap:8px;margin-bottom:12px;background:#ffffff}
      .kpi{background:#ffffff;border:1px solid #cbd5e1;padding:6px 9px;min-width:0}
      .kpi-label{display:block;font-size:7.8px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:#475569}
      .kpi-val{display:block;font-size:11.5px;font-weight:700;color:#0f172a;margin-top:2px;line-height:1.2}
      .kpi .money .cur{margin-left:4px}

      table{width:100%;border-collapse:collapse;background:#ffffff;table-layout:auto}
      thead th{background:#f8fafc;color:#0f172a;padding:6px 5px;font-size:7.6px;font-weight:700;text-transform:uppercase;letter-spacing:.25px;border-top:1.5px solid #0f172a;border-bottom:1.5px solid #0f172a;text-align:left;line-height:1.2;vertical-align:bottom}
      tbody tr{background:#ffffff}
      tbody td{background:#ffffff;padding:4.5px 5px;border-bottom:1px solid #e2e8f0;vertical-align:middle;color:#0f172a;font-size:8.6px}
      tbody td.name-cell{max-width:210px;word-wrap:break-word;overflow-wrap:break-word}
      tbody td.pt-cell{font-size:7.8px;line-height:1.3;white-space:normal}
      .pt-line{white-space:nowrap}
      tbody tr.group-header td{background:#f1f5f9 !important;border-top:1.5px solid #334155;border-bottom:1px solid #94a3b8;padding:5.5px 7px;page-break-after:avoid}
      .fam-dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px;vertical-align:middle}
      .fam-title{font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.4px;color:#0f172a;vertical-align:middle}
      .fam-count{margin-left:6px;font-size:8px;font-weight:600;color:#475569;vertical-align:middle}
      tbody tr.group-subtotal td{background:#f8fafc !important;border-top:1px solid #94a3b8;border-bottom:1.5px solid #64748b;padding:5px 5px;font-weight:700;font-size:8.4px;color:#0f172a}
      tbody tr.group-subtotal td.sub-label{white-space:normal;word-wrap:break-word}
      tfoot td{background:#f1f5f9;padding:6.5px 5px;font-weight:700;font-size:8.8px;color:#0f172a;border-top:1.5px solid #0f172a;border-bottom:1.5px solid #0f172a}

      .prod-name{font-weight:600;color:#0f172a}
      .prod-unit{margin-left:4px;font-size:7.8px;color:#64748b}
      .pct{font-size:7.6px;color:#64748b;font-weight:400;margin-left:1px}

      .status-tag{display:inline-block;padding:1px 5px;font-size:7.4px;font-weight:700;text-transform:uppercase;letter-spacing:.2px;background:#ffffff;border:1px solid #94a3b8;color:#334155;white-space:nowrap}
      .status-tag.st-ok{border-color:#0f172a;color:#0f172a}
      .status-tag.st-low{border-color:#92400e;color:#92400e}
      .status-tag.st-out{border-color:#b91c1c;color:#b91c1c}
      .status-tag.st-muted{border-color:#cbd5e1;color:#64748b}

      .signatures{display:grid;grid-template-columns:${isCommercial ? '1fr 1fr 1fr' : '1fr 1fr'};gap:${isCommercial ? '14px' : '20px'};margin-top:18px;background:#ffffff}
      .sig-box{border:1px solid #475569;background:#ffffff;padding:7px 10px;height:68px;display:flex;flex-direction:column;justify-content:space-between}
      .sig-box.highlight{border:1.5px solid #0f172a;background:#f8fafc}
      .sig-title{font-size:8.2px;font-weight:700;text-transform:uppercase;letter-spacing:.4px;color:#0f172a}
      .sig-line{font-size:8px;color:#475569}

      .footer{margin-top:12px;padding-top:6px;border-top:1px solid #cbd5e1;font-size:8.5px;color:#475569;display:flex;justify-content:space-between;background:#ffffff}
      @media print{body{padding:0}}
    </style></head><body>
      <div class="doc-header">
        <div>
          ${companyName ? `<div class="company">${esc(companyName)}</div>` : ''}
          <div class="doc-title">${esc(docTitle)}</div>
          <div class="doc-sub">Point de vente : <b>${esc(locLabel)}</b> · Filtre : <b>${esc(filterLabel)}</b>${familyFilterLabel ? ` · Famille : <b>${esc(familyFilterLabel)}</b>` : ''}${search.trim() ? ` · Recherche : « ${esc(search.trim())} »` : ''}</div>
        </div>
        <div class="doc-meta">
          <div>Édité le <b>${esc(now)}</b></div>
          <div>Devise : <b>${esc(currency)}</b></div>
        </div>
      </div>

      <div class="kpi-grid">${summaryCards}</div>

      <table>
        <thead><tr>
          <th class="center" style="width:24px">#</th>
          <th style="min-width:140px">Désignation</th>
          <th style="width:68px">Réf.</th>
          <th class="right" style="width:48px">Poids U.</th>
          <th class="right" style="width:58px">Poids tot.</th>
          <th class="right" style="width:44px">Stock</th>
          ${!isCommercial ? '<th class="right" style="width:38px">Seuil</th>' : ''}
          <th class="right">Prix vente</th>
          ${specificPtHeaders}
          ${showFinancialCols ? '<th class="right">Prix achat</th>' : ''}
          ${showFinancialCols ? '<th class="right">Val. stock</th>' : ''}
          ${showCaPotentielCol ? '<th class="right">CA pot.</th>' : ''}
          ${showFinancialCols ? '<th class="right">Marge U.</th>' : ''}
          ${!isCommercial ? '<th class="center" style="width:54px">Statut</th>' : ''}
        </tr></thead>
        <tbody>
          ${rows || `<tr><td colspan="${totalCols}" class="center muted" style="padding:18px">Aucun article à afficher.</td></tr>`}
        </tbody>
        ${filtered.length > 0 ? `<tfoot>
          <tr>
            <td colspan="3" class="right">TOTAL (${filtered.length} réf.)</td>
            <td></td>
            <td class="num right">${totalFilteredWeight > 0 ? esc(fmtPdfWeight(totalFilteredWeight)) : '—'}</td>
            <td class="num right">${esc(fmtPdfNum(totalFilteredPieces, 2))}</td>
            ${!isCommercial ? '<td></td>' : ''}
            <td></td>
            ${Array.from({ length: extraPtCols }).map(() => '<td></td>').join('')}
            ${showFinancialCols ? '<td></td>' : ''}
            ${showFinancialCols ? `<td class="num right">${renderMoney(totalFilteredStockVal)}</td>` : ''}
            ${showCaPotentielCol ? `<td class="num right">${renderMoney(totalFilteredCaPotentiel)}</td>` : ''}
            ${showFinancialCols ? `<td class="num right">${renderMoney(totalFilteredMarge)}</td>` : ''}
            ${!isCommercial ? '<td></td>' : ''}
          </tr>
        </tfoot>` : ''}
      </table>

      <div class="signatures doc-section">
        <div class="sig-box">
          <span class="sig-title">${isCommercial ? 'Établi par (Magasinier)' : 'Établi par (Magasinier / Gestionnaire)'}</span>
          <span class="sig-line">Nom, date et signature :</span>
        </div>
        ${isCommercial ? `<div class="sig-box highlight">
          <span class="sig-title">Signature du commercial</span>
          <span class="sig-line">Nom, date et signature :</span>
        </div>` : ''}
        <div class="sig-box">
          <span class="sig-title">${isCommercial ? 'Contrôlé par (Responsable)' : 'Contrôlé et validé par (Responsable)'}</span>
          <span class="sig-line">Nom, date et cachet :</span>
        </div>
      </div>

      <div class="footer">
        <span>${companyName ? `${esc(companyName)} — ` : ''}${esc(docTitle)} (${esc(locLabel)})</span>
        <span>Édité le ${esc(now)} · ${filtered.length} article${filtered.length > 1 ? 's' : ''} · Poids total : ${esc(fmtPdfWeight(totalFilteredWeight))}</span>
      </div>
    </body></html>`;
  }

  function handlePrintStock() {
    const html = buildStockHtml('standard');
    printInIframe(
      wrapDocument(html, {
        format: 'a4',
        title: 'État du stock',
        printOnly: true,
        extraStyle: '@page { size: A4 landscape; margin: 10mm 9mm 11mm 9mm; }',
      }),
    );
  }

  function getStockPdfPriceTypes() {
    if (!isViewingSpecificLocation) return [];
    return locationPriceTypes
      .filter(
        pt =>
          pt.location_id === selectedLocId ||
          filtered.some(p => (p.prices ?? []).some(pr => pr.price_type_id === pt.id && pr.price > 0)),
      )
      .map(pt => ({ id: pt.id, name: pt.name }));
  }

  async function handleExportStockPdf() {
    setExportingPdf(true);
    try {
      const locLabel = isViewingSpecificLocation ? selectedLocName : 'Toutes boutiques';
      const filterLabel = { all: 'Tous', low: 'Stock bas', out: 'Rupture', untracked: 'Non suivis' }[filter];
      const familyFilterLabel =
        familyFilter === 'all'
          ? null
          : familyFilter === '__none'
            ? 'Sans famille'
            : (familyMap.get(familyFilter)?.name ?? null);
      const filename = `etat_stock_${isViewingSpecificLocation ? selectedLocName.replace(/\s+/g, '_') : 'tous'}_${new Date().toISOString().slice(0, 10)}.pdf`;
      // Allow UI spinner to paint before running synchronous vector PDF generation
      await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
      exportStockReportPdf({
        mode: 'standard',
        products: filtered,
        familyMap,
        priceTypes: getStockPdfPriceTypes(),
        currency,
        companyName,
        locationLabel: locLabel,
        filterLabel,
        familyFilterLabel,
        searchQuery: search,
        showPurchasePrice: Boolean(showPurchasePrice),
        filename,
      });
    } finally {
      setExportingPdf(false);
    }
  }

  async function handleExportCommercialStockPdf() {
    setExportingComPdf(true);
    try {
      const locLabel = isViewingSpecificLocation ? selectedLocName : 'Toutes boutiques';
      const filterLabel = { all: 'Tous', low: 'Stock bas', out: 'Rupture', untracked: 'Non suivis' }[filter];
      const familyFilterLabel =
        familyFilter === 'all'
          ? null
          : familyFilter === '__none'
            ? 'Sans famille'
            : (familyMap.get(familyFilter)?.name ?? null);
      const filename = `etat_com_stock_${isViewingSpecificLocation ? selectedLocName.replace(/\s+/g, '_') : 'tous'}_${new Date().toISOString().slice(0, 10)}.pdf`;
      await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
      exportStockReportPdf({
        mode: 'commercial',
        products: filtered,
        familyMap,
        priceTypes: getStockPdfPriceTypes(),
        currency,
        companyName,
        locationLabel: locLabel,
        filterLabel,
        familyFilterLabel,
        searchQuery: search,
        showPurchasePrice: false,
        filename,
      });
    } finally {
      setExportingComPdf(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-lg font-bold text-gray-900">
            {readOnly ? 'Consultation des stocks' : 'Gestion des stocks'}
          </h1>
          <p className="text-sm text-gray-400">
            {readOnly ? 'Niveaux de stock de tous les points de vente' : 'Suivi des niveaux et mouvements de stock'}
          </p>
        </div>
        {canEdit && (
          <div className="flex gap-2">
            <button onClick={() => openModal('ajustement')} className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-gray-100 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-200 transition">
              <SlidersHorizontal className="h-4 w-4" /> Inventaire
            </button>
            <button onClick={() => openModal('sortie')} className="flex items-center gap-1.5 rounded-lg border border-red-800/60 bg-red-950/30 px-3 py-2 text-sm font-medium text-red-400 hover:bg-red-950/60 transition">
              <ArrowDownCircle className="h-4 w-4" /> Sortie
            </button>
            <button onClick={() => openModal('entree')} className="flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-600 transition">
              <ArrowUpCircle className="h-4 w-4" /> Entrée
            </button>
          </div>
        )}
      </div>

      {/* Location selector */}
      {locations && locations.length > 0 && (
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <MapPin className="h-4 w-4" />
            <span>Point de vente :</span>
          </div>
          <select
            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-800 outline-none focus:border-blue-500 transition"
            value={selectedLocId}
            onChange={e => setSelectedLocId(e.target.value)}
          >
            <option value="all">Toutes les boutiques</option>
            {locations.map(l => {
              const count = locRefCountById.get(l.id);
              return (
                <option key={l.id} value={l.id}>{l.name}{count != null ? ` (${count})` : ''}</option>
              );
            })}
          </select>
          {isViewingOtherLocation && (
            <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-600 ring-1 ring-blue-200">
              Consultation (lecture seule)
            </span>
          )}
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: 'Valeur d\'achat', value: fmt(stats.stockValue), icon: Package, color: 'bg-blue-500/10 text-blue-500' },
          { label: 'CA potentiel', value: fmt(stats.caPotentiel), icon: TrendingUp, color: 'bg-emerald-500/10 text-emerald-600' },
          { label: 'Marge totale', value: fmt(stats.margeTotale), icon: Banknote, color: 'bg-amber-500/10 text-amber-600' },
          { label: 'Pièces en stock', value: new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(stats.totalPieces), icon: Package, color: 'bg-gray-100/40 text-gray-600' },
          { label: 'Poids total', value: `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(stats.totalWeight)} kg`, icon: Scale, color: 'bg-indigo-500/10 text-indigo-600' },
          { label: 'Stock bas', value: String(stats.low), icon: AlertTriangle, color: stats.low > 0 ? 'bg-amber-500/10 text-amber-500' : 'bg-gray-100/40 text-gray-400' },
          { label: 'Rupture de stock', value: String(stats.out), icon: AlertTriangle, color: stats.out > 0 ? 'bg-red-500/10 text-red-500' : 'bg-gray-100/40 text-gray-400' },
        ].map(({ label, value, icon: Icon, color }) => (
          <div key={label} className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">{label}</p>
              <div className={`flex h-7 w-7 items-center justify-center rounded-lg ${color}`}>
                <Icon className="h-4 w-4" />
              </div>
            </div>
            <p className="text-xl font-bold text-gray-900">{value}</p>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex gap-1 rounded-lg border border-gray-300 bg-gray-100 p-1 w-fit">
        {([['stock', `Niveaux de stock${isViewingOtherLocation ? ' — ' + selectedLocName : ''}`], ['movements', 'Mouvements']] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setActiveTab(key)}
            className={`rounded-md px-4 py-1.5 text-sm font-medium transition ${activeTab === key ? 'bg-gray-200 text-gray-900' : 'text-gray-500 hover:text-gray-800'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'stock' && (
        <>
          {/* Filter chips + search */}
          <div className="flex items-center gap-2 flex-wrap">
            {([['all', 'Tous'], ['low', 'Stock bas'], ['out', 'Rupture'], ['untracked', 'Non suivis']] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setFilter(key)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ring-1 ${
                  filter === key
                    ? 'bg-blue-600 text-white ring-blue-600'
                    : 'bg-gray-100 text-gray-500 ring-gray-200 hover:text-gray-800'
                }`}
              >
                {label}
              </button>
            ))}
            {(familyOptions.length > 0 || unassignedActiveCount > 0) && (
              <select
                value={familyFilter}
                onChange={e => setFamilyFilter(e.target.value)}
                className="rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-semibold text-gray-700 outline-none focus:border-blue-500 transition max-w-[220px]"
                aria-label="Filtrer par famille"
              >
                <option value="all">Toutes les familles</option>
                {familyOptions.map(f => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.count})
                  </option>
                ))}
                {unassignedActiveCount > 0 && (
                  <option value="__none">Sans famille ({unassignedActiveCount})</option>
                )}
              </select>
            )}
            <div className="ml-auto flex items-center gap-2 flex-wrap">
              <button
                onClick={() => void handleExportStockPdf()}
                disabled={crossLoading || filtered.length === 0 || exportingPdf || exportingComPdf}
                className="flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-100 transition disabled:opacity-50"
                title="Télécharger l'état du stock en PDF"
              >
                {exportingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" /> : <Download className="h-3.5 w-3.5 text-blue-600" />}
                État PDF
              </button>
              <button
                onClick={() => void handleExportCommercialStockPdf()}
                disabled={crossLoading || filtered.length === 0 || exportingComPdf || exportingPdf}
                className="flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-100 transition disabled:opacity-50"
                title="Télécharger l'état commercial du stock en PDF (sans seuil, prix d'achat, valeur stock, marge unitaire ni statut)"
              >
                {exportingComPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" /> : <Download className="h-3.5 w-3.5 text-emerald-600" />}
                État com PDF
              </button>
              <button
                onClick={handlePrintStock}
                disabled={crossLoading || filtered.length === 0}
                className="flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-100 transition disabled:opacity-50"
                title="Imprimer l'état du stock"
              >
                <Printer className="h-3.5 w-3.5" />
                Imprimer
              </button>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400" />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Article, réf., code-barres, famille…"
                  className="w-44 rounded-full border border-gray-200 bg-white py-1.5 pl-8 pr-3 text-xs text-gray-800 outline-none focus:border-blue-500 transition sm:w-56"
                />
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-gray-200">
            {crossLoading ? (
              <div className="py-14 text-center text-sm text-gray-400 animate-pulse">Chargement du stock de {selectedLocName}…</div>
            ) : filtered.length === 0 ? (
              <div className="py-14 text-center text-sm text-gray-400">Aucun article dans cette catégorie.</div>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full min-w-[740px] text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    {['Article', 'Famille', 'Poids U.', 'Poids total', 'Référence', 'Stock actuel', 'Seuil alerte', 'Prix vente', ...(showPurchasePrice ? ['Prix achat', 'Valeur stock', 'CA potentiel', 'Marge'] : []), 'État', ''].map((h, idx) => (
                      <th key={h || `col-${idx}`} className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-400 first:pl-5">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {pagedFiltered.map(p => {
                    const isOut = p.track_stock && p.stock_quantity <= 0;
                    const isLow = p.track_stock && p.stock_quantity > 0 && p.stock_quantity <= p.stock_min;
                    const unitWeight = p.weight != null && Number(p.weight) > 0 ? Number(p.weight) : 0;
                    const totalLineWeight = p.track_stock && p.stock_quantity > 0 && unitWeight > 0 ? p.stock_quantity * unitWeight : 0;
                    const stockVal = p.stock_quantity * p.purchase_price;
                    const caPotentiel = p.track_stock ? p.stock_quantity * p.price : 0;
                    const marge = p.price > 0 && p.purchase_price > 0 ? p.price - p.purchase_price : 0;
                    const margePct = p.price > 0 && p.purchase_price > 0 ? ((p.price - p.purchase_price) / p.price) * 100 : 0;
                    const famInfo = p.family_id ? familyMap.get(p.family_id) : undefined;
                    return (
                      <tr key={p.id} className="group bg-white hover:bg-gray-100/50">
                        <td className="px-4 py-3 pl-5">
                          <p className="font-semibold text-gray-800">{p.name}</p>
                          <p className="text-xs text-gray-400">{p.unit}</p>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {famInfo ? (
                            <span className="inline-flex items-center gap-1.5 text-xs text-gray-600">
                              <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: famInfo.color }} />
                              {famInfo.name}
                            </span>
                          ) : (
                            <span className="text-xs text-gray-300">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-gray-600 whitespace-nowrap">
                          {unitWeight > 0 ? `${fmtQty(unitWeight)} kg` : <span className="text-gray-300">—</span>}
                        </td>
                        <td className="px-4 py-3 tabular-nums font-medium text-indigo-700 whitespace-nowrap">
                          {totalLineWeight > 0 ? `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(totalLineWeight)} kg` : <span className="text-gray-300 font-normal">—</span>}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-500 tabular-nums">
                          {p.reference || <span className="text-gray-300">—</span>}
                        </td>
                        <td className={`px-4 py-3 tabular-nums font-bold ${isOut ? 'text-red-400' : isLow ? 'text-amber-400' : 'text-gray-900'}`}>
                          {p.track_stock ? (
                            fmtQty(p.stock_quantity)
                          ) : p.stock_quantity > 0 ? (
                            <span className="text-xs font-normal text-gray-400" title="Activez « Suivi de stock activé » sur la fiche article pour comptabiliser ce stock">
                              — ({fmtQty(p.stock_quantity)} non suivi)
                            </span>
                          ) : (
                            <span className="text-gray-300">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-gray-500">
                          {p.track_stock ? fmtQty(p.stock_min) : <span className="text-gray-300">—</span>}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-gray-700">
                          <div>{p.price > 0 ? fmt(p.price) : '—'}</div>
                          {(p.prices ?? []).length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {[...(p.prices ?? [])]
                                .filter(pr => pr.price > 0 && pr.price_type?.active !== false)
                                .sort((a, b) => (a.price_type?.sort_order ?? 0) - (b.price_type?.sort_order ?? 0))
                                .map(pr => {
                                  const locId = pr.location_id ?? pr.price_type?.location_id ?? null;
                                  const locLabel = !isViewingSpecificLocation && locId
                                    ? locationNameById.get(locId)
                                    : null;
                                  return (
                                    <span
                                      key={pr.id}
                                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium border border-gray-200 bg-gray-50 text-gray-600"
                                    >
                                      {locLabel ? `${locLabel} · ` : ''}{pr.price_type?.name}: {fmt(pr.price)}
                                    </span>
                                  );
                                })}
                            </div>
                          )}
                        </td>
                        {showPurchasePrice && (
                          <td className="px-4 py-3 tabular-nums text-gray-700">
                            {p.purchase_price > 0 ? fmt(p.purchase_price) : '—'}
                          </td>
                        )}
                        {showPurchasePrice && (
                          <td className="px-4 py-3 tabular-nums font-semibold text-gray-800">
                            {p.track_stock && p.purchase_price > 0 ? fmt(stockVal) : '—'}
                          </td>
                        )}
                        {showPurchasePrice && (
                          <td className="px-4 py-3 tabular-nums text-gray-700">
                            {p.track_stock && p.price > 0 ? fmt(caPotentiel) : '—'}
                          </td>
                        )}
                        {showPurchasePrice && (
                          <td className="px-4 py-3 tabular-nums text-gray-700">
                            {marge > 0 ? (
                              <span className="text-emerald-600">{fmt(marge)} <span className="text-xs text-gray-400">({margePct.toFixed(0)}%)</span></span>
                            ) : '—'}
                          </td>
                        )}
                        <td className="px-4 py-3">
                          {!p.track_stock ? (
                            <span className="text-xs text-gray-300">Non suivi</span>
                          ) : isOut ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2.5 py-0.5 text-xs font-semibold text-red-400 ring-1 ring-red-500/30">
                              <AlertTriangle className="h-3 w-3" /> Rupture
                            </span>
                          ) : isLow ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-semibold text-amber-400 ring-1 ring-amber-500/30">
                              <AlertTriangle className="h-3 w-3" /> Stock bas
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-400 ring-1 ring-emerald-500/30">
                              OK
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 pr-4">
                          {canEdit && (
                            <div className="flex gap-1 opacity-0 transition group-hover:opacity-100">
                              <button onClick={() => openModal('entree', p.id)} className="rounded p-1 text-gray-400 hover:bg-emerald-950/60 hover:text-emerald-400" title="Entrée">
                                <TrendingUp className="h-4 w-4" />
                              </button>
                              <button onClick={() => openModal('sortie', p.id)} className="rounded p-1 text-gray-400 hover:bg-red-950/60 hover:text-red-400" title="Sortie">
                                <TrendingDown className="h-4 w-4" />
                              </button>
                              <button onClick={() => openModal('ajustement', p.id)} className="rounded p-1 text-gray-400 hover:bg-amber-950/60 hover:text-amber-400" title="Inventaire">
                                <SlidersHorizontal className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            )}
          </div>

          {!crossLoading && filtered.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-xs text-gray-600">
              <div className="flex items-center gap-2">
                  <span>
                    Affichage{' '}
                    <b>{pageSize > 0 ? `${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filtered.length)}` : `1–${filtered.length}`}</b>
                    {' '}sur <b>{filtered.length}</b> article{filtered.length > 1 ? 's' : ''}
                  </span>
                  {filteredTotalWeight > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700 ring-1 ring-indigo-200 tabular-nums">
                      Poids total : {new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(filteredTotalWeight)} kg
                    </span>
                  )}
                <select
                  value={pageSize}
                  onChange={e => setPageSize(Number(e.target.value))}
                  className="rounded-md border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-700 outline-none focus:border-blue-500"
                  aria-label="Articles par page"
                >
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                  <option value={250}>250 / page</option>
                  <option value={0}>Tous</option>
                </select>
              </div>
              {pageSize > 0 && totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    disabled={safePage <= 1}
                    className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Précédent
                  </button>
                  <span className="px-2 tabular-nums">
                    Page <b>{safePage}</b> / {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                    disabled={safePage >= totalPages}
                    className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                  >
                    Suivant <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {activeTab === 'movements' && !isViewingOtherLocation && (
        <div className="overflow-hidden rounded-xl border border-gray-200">
          {movementsLoading ? (
            <div className="py-14 text-center text-sm text-gray-400 animate-pulse">Chargement…</div>
          ) : movements.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-sm text-gray-400">
              <History className="mb-2 h-8 w-8 opacity-30" />
              Aucun mouvement enregistré.
            </div>
          ) : (
            <>
              {/* Mobile: card layout */}
              <div className="divide-y divide-gray-100 lg:hidden">
                {movements.map(m => (
                  <div key={m.id} className="bg-white p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-gray-800 text-sm">{m.product?.name ?? '—'}</span>
                      <span className={`text-xs font-bold ${TYPE_COLORS[m.type]}`}>{MOVEMENT_LABELS[m.type]}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-gray-400">{new Date(m.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span>
                      <span className={`tabular-nums font-bold ${m.type === 'entree' ? 'text-emerald-500' : m.type === 'sortie' || m.type === 'vente' ? 'text-red-500' : 'text-amber-500'}`}>
                        {m.type === 'entree' ? '+' : m.type === 'sortie' || m.type === 'vente' ? '−' : '='}{fmtQty(m.quantity)} {m.product?.unit}
                      </span>
                    </div>
                    {m.stock_after != null && (
                      <div className="text-xs text-gray-500">
                        Stock final : <span className="font-semibold text-gray-800">{fmtQty(m.stock_after)} {m.product?.unit}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
                      {m.unit_cost > 0 && <span>Coût U.: <span className="font-semibold text-gray-700">{fmt(m.unit_cost)}</span></span>}
                      {m.reference && <span>Réf: <span className="text-gray-700">{m.reference}</span></span>}
                      {m.notes && <span>Notes: <span className="text-gray-700">{m.notes}</span></span>}
                    </div>
                  </div>
                ))}
              </div>
              {/* Desktop: table with horizontal scroll */}
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full min-w-[900px] text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50">
                      {['Date', 'Article', 'Type', 'Quantité', 'Stock final', 'Coût U.', 'Référence', 'Notes'].map(h => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-gray-500 first:pl-5">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {movements.map(m => (
                      <tr key={m.id} className="bg-white hover:bg-gray-100/40">
                        <td className="px-4 py-3 pl-5 text-xs text-gray-500">
                          {new Date(m.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
                        </td>
                        <td className="px-4 py-3 font-semibold text-gray-800">{m.product?.name ?? '—'}</td>
                        <td className={`px-4 py-3 text-xs font-bold ${TYPE_COLORS[m.type]}`}>
                          {MOVEMENT_LABELS[m.type]}
                        </td>
                        <td className="px-4 py-3 tabular-nums font-semibold">
                          <span className={m.type === 'entree' ? 'text-emerald-500' : m.type === 'sortie' || m.type === 'vente' ? 'text-red-500' : 'text-amber-500'}>
                            {m.type === 'entree' ? '+' : m.type === 'sortie' || m.type === 'vente' ? '−' : '='}{fmtQty(m.quantity)} {m.product?.unit}
                          </span>
                        </td>
                        <td className="px-4 py-3 tabular-nums font-semibold text-gray-800">
                          {m.stock_after != null ? `${fmtQty(m.stock_after)} ${m.product?.unit ?? ''}` : '—'}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-gray-600">
                          {m.unit_cost > 0 ? fmt(m.unit_cost) : '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-500">{m.reference || '—'}</td>
                        <td className="px-4 py-3 text-xs text-gray-500">{m.notes || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'movements' && isViewingOtherLocation && (
        <div className="overflow-hidden rounded-xl border border-gray-200">
          {crossMovLoading ? (
            <div className="py-14 text-center text-sm text-gray-400 animate-pulse">Chargement des mouvements de {selectedLocName}…</div>
          ) : crossMovements.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-sm text-gray-400">
              <History className="mb-2 h-8 w-8 opacity-30" />
              Aucun mouvement enregistré pour {selectedLocName}.
            </div>
          ) : (
            <>
              {/* Mobile: card layout */}
              <div className="divide-y divide-gray-100 lg:hidden">
                {crossMovements.map(m => (
                  <div key={m.id} className="bg-white p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-gray-800 text-sm">{m.product?.name ?? '—'}</span>
                      <span className={`text-xs font-bold ${TYPE_COLORS[m.type]}`}>{MOVEMENT_LABELS[m.type]}</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-gray-400">{new Date(m.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span>
                      <span className={`tabular-nums font-bold ${m.type === 'entree' ? 'text-emerald-500' : m.type === 'sortie' || m.type === 'vente' ? 'text-red-500' : 'text-amber-500'}`}>
                        {m.type === 'entree' ? '+' : m.type === 'sortie' || m.type === 'vente' ? '−' : '='}{fmtQty(m.quantity)} {m.product?.unit}
                      </span>
                    </div>
                    {m.stock_after != null && (
                      <div className="text-xs text-gray-500">
                        Stock final : <span className="font-semibold text-gray-800">{fmtQty(m.stock_after)} {m.product?.unit}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
                      {m.unit_cost > 0 && <span>Coût U.: <span className="font-semibold text-gray-700">{fmt(m.unit_cost)}</span></span>}
                      {m.reference && <span>Réf: <span className="text-gray-700">{m.reference}</span></span>}
                      {m.notes && <span>Notes: <span className="text-gray-700">{m.notes}</span></span>}
                    </div>
                  </div>
                ))}
              </div>
              {/* Desktop: table with horizontal scroll */}
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full min-w-[900px] text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50">
                      {['Date', 'Article', 'Type', 'Quantité', 'Stock final', 'Coût U.', 'Référence', 'Notes'].map(h => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-gray-500 first:pl-5">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {crossMovements.map(m => (
                      <tr key={m.id} className="bg-white hover:bg-gray-100/40">
                        <td className="px-4 py-3 pl-5 text-xs text-gray-500">
                          {new Date(m.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
                        </td>
                        <td className="px-4 py-3 font-semibold text-gray-800">{m.product?.name ?? '—'}</td>
                        <td className={`px-4 py-3 text-xs font-bold ${TYPE_COLORS[m.type]}`}>
                          {MOVEMENT_LABELS[m.type]}
                        </td>
                        <td className="px-4 py-3 tabular-nums font-semibold">
                          <span className={m.type === 'entree' ? 'text-emerald-500' : m.type === 'sortie' || m.type === 'vente' ? 'text-red-500' : 'text-amber-500'}>
                            {m.type === 'entree' ? '+' : m.type === 'sortie' || m.type === 'vente' ? '−' : '='}{fmtQty(m.quantity)} {m.product?.unit}
                          </span>
                        </td>
                        <td className="px-4 py-3 tabular-nums font-semibold text-gray-800">
                          {m.stock_after != null ? `${fmtQty(m.stock_after)} ${m.product?.unit ?? ''}` : '—'}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-gray-600">
                          {m.unit_cost > 0 ? fmt(m.unit_cost) : '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-500">{m.reference || '—'}</td>
                        <td className="px-4 py-3 text-xs text-gray-500">{m.notes || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {modalType && (
        <Modal
          title={modalType === 'entree' ? 'Entrée de stock' : modalType === 'sortie' ? 'Sortie de stock' : 'Inventaire'}
          onClose={() => setModalType(null)}
        >
          <MovementForm
            products={trackedProducts.length > 0 ? trackedProducts : products.filter(p => p.active)}
            type={modalType}
            preselectedId={preselectedId}
            onSubmit={handleMovement}
            onClose={() => setModalType(null)}
          />
        </Modal>
      )}
    </div>
  );
}
