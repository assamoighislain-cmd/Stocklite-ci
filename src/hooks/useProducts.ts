import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase, ensureValidSession } from '../lib/supabase';
import { isAppOnline } from '../lib/offlineMode';
import type { Product, ProductSupplier } from '../types';
import { translateError } from '../lib/translateError';
import { cacheProducts, getCachedProducts, cacheProductLocally, removeCachedProduct, queueOp, broadcastTabSync } from '../lib/offlineDb';
import { enrichPriceTypeWithLocation, isPriceTypeForLocation } from '../lib/priceTypeLocations';

const FAMILY_COLORS = [
  '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6',
  '#3b82f6', '#8b5cf6', '#ec4899', '#6b7280', '#0ea5e9',
];

const LOCAL_WEIGHTS_KEY = 'stocklite_product_weights';
const LOCAL_BARCODES_KEY = 'stocklite_product_barcodes';

function getLocalWeights(): Record<string, number | null> {
  try {
    const raw = localStorage.getItem(LOCAL_WEIGHTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function setLocalWeight(productId: string, weight: number | null | undefined) {
  try {
    const map = getLocalWeights();
    if (weight == null || weight <= 0) {
      delete map[productId];
    } else {
      map[productId] = weight;
    }
    localStorage.setItem(LOCAL_WEIGHTS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function getLocalBarcodes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LOCAL_BARCODES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function setLocalBarcode(productId: string, barcode: string | null | undefined) {
  try {
    const map = getLocalBarcodes();
    const trimmed = barcode?.trim() ?? '';
    if (!trimmed) {
      delete map[productId];
    } else {
      map[productId] = trimmed;
    }
    localStorage.setItem(LOCAL_BARCODES_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function resolveProductBarcode(p: Product, localBarcodes: Record<string, string>): string | null {
  if (Object.prototype.hasOwnProperty.call(p, 'barcode') && p.barcode !== undefined) {
    const dbVal = p.barcode != null ? String(p.barcode).trim() : '';
    return dbVal || null;
  }
  return localBarcodes[p.id] ?? null;
}

function isMissingProductColError(msg: string, col: 'weight' | 'barcode'): boolean {
  const lower = msg.toLowerCase();
  return lower.includes(col) && (lower.includes('column') || lower.includes('schema cache'));
}

export function useProducts(locationId?: string | null, tenantId?: string | null) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const fetchSeqRef = useRef(0);

  const fetch = useCallback(async () => {
    const seq = ++fetchSeqRef.current;

    if (!isAppOnline()) {
      const cached = await getCachedProducts<Product>();
      if (seq === fetchSeqRef.current) {
        setProducts(cached);
        setLoading(false);
      }
      return;
    }

    try {
      const localWeights = getLocalWeights();
      const localBarcodes = getLocalBarcodes();

      // Load families & price_types maps for enrichment
      let famsQ = supabase.from('product_families').select('*');
      let ptsQ = supabase.from('price_types').select('*').order('sort_order');
      if (tenantId) {
        famsQ = famsQ.eq('tenant_id', tenantId);
        ptsQ = ptsQ.eq('tenant_id', tenantId);
      }
      const [famsRes, ptsRes] = await Promise.all([famsQ, ptsQ]);
      if (famsRes.error) throw famsRes.error;
      const famsData = famsRes.data;
      const ptsData = ptsRes.data;
      const famMap = new Map<string, import('../types').ProductFamily>();
      for (const f of (famsData ?? []) as import('../types').ProductFamily[]) {
        famMap.set(f.id, f);
      }
      const ptMap = new Map<string, import('../types').PriceType>();
      for (const rawPt of (ptsData ?? []) as import('../types').PriceType[]) {
        const normName = (rawPt.name ?? '').trim().toLowerCase();
        if (normName === 'prix mini' || normName === 'prix maxi') continue;
        const pt = enrichPriceTypeWithLocation(rawPt);
        ptMap.set(pt.id, pt);
      }

      if (locationId) {
        const PAGE = 1000;
        const fetchAllProductsPaged = async (): Promise<Product[]> => {
          const rows: Product[] = [];
          let from = 0;
          while (true) {
            let prodQ = supabase.from('products').select('*').order('name');
            if (tenantId) prodQ = prodQ.eq('tenant_id', tenantId);
            const res = await prodQ.range(from, from + PAGE - 1);
            if (res.error) throw res.error;
            rows.push(...(res.data as Product[]));
            if (res.data.length < PAGE) break;
            from += PAGE;
          }
          return rows;
        };

        const fetchAllLocStockPaged = async () => {
          const map = new Map<string, { stock_quantity: number; stock_min: number; price: number | null }>();
          let lsFrom = 0;
          while (true) {
            const lsRes = await supabase
              .from('location_stock')
              .select('product_id, stock_quantity, stock_min, price')
              .eq('location_id', locationId)
              .range(lsFrom, lsFrom + PAGE - 1);
            if (lsRes.error) throw lsRes.error;
            for (const row of (lsRes.data ?? []) as Record<string, unknown>[]) {
              map.set(row.product_id as string, {
                stock_quantity: row.stock_quantity as number,
                stock_min: row.stock_min as number,
                price: row.price as number | null,
              });
            }
            if ((lsRes.data ?? []).length < PAGE) break;
            lsFrom += PAGE;
          }
          return map;
        };

        const fetchAllSuppliersPaged = async () => {
          const map = new Map<string, ProductSupplier[]>();
          let psFrom = 0;
          while (true) {
            const { data: psPage } = await supabase.from('product_suppliers')
              .select('product_id, supplier_id, is_default, supply_price, supply_unit, supplier:id(name, phone, email)')
              .order('is_default', { ascending: false })
              .range(psFrom, psFrom + PAGE - 1);
            if (!psPage || psPage.length === 0) break;
            for (const ps of psPage as Record<string, unknown>[]) {
              const pid = ps.product_id as string;
              if (!map.has(pid)) map.set(pid, []);
              const supplier = ps.supplier as { id: string; name: string; phone: string; email: string } | null;
              map.get(pid)!.push({
                product_id: pid,
                supplier_id: ps.supplier_id as string,
                is_default: ps.is_default as boolean,
                supply_price: ps.supply_price != null ? Number(ps.supply_price) : null,
                supply_unit: (ps.supply_unit as string | null) ?? null,
                supplier: supplier ? { id: supplier.id, name: supplier.name, phone: supplier.phone, email: supplier.email } : undefined,
              });
            }
            if (psPage.length < PAGE) break;
            psFrom += PAGE;
          }
          return map;
        };

        const fetchAllLocPricesPaged = async () => {
          const map = new Map<string, Map<string, number>>();
          let lpFrom = 0;
          while (true) {
            const { data: lpptData, error: lpErr } = await supabase
              .from('location_product_price_types')
              .select('product_id, location_id, price_type_id, price')
              .eq('location_id', locationId)
              .range(lpFrom, lpFrom + PAGE - 1);
            if (lpErr || !lpptData || lpptData.length === 0) break;
            for (const lp of lpptData as Record<string, unknown>[]) {
              const pid = lp.product_id as string;
              let inner = map.get(pid);
              if (!inner) { inner = new Map(); map.set(pid, inner); }
              inner.set(lp.price_type_id as string, Number(lp.price));
            }
            if (lpptData.length < PAGE) break;
            lpFrom += PAGE;
          }
          return map;
        };

        const [rawProducts, lsMap, psMap, locPriceMap] = await Promise.all([
          fetchAllProductsPaged(),
          fetchAllLocStockPaged(),
          fetchAllSuppliersPaged(),
          fetchAllLocPricesPaged(),
        ]);

        let allProducts = rawProducts
          .filter(p => lsMap.has(p.id))
          .map(p => {
            const ls = lsMap.get(p.id)!;
            return {
              ...p,
              family: p.family_id ? famMap.get(p.family_id) : p.family,
              barcode: resolveProductBarcode(p, localBarcodes),
              weight: p.weight != null ? Number(p.weight) : (localWeights[p.id] ?? null),
              stock_quantity: ls.stock_quantity,
              stock_min: ls.stock_min,
              price: ls.price != null && Number(ls.price) > 0 ? ls.price : p.price,
            };
          });

        // Legacy global price_types fallback ONLY for products without explicit location price rows
        const missingLocPriceIds = allProducts.filter(p => !locPriceMap.has(p.id)).map(p => p.id);
        const globalPriceMap = new Map<string, Map<string, number>>();
        const CHUNK = 400;
        const chunks: string[][] = [];
        for (let i = 0; i < missingLocPriceIds.length; i += CHUNK) {
          chunks.push(missingLocPriceIds.slice(i, i + CHUNK));
        }
        const CONCURRENCY = 4;
        for (let i = 0; i < chunks.length; i += CONCURRENCY) {
          const batch = chunks.slice(i, i + CONCURRENCY);
          const results = await Promise.all(
            batch.map(chunkIds =>
              supabase
                .from('product_price_types')
                .select('product_id, price_type_id, price')
                .in('product_id', chunkIds),
            ),
          );
          for (const { data: pptPage } of results) {
            for (const pt of (pptPage ?? []) as Record<string, unknown>[]) {
              let inner = globalPriceMap.get(pt.product_id as string);
              if (!inner) { inner = new Map(); globalPriceMap.set(pt.product_id as string, inner); }
              inner.set(pt.price_type_id as string, Number(pt.price));
            }
          }
        }

        allProducts = allProducts.map(p => {
          const lpMap = locPriceMap.get(p.id);
          const hasExplicitLocRows = lpMap != null;
          const gptMap = !hasExplicitLocRows ? globalPriceMap.get(p.id) : undefined;
          const allPtIds = new Set<string>([
            ...(gptMap ? gptMap.keys() : []),
            ...(lpMap ? lpMap.keys() : []),
          ]);
          const prices: import('../types').ProductPriceType[] = [];
          for (const ptId of allPtIds) {
            const ptObj = ptMap.get(ptId);
            if (!ptObj || !isPriceTypeForLocation(ptObj, locationId)) continue;
            const lpPrice = lpMap?.get(ptId);
            const gptPrice = gptMap?.get(ptId);
            const finalPrice = lpPrice != null ? lpPrice : (gptPrice ?? 0);
            if (finalPrice <= 0) continue;
            prices.push({
              id: `${p.id}_${locationId}_${ptId}`,
              product_id: p.id,
              location_id: locationId,
              price_type_id: ptId,
              price_type: ptObj,
              price: finalPrice,
              created_at: '',
            });
          }
          prices.sort((a, b) => (a.price_type?.sort_order ?? 0) - (b.price_type?.sort_order ?? 0));
          return {
            ...p,
            suppliers: psMap.get(p.id) ?? [],
            prices,
          };
        });

        allProducts.sort((a, b) => a.name.localeCompare(b.name));
        if (seq !== fetchSeqRef.current) return;
        setProducts(allProducts);
        await cacheProducts(allProducts);
        setLoading(false);
        return;
      }

      // No location selected — load full tenant catalog (parallelized)
      const pageSize = 1000;
      const fetchAllProductsNoLoc = async (): Promise<Product[] | null> => {
        const rows: Product[] = [];
        let from = 0;
        while (true) {
          let prodQ = supabase.from('products').select('*').order('name');
          if (tenantId) prodQ = prodQ.eq('tenant_id', tenantId);
          const res = await prodQ.range(from, from + pageSize - 1);
          if (res.error) return null;
          rows.push(...(res.data as Product[]));
          if (res.data.length < pageSize) break;
          from += pageSize;
        }
        return rows;
      };

      const fetchAllSuppliersNoLoc = async () => {
        const map = new Map<string, ProductSupplier[]>();
        let psFrom = 0;
        while (true) {
          const { data: psPage } = await supabase.from('product_suppliers')
            .select('product_id, supplier_id, is_default, supply_price, supply_unit, supplier:id(name, phone, email)')
            .order('is_default', { ascending: false })
            .range(psFrom, psFrom + pageSize - 1);
          if (!psPage || psPage.length === 0) break;
          for (const ps of psPage as Record<string, unknown>[]) {
            const pid = ps.product_id as string;
            if (!map.has(pid)) map.set(pid, []);
            const supplier = ps.supplier as { id: string; name: string; phone: string; email: string } | null;
            map.get(pid)!.push({
              product_id: pid,
              supplier_id: ps.supplier_id as string,
              is_default: ps.is_default as boolean,
              supply_price: ps.supply_price != null ? Number(ps.supply_price) : null,
              supply_unit: (ps.supply_unit as string | null) ?? null,
              supplier: supplier ? { id: supplier.id, name: supplier.name, phone: supplier.phone, email: supplier.email } : undefined,
            });
          }
          if (psPage.length < pageSize) break;
          psFrom += pageSize;
        }
        return map;
      };

      const [rawProductsNoLoc, psMap] = await Promise.all([
        fetchAllProductsNoLoc(),
        fetchAllSuppliersNoLoc(),
      ]);

      if (!rawProductsNoLoc) {
        const cached = await getCachedProducts<Product>();
        if (seq === fetchSeqRef.current) {
          setProducts(cached);
          setLoading(false);
        }
        return;
      }

      let allProducts = rawProductsNoLoc;
      const prodIds = allProducts.map(p => p.id);
      const CHUNK = 400;
      const chunks: string[][] = [];
      for (let i = 0; i < prodIds.length; i += CHUNK) {
        chunks.push(prodIds.slice(i, i + CHUNK));
      }

      const allLocPriceMap = new Map<string, { location_id: string; price_type_id: string; price: number }[]>();
      const globalPriceMap = new Map<string, Map<string, number>>();
      const CONCURRENCY = 4;
      for (let i = 0; i < chunks.length; i += CONCURRENCY) {
        const batch = chunks.slice(i, i + CONCURRENCY);
        const [lpResults, pptResults] = await Promise.all([
          Promise.all(
            batch.map(chunkIds =>
              supabase
                .from('location_product_price_types')
                .select('product_id, location_id, price_type_id, price')
                .in('product_id', chunkIds),
            ),
          ),
          Promise.all(
            batch.map(chunkIds =>
              supabase
                .from('product_price_types')
                .select('product_id, price_type_id, price')
                .in('product_id', chunkIds),
            ),
          ),
        ]);
        for (const { data: lpPage } of lpResults) {
          for (const lp of (lpPage ?? []) as Record<string, unknown>[]) {
            const pid = lp.product_id as string;
            if (!allLocPriceMap.has(pid)) allLocPriceMap.set(pid, []);
            allLocPriceMap.get(pid)!.push({
              location_id: lp.location_id as string,
              price_type_id: lp.price_type_id as string,
              price: Number(lp.price),
            });
          }
        }
        for (const { data: pptPage } of pptResults) {
          for (const pt of (pptPage ?? []) as Record<string, unknown>[]) {
            let inner = globalPriceMap.get(pt.product_id as string);
            if (!inner) { inner = new Map(); globalPriceMap.set(pt.product_id as string, inner); }
            inner.set(pt.price_type_id as string, Number(pt.price));
          }
        }
      }

      allProducts = allProducts.map(p => {
        const locEntries = allLocPriceMap.get(p.id);
        const gptMap = globalPriceMap.get(p.id);
        const prices: import('../types').ProductPriceType[] = [];
        const coveredLocations = new Set<string>();

        if (locEntries && locEntries.length > 0) {
          for (const entry of locEntries) {
            coveredLocations.add(entry.location_id);
            const ptObj = ptMap.get(entry.price_type_id);
            if (!ptObj || entry.price <= 0 || !isPriceTypeForLocation(ptObj, entry.location_id)) continue;
            prices.push({
              id: `${p.id}_${entry.location_id}_${entry.price_type_id}`,
              product_id: p.id,
              location_id: entry.location_id,
              price_type_id: entry.price_type_id,
              price_type: ptObj,
              price: entry.price,
              created_at: '',
            });
          }
        }

        if (gptMap) {
          for (const [ptId, ptPrice] of gptMap) {
            const ptObj = ptMap.get(ptId);
            if (!ptObj || ptPrice <= 0) continue;
            // Include global fallback when product has no per-location entries at all,
            // or when the price type is tied to a specific location that has no per-location entries yet
            const shouldIncludeGlobal =
              !locEntries ||
              locEntries.length === 0 ||
              (ptObj.location_id != null && !coveredLocations.has(ptObj.location_id));
            if (!shouldIncludeGlobal) continue;
            prices.push({
              id: `${p.id}_${ptId}`,
              product_id: p.id,
              location_id: ptObj.location_id ?? null,
              price_type_id: ptId,
              price_type: ptObj,
              price: ptPrice,
              created_at: '',
            });
          }
        }
        prices.sort((a, b) => (a.price_type?.sort_order ?? 0) - (b.price_type?.sort_order ?? 0));
        return {
          ...p,
          family: p.family_id ? famMap.get(p.family_id) : p.family,
          barcode: resolveProductBarcode(p, localBarcodes),
          weight: p.weight != null ? Number(p.weight) : (localWeights[p.id] ?? null),
          suppliers: psMap.get(p.id) ?? [],
          prices,
        };
      });

      if (seq !== fetchSeqRef.current) return;
      setProducts(allProducts);
      await cacheProducts(allProducts);
    } catch {
      const cached = await getCachedProducts<Product>();
      if (seq === fetchSeqRef.current) {
        setProducts(cached);
      }
    }
    if (seq === fetchSeqRef.current) {
      setLoading(false);
    }
  }, [locationId, tenantId]);

  useEffect(() => { void fetch(); }, [fetch]);

  /** Fast single-product refresh (1 parallel round-trip) to avoid reloading thousands of products after saving one item. */
  const refreshProduct = useCallback(async (productId: string): Promise<void> => {
    if (!isAppOnline()) return;
    try {
      const localWeights = getLocalWeights();
      const localBarcodes = getLocalBarcodes();

      const [prodRes, lsRes, psRes, lpRes, gptRes, famsRes, ptsRes] = await Promise.all([
        supabase.from('products').select('*').eq('id', productId).maybeSingle(),
        locationId
          ? supabase.from('location_stock').select('stock_quantity, stock_min, price').eq('product_id', productId).eq('location_id', locationId).maybeSingle()
          : Promise.resolve({ data: null }),
        supabase.from('product_suppliers')
          .select('product_id, supplier_id, is_default, supply_price, supply_unit, supplier:id(name, phone, email)')
          .eq('product_id', productId)
          .order('is_default', { ascending: false }),
        locationId
          ? supabase.from('location_product_price_types').select('product_id, location_id, price_type_id, price').eq('product_id', productId).eq('location_id', locationId)
          : supabase.from('location_product_price_types').select('product_id, location_id, price_type_id, price').eq('product_id', productId),
        supabase.from('product_price_types').select('product_id, price_type_id, price').eq('product_id', productId),
        tenantId
          ? supabase.from('product_families').select('*').eq('tenant_id', tenantId)
          : supabase.from('product_families').select('*'),
        tenantId
          ? supabase.from('price_types').select('*').eq('tenant_id', tenantId).order('sort_order')
          : supabase.from('price_types').select('*').order('sort_order'),
      ]);

      const raw = prodRes.data as Product | null;
      if (!raw) {
        await removeCachedProduct(productId).catch(() => {});
        setProducts(prev => prev.filter(p => p.id !== productId));
        return;
      }

      if (locationId && !lsRes.data) {
        await removeCachedProduct(productId).catch(() => {});
        setProducts(prev => prev.filter(p => p.id !== productId));
        return;
      }

      const famMap = new Map<string, import('../types').ProductFamily>();
      for (const f of (famsRes.data ?? []) as import('../types').ProductFamily[]) {
        famMap.set(f.id, f);
      }
      const ptMap = new Map<string, import('../types').PriceType>();
      for (const rawPt of (ptsRes.data ?? []) as import('../types').PriceType[]) {
        const normName = (rawPt.name ?? '').trim().toLowerCase();
        if (normName === 'prix mini' || normName === 'prix maxi') continue;
        const pt = enrichPriceTypeWithLocation(rawPt);
        ptMap.set(pt.id, pt);
      }

      const suppliersList: ProductSupplier[] = ((psRes.data ?? []) as Record<string, unknown>[]).map(ps => {
        const supplier = ps.supplier as { id: string; name: string; phone: string; email: string } | null;
        return {
          product_id: productId,
          supplier_id: ps.supplier_id as string,
          is_default: ps.is_default as boolean,
          supply_price: ps.supply_price != null ? Number(ps.supply_price) : null,
          supply_unit: (ps.supply_unit as string | null) ?? null,
          supplier: supplier ? { id: supplier.id, name: supplier.name, phone: supplier.phone, email: supplier.email } : undefined,
        };
      });

      const prices: import('../types').ProductPriceType[] = [];
      const lpRows = (lpRes.data ?? []) as { product_id: string; location_id: string; price_type_id: string; price: number }[];
      const gptRows = (gptRes.data ?? []) as { product_id: string; price_type_id: string; price: number }[];

      if (locationId) {
        const lpMap = new Map<string, number>();
        for (const r of lpRows) lpMap.set(r.price_type_id, Number(r.price));
        const hasExplicitLocRows = lpMap.size > 0;
        const gptMap = new Map<string, number>();
        if (!hasExplicitLocRows) {
          for (const r of gptRows) gptMap.set(r.price_type_id, Number(r.price));
        }
        const allPtIds = new Set<string>([...gptMap.keys(), ...lpMap.keys()]);
        for (const ptId of allPtIds) {
          const ptObj = ptMap.get(ptId);
          if (!ptObj || !isPriceTypeForLocation(ptObj, locationId)) continue;
          const finalPrice = lpMap.get(ptId) ?? gptMap.get(ptId) ?? 0;
          if (finalPrice <= 0) continue;
          prices.push({
            id: `${productId}_${locationId}_${ptId}`,
            product_id: productId,
            location_id: locationId,
            price_type_id: ptId,
            price_type: ptObj,
            price: finalPrice,
            created_at: '',
          });
        }
      } else {
        const coveredLocations = new Set<string>();
        for (const entry of lpRows) {
          coveredLocations.add(entry.location_id);
          const ptObj = ptMap.get(entry.price_type_id);
          const prVal = Number(entry.price);
          if (!ptObj || prVal <= 0 || !isPriceTypeForLocation(ptObj, entry.location_id)) continue;
          prices.push({
            id: `${productId}_${entry.location_id}_${entry.price_type_id}`,
            product_id: productId,
            location_id: entry.location_id,
            price_type_id: entry.price_type_id,
            price_type: ptObj,
            price: prVal,
            created_at: '',
          });
        }
        for (const entry of gptRows) {
          const ptObj = ptMap.get(entry.price_type_id);
          const prVal = Number(entry.price);
          if (!ptObj || prVal <= 0) continue;
          const shouldIncludeGlobal =
            lpRows.length === 0 ||
            (ptObj.location_id != null && !coveredLocations.has(ptObj.location_id));
          if (!shouldIncludeGlobal) continue;
          prices.push({
            id: `${productId}_${entry.price_type_id}`,
            product_id: productId,
            location_id: ptObj.location_id ?? null,
            price_type_id: entry.price_type_id,
            price_type: ptObj,
            price: prVal,
            created_at: '',
          });
        }
      }
      prices.sort((a, b) => (a.price_type?.sort_order ?? 0) - (b.price_type?.sort_order ?? 0));

      const lsData = lsRes.data as { stock_quantity: number; stock_min: number; price: number | null } | null;
      const updatedProd: Product = {
        ...raw,
        family: raw.family_id ? famMap.get(raw.family_id) : raw.family,
        barcode: resolveProductBarcode(raw, localBarcodes),
        weight: raw.weight != null ? Number(raw.weight) : (localWeights[raw.id] ?? null),
        stock_quantity: lsData ? lsData.stock_quantity : raw.stock_quantity,
        stock_min: lsData ? lsData.stock_min : raw.stock_min,
        price: lsData && lsData.price != null && Number(lsData.price) > 0 ? lsData.price : raw.price,
        suppliers: suppliersList,
        prices,
      };

      setProducts(prev => {
        const exists = prev.some(p => p.id === productId);
        const next = exists ? prev.map(p => (p.id === productId ? updatedProd : p)) : [...prev, updatedProd];
        return next.sort((a, b) => a.name.localeCompare(b.name));
      });
      await cacheProductLocally(updatedProd);
    } catch {
      // Fallback silently; caller can refetch if needed
    }
  }, [locationId, tenantId]);

  async function save(
    payload: Omit<Product, 'id' | 'created_at' | 'family' | 'prices' | 'suppliers'>,
    id?: string,
    options?: { skipRefetch?: boolean },
  ): Promise<string> {
    const { stock_quantity, stock_min, price, weight, barcode, ...globalPayload } = payload;
    const normalizedWeight = weight != null && !isNaN(Number(weight)) && Number(weight) > 0 ? Number(weight) : null;
    const normalizedBarcode = barcode != null && String(barcode).trim() !== '' ? String(barcode).trim() : null;
    const now = new Date().toISOString();
    const recordId = id ?? crypto.randomUUID();

    setLocalWeight(recordId, normalizedWeight);
    setLocalBarcode(recordId, normalizedBarcode);

    if (!globalPayload.reference) {
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const rand = crypto.randomUUID().slice(0, 8).toUpperCase();
      globalPayload.reference = `REF-${dateStr}-${rand}`;
    }

    const enqueueOfflineProduct = async () => {
      await queueOp({
        localId: recordId,
        op: 'product',
        createdAt: now,
        status: 'pending',
        locationId: locationId ?? null,
        payload: {
          ...globalPayload,
          barcode: normalizedBarcode,
          weight: normalizedWeight,
          _id: recordId,
          _isUpdate: !!id,
          _location_id: locationId ?? null,
          _stock_quantity: stock_quantity,
          _stock_min: stock_min,
          _price: price,
        },
      });
      const existingProd = products.find(p => p.id === recordId);
      const localProd: Product = {
        ...(existingProd ?? {}),
        ...globalPayload,
        id: recordId,
        barcode: normalizedBarcode,
        weight: normalizedWeight,
        price,
        stock_quantity,
        stock_min,
        created_at: existingProd?.created_at ?? now,
      } as Product;
      await cacheProductLocally(localProd);
      setProducts(prev => {
        const exists = prev.some(p => p.id === recordId);
        const next = exists ? prev.map(p => p.id === recordId ? localProd : p) : [...prev, localProd];
        return next.sort((a, b) => a.name.localeCompare(b.name));
      });
      broadcastTabSync({ type: 'data-mutated', domains: ['products'], timestamp: Date.now() });
      return recordId;
    };

    if (!isAppOnline()) {
      return enqueueOfflineProduct();
    }

    await ensureValidSession();
    const tenantField = tenantId ? { tenant_id: tenantId } : {};

    if (globalPayload.reference) {
      let refQ = supabase.from('products').select('id, name').eq('reference', globalPayload.reference);
      if (tenantId) refQ = refQ.eq('tenant_id', tenantId);
      if (id) refQ = refQ.neq('id', id);
      const { data: refMatch } = await refQ;
      if (refMatch && refMatch.length > 0) {
        let conflicting: typeof refMatch = [];
        if (locationId) {
          const { data: lsData } = await supabase.from('location_stock')
            .select('product_id').eq('location_id', locationId)
            .in('product_id', refMatch.map(p => p.id));
          const locProductIds = new Set((lsData ?? []).map(r => r.product_id));
          conflicting = refMatch.filter(p => locProductIds.has(p.id));
        } else {
          conflicting = refMatch;
        }
        if (conflicting.length > 0) {
          throw new Error(`La référence « ${globalPayload.reference} » est déjà utilisée par « ${conflicting[0].name} »`);
        }
      }
    }

    if (normalizedBarcode) {
      const localMatch = products.find(p => p.id !== id && (p.barcode ?? '').trim().toLowerCase() === normalizedBarcode.toLowerCase());
      if (localMatch) {
        throw new Error(`Le code-barres « ${normalizedBarcode} » est déjà utilisé par « ${localMatch.name} »`);
      }
      let bcQ = supabase.from('products').select('id, name').eq('barcode', normalizedBarcode);
      if (tenantId) bcQ = bcQ.eq('tenant_id', tenantId);
      if (id) bcQ = bcQ.neq('id', id);
      const { data: bcMatch, error: bcErr } = await bcQ;
      if (!bcErr && bcMatch && bcMatch.length > 0) {
        let conflicting: typeof bcMatch = [];
        if (locationId) {
          const { data: lsData } = await supabase.from('location_stock')
            .select('product_id').eq('location_id', locationId)
            .in('product_id', bcMatch.map(p => p.id));
          const locProductIds = new Set((lsData ?? []).map(r => r.product_id));
          conflicting = bcMatch.filter(p => locProductIds.has(p.id));
        } else {
          conflicting = bcMatch;
        }
        if (conflicting.length > 0) {
          throw new Error(`Le code-barres « ${normalizedBarcode} » est déjà utilisé par « ${conflicting[0].name} »`);
        }
      }
    }

    try {
      if (id) {
        const updateBody: Record<string, unknown> = {
          ...globalPayload,
          barcode: normalizedBarcode,
          weight: normalizedWeight,
          price,
          stock_quantity,
          stock_min,
          updated_at: now,
        };
        let error: { message: string } | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          const res = await supabase.from('products').update(updateBody).eq('id', id);
          error = res.error;
          if (!error) break;
          if ('barcode' in updateBody && isMissingProductColError(error.message, 'barcode')) {
            delete updateBody.barcode;
            continue;
          }
          if ('weight' in updateBody && isMissingProductColError(error.message, 'weight')) {
            delete updateBody.weight;
            continue;
          }
          break;
        }
        if (error) {
          if (/network|fetch|Failed to fetch|ERR_|Load failed/i.test(error.message)) return enqueueOfflineProduct();
          throw new Error(translateError(error.message));
        }

        if (locationId) {
          const { data: existingLs } = await supabase
            .from('location_stock')
            .select('id')
            .eq('product_id', id)
            .eq('location_id', locationId)
            .maybeSingle();
          const lsId = (existingLs?.id as string | undefined) ?? `${id}_${locationId}`;
          const { error: lsErr } = await supabase.from('location_stock').upsert({
            id: lsId, product_id: id, location_id: locationId,
            stock_quantity, stock_min, price, updated_at: now,
            ...tenantField,
          }, { onConflict: 'product_id,location_id' });
          if (lsErr) throw new Error(translateError(lsErr.message));
        }
      } else {
        const insertBody: Record<string, unknown> = {
          ...globalPayload,
          barcode: normalizedBarcode,
          weight: normalizedWeight,
          id: recordId,
          price,
          stock_quantity,
          stock_min,
          created_at: now,
          updated_at: now,
          ...tenantField,
        };
        let error: { message: string } | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          const res = await supabase.from('products').insert(insertBody);
          error = res.error;
          if (!error) break;
          if ('barcode' in insertBody && isMissingProductColError(error.message, 'barcode')) {
            delete insertBody.barcode;
            continue;
          }
          if ('weight' in insertBody && isMissingProductColError(error.message, 'weight')) {
            delete insertBody.weight;
            continue;
          }
          break;
        }
        if (error) {
          if (/network|fetch|Failed to fetch|ERR_|Load failed/i.test(error.message)) return enqueueOfflineProduct();
          throw new Error(translateError(error.message));
        }

        if (locationId) {
          const lsId = `${recordId}_${locationId}`;
          const { error: lsErr } = await supabase.from('location_stock').upsert({
            id: lsId, product_id: recordId, location_id: locationId,
            stock_quantity, stock_min, price, updated_at: now,
            ...tenantField,
          }, { onConflict: 'product_id,location_id' });
          if (lsErr) throw new Error(translateError(lsErr.message));
        }
      }
    } catch (err) {
      if (err instanceof TypeError) return enqueueOfflineProduct();
      throw err;
    }

    broadcastTabSync({ type: 'data-mutated', domains: ['products'], timestamp: Date.now() });
    if (!options?.skipRefetch) {
      await refreshProduct(recordId);
    }
    return recordId;
  }

  async function remove(id: string) {
    await ensureValidSession();
    const { error } = await supabase.from('products').delete().eq('id', id);
    if (error) throw new Error(translateError(error.message));
    setLocalWeight(id, null);
    setLocalBarcode(id, null);
    await removeCachedProduct(id).catch(() => {});
    setProducts(prev => prev.filter(p => p.id !== id));
    broadcastTabSync({ type: 'data-mutated', domains: ['products'], timestamp: Date.now() });
  }

  async function bulkImport(
    rows: { family: string; name: string; reference?: string; barcode?: string | null; weight?: number | null; stock: number; price: number; purchase_price: number; priceTypePrices?: Record<string, number> }[],
    targetLocationId?: string | null,
    onProgress?: (current: number, total: number) => void,
  ): Promise<{ created: number; updated: number; familiesCreated: number }> {
    if (!navigator.onLine) throw new Error('Import en masse impossible hors ligne — reconnectez-vous.');
    await ensureValidSession();
    const tenantField = tenantId ? { tenant_id: tenantId } : {};
    const now = new Date().toISOString();
    let famsQ = supabase.from('product_families').select('*');
    if (tenantId) famsQ = famsQ.eq('tenant_id', tenantId);
    const { data: existingFams } = await famsQ;
    const famByName = new Map((existingFams ?? []).map(f => [f.name.toLowerCase().trim(), f]));

    // 1. Pre-create all missing families in a single batch
    const newFamilies: Record<string, unknown>[] = [];
    for (const row of rows) {
      const famName = row.family.trim();
      if (!famName) continue;
      const key = famName.toLowerCase();
      if (!famByName.has(key)) {
        const id = crypto.randomUUID();
        const color = FAMILY_COLORS[famByName.size % FAMILY_COLORS.length];
        newFamilies.push({ id, name: famName, color, sort_order: famByName.size, created_at: now, updated_at: now, ...tenantField });
        famByName.set(key, { id, name: famName, color, sort_order: famByName.size });
      }
    }
    if (newFamilies.length > 0) {
      const { error } = await supabase.from('product_families').insert(newFamilies);
      if (error) throw new Error(translateError(error.message));
    }

    // 2. Build all product + location_stock rows
    const productRows: Record<string, unknown>[] = [];
    const stockRows: Record<string, unknown>[] = [];
    const priceTypeRows: Record<string, unknown>[] = [];
    const locPriceTypeRows: Record<string, unknown>[] = [];
    const productMeta: { productId: string; ptPrices: Record<string, number> }[] = [];

    for (const row of rows) {
      const name = row.name.trim();
      if (!name) continue;

      const famName = row.family.trim();
      const familyId = famName ? famByName.get(famName.toLowerCase())?.id ?? null : null;
      const price = row.price || 0;
      const purchasePrice = row.purchase_price || 0;
      const stock = row.stock || 0;
      const weight = row.weight != null && row.weight > 0 ? Number(row.weight) : null;
      const reference = row.reference?.trim() || '';
      const barcode = row.barcode?.trim() || null;
      const ptPrices = row.priceTypePrices ?? {};
      const productId = crypto.randomUUID();
      const trackStock = true;

      if (weight != null) setLocalWeight(productId, weight);
      if (barcode) setLocalBarcode(productId, barcode);

      productRows.push({
        id: productId, name, reference: reference || null, barcode, description: '', unit: 'pcs',
        weight,
        price, purchase_price: purchasePrice, stock_quantity: stock, stock_min: 0,
        track_stock: trackStock, active: true, family_id: familyId,
        created_at: now, updated_at: now,
        ...tenantField,
      });

      if (targetLocationId) {
        stockRows.push({
          id: `${productId}_${targetLocationId}`, product_id: productId, location_id: targetLocationId,
          stock_quantity: stock, stock_min: 0, price, updated_at: now,
          ...tenantField,
        });
      }

      for (const [ptId, ptPrice] of Object.entries(ptPrices)) {
        if (ptPrice <= 0) continue;
        if (targetLocationId) {
          locPriceTypeRows.push({
            id: `${productId}_${targetLocationId}_${ptId}`, product_id: productId, location_id: targetLocationId,
            price_type_id: ptId, price: ptPrice, updated_at: now,
            ...tenantField,
          });
        } else {
          priceTypeRows.push({
            product_id: productId, price_type_id: ptId, price: ptPrice, updated_at: now,
            ...tenantField,
          });
        }
      }

      productMeta.push({ productId, ptPrices });
    }

    const totalItems = productRows.length;

    // 3. Batch insert products (chunks of 200)
    const BATCH = 200;
    for (let i = 0; i < productRows.length; i += BATCH) {
      let chunk = productRows.slice(i, i + BATCH);
      let error: { message: string } | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await supabase.from('products').insert(chunk);
        error = res.error;
        if (!error) break;
        if (chunk.length > 0 && 'barcode' in chunk[0] && isMissingProductColError(error.message, 'barcode')) {
          chunk = chunk.map(({ barcode: _bc, ...rest }) => rest);
          continue;
        }
        if (chunk.length > 0 && 'weight' in chunk[0] && isMissingProductColError(error.message, 'weight')) {
          chunk = chunk.map(({ weight: _w, ...rest }) => rest);
          continue;
        }
        break;
      }
      if (error) throw new Error(translateError(error.message));
      if (onProgress) onProgress(Math.min(i + BATCH, totalItems), totalItems);
    }

    // 4. Batch insert location_stock (chunks of 200)
    for (let i = 0; i < stockRows.length; i += BATCH) {
      const chunk = stockRows.slice(i, i + BATCH);
      const { error } = await supabase.from('location_stock').insert(chunk);
      if (error) throw new Error(translateError(error.message));
    }

    // 5. Batch upsert price type prices
    if (priceTypeRows.length > 0) {
      for (let i = 0; i < priceTypeRows.length; i += BATCH) {
        const chunk = priceTypeRows.slice(i, i + BATCH);
        const { error } = await supabase.from('product_price_types').upsert(chunk, { onConflict: 'product_id,price_type_id' });
        if (error) throw new Error(translateError(error.message));
      }
    }

    // 6. Batch upsert location price type prices
    if (locPriceTypeRows.length > 0) {
      for (let i = 0; i < locPriceTypeRows.length; i += BATCH) {
        const chunk = locPriceTypeRows.slice(i, i + BATCH);
        const { error } = await supabase.from('location_product_price_types').upsert(chunk, { onConflict: 'product_id,location_id,price_type_id' });
        if (error) throw new Error(translateError(error.message));
      }
    }

    if (onProgress) onProgress(totalItems, totalItems);
    await fetch();
    return { created: productRows.length, updated: 0, familiesCreated: newFamilies.length };
  }

  async function fetchProductLocations(productId: string): Promise<{
    location_id: string; price: number | null; stock_quantity: number; stock_min: number;
  }[]> {
    const { data } = await supabase.from('location_stock').select('*').eq('product_id', productId);
    return (data ?? []).map(r => ({
      location_id: r.location_id, price: r.price,
      stock_quantity: r.stock_quantity, stock_min: r.stock_min,
    }));
  }

  async function saveProductLocations(
    productId: string,
    entries: { location_id: string; price: number; stock_quantity: number; stock_min: number }[],
    removedLocationIds: string[],
    options?: { skipRefetch?: boolean },
  ): Promise<void> {
    if (!isAppOnline()) throw new Error('Modification du stock par boutique impossible hors ligne — reconnectez-vous.');
    await ensureValidSession();
    const tenantField = tenantId ? { tenant_id: tenantId } : {};
    const now = new Date().toISOString();
    const { data: existingRows } = await supabase
      .from('location_stock')
      .select('id, location_id')
      .eq('product_id', productId);
    const existingIdByLoc = new Map<string, string>(
      ((existingRows ?? []) as { id: string; location_id: string }[]).map(r => [r.location_id, r.id]),
    );

    if (entries.length > 0) {
      const upsertRows = entries.map(e => ({
        id: existingIdByLoc.get(e.location_id) ?? `${productId}_${e.location_id}`,
        product_id: productId,
        location_id: e.location_id,
        stock_quantity: e.stock_quantity,
        stock_min: e.stock_min,
        price: e.price,
        updated_at: now,
        ...tenantField,
      }));
      const { error } = await supabase.from('location_stock').upsert(upsertRows, { onConflict: 'product_id,location_id' });
      if (error) throw new Error(translateError(error.message));
    }
    if (removedLocationIds.length > 0) {
      const { error } = await supabase
        .from('location_stock')
        .delete()
        .eq('product_id', productId)
        .in('location_id', removedLocationIds);
      if (error) throw new Error(translateError(error.message));
    }
    if (!options?.skipRefetch) {
      await refreshProduct(productId);
    }
  }

  async function fetchProductSuppliers(productId: string): Promise<ProductSupplier[]> {
    const { data } = await supabase.from('product_suppliers')
      .select('product_id, supplier_id, is_default, supply_price, supply_unit, supplier:id(name, phone, email)')
      .eq('product_id', productId)
      .order('is_default', { ascending: false });
    return ((data ?? []) as Record<string, unknown>[]).map(ps => {
      const supplier = ps.supplier as { id: string; name: string; phone: string; email: string } | null;
      return {
        product_id: ps.product_id as string,
        supplier_id: ps.supplier_id as string,
        is_default: ps.is_default as boolean,
        supply_price: ps.supply_price != null ? Number(ps.supply_price) : null,
        supply_unit: (ps.supply_unit as string | null) ?? null,
        supplier: supplier ? { id: supplier.id, name: supplier.name, phone: supplier.phone, email: supplier.email } : undefined,
      };
    });
  }

  async function saveProductSuppliers(
    productId: string,
    entries: { supplier_id: string; is_default: boolean; supply_price: number | null; supply_unit: string | null }[],
    options?: { skipRefetch?: boolean },
  ): Promise<void> {
    if (!isAppOnline()) throw new Error('Modification des fournisseurs impossible hors ligne — reconnectez-vous.');
    await ensureValidSession();
    const tenantField = tenantId ? { tenant_id: tenantId } : {};
    await supabase.from('product_suppliers').delete().eq('product_id', productId);
    if (entries.length === 0) {
      if (!options?.skipRefetch) await refreshProduct(productId);
      return;
    }
    const rows = entries.map(e => ({
      product_id: productId,
      supplier_id: e.supplier_id,
      is_default: e.is_default,
      supply_price: e.supply_price,
      supply_unit: e.supply_unit,
      ...tenantField,
    }));
    const { error } = await supabase.from('product_suppliers').upsert(rows, { onConflict: 'product_id,supplier_id' });
    if (error) throw new Error(translateError(error.message));
    if (!options?.skipRefetch) {
      await refreshProduct(productId);
    }
  }

  return { products, loading, save, remove, bulkImport, refetch: fetch, refreshProduct, fetchProductLocations, saveProductLocations, fetchProductSuppliers, saveProductSuppliers };
}
