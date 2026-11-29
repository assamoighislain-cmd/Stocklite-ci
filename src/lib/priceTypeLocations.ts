import type { PriceType } from '../types';

const LOCAL_PT_LOCATIONS_KEY = 'stocklite_price_type_locations';

export function getLocalPriceTypeLocations(): Record<string, string | null> {
  try {
    const raw = localStorage.getItem(LOCAL_PT_LOCATIONS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string | null>) : {};
  } catch {
    return {};
  }
}

export function setLocalPriceTypeLocation(priceTypeId: string, locationId: string | null | undefined): void {
  try {
    const map = getLocalPriceTypeLocations();
    map[priceTypeId] = locationId || null;
    localStorage.setItem(LOCAL_PT_LOCATIONS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function removeLocalPriceTypeLocation(priceTypeId: string): void {
  try {
    const map = getLocalPriceTypeLocations();
    delete map[priceTypeId];
    localStorage.setItem(LOCAL_PT_LOCATIONS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function enrichPriceTypeWithLocation(pt: PriceType): PriceType {
  const hasDbColumn = Object.prototype.hasOwnProperty.call(pt, 'location_id') && pt.location_id !== undefined;
  if (hasDbColumn) {
    const dbLocId = pt.location_id ?? null;
    setLocalPriceTypeLocation(pt.id, dbLocId);
    return {
      ...pt,
      location_id: dbLocId,
    };
  }
  const localMap = getLocalPriceTypeLocations();
  const hasLocal = Object.prototype.hasOwnProperty.call(localMap, pt.id);
  return {
    ...pt,
    location_id: hasLocal ? localMap[pt.id] : null,
  };
}

export function isMissingPriceTypeLocationColumnError(msg: string): boolean {
  const lower = msg.toLowerCase();
  return lower.includes('location_id') && (lower.includes('column') || lower.includes('schema cache'));
}

export function isPriceTypeForLocation(
  pt: Pick<PriceType, 'location_id'> | null | undefined,
  locationId?: string | null,
): boolean {
  if (!pt) return false;
  if (!locationId || locationId === 'all') return true;
  if (!pt.location_id) return true;
  return pt.location_id === locationId;
}
