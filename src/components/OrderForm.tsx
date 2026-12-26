import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ArrowLeft,
  Plus,
  Save,
  Search,
  ShoppingCart,
  Minus,
  X,
  Utensils,
  FolderOpen,
  Printer,
  CheckCircle2,
  Trash2,
} from 'lucide-react';
import type {
  CompanySettings,
  Customer,
  CustomerContact,
  Order,
  Product,
  Commercial,
  ProductFamily,
} from '../types';
import type { CreateOrderInput, LineItemInput } from '../hooks/useOrders';
import type { Route } from '../App';
import { translateError } from '../lib/translateError';
import { SearchableSelect } from './SearchableSelect';
import { KitchenDispatchModal } from './KitchenDispatchModal';

interface OrderFormProps {
  customers: Customer[];
  products: Product[];
  commerciaux: Commercial[];
  families: ProductFamily[];
  settings?: CompanySettings | null;
  preselectedCustomerId?: string;
  editId?: string;
  fetchOne?: (id: string) => Promise<Order | null>;
  onSave: (input: CreateOrderInput) => Promise<Order>;
  onUpdate?: (id: string, input: Partial<CreateOrderInput>) => Promise<Order | null | void>;
  onMarkItemsPrinted?: (itemIds: string[]) => Promise<void>;
  onNavigate: (r: Route) => void;
  defaultCommercialId?: string | null;
  fetchCustomerContacts?: (customerId: string) => Promise<CustomerContact[]>;
}

interface CartLine {
  key: string;
  id?: string;
  product_id: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  printed_at?: string | null;
}

function uid() {
  return Math.random().toString(36).slice(2);
}
function today() {
  return new Date().toISOString().split('T')[0];
}
function fmtN(n: number) {
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n);
}

export function OrderForm({
  customers,
  products,
  commerciaux,
  families,
  settings = null,
  preselectedCustomerId,
  editId,
  fetchOne,
  onSave,
  onUpdate,
  onMarkItemsPrinted,
  onNavigate,
  defaultCommercialId,
  fetchCustomerContacts,
}: OrderFormProps) {
  const [customerId, setCustomerId] = useState(preselectedCustomerId ?? '');
  const [commercialId, setCommercialId] = useState(defaultCommercialId ?? '');
  const [date, setDate] = useState(today());
  const [taxRate, setTaxRate] = useState('0');
  const [notes, setNotes] = useState('');
  const [orderNumber, setOrderNumber] = useState<string | null>(null);
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [customerContacts, setCustomerContacts] = useState<CustomerContact[]>([]);
  const [selectedContactId, setSelectedContactId] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [loadingEdit, setLoadingEdit] = useState(!!editId);
  const [activeFamilyId, setActiveFamilyId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showCartMobile, setShowCartMobile] = useState(false);
  const [confirmDeletePrintedKey, setConfirmDeletePrintedKey] = useState<string | null>(null);
  const [dispatchOrder, setDispatchOrder] = useState<Order | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const activeProducts = useMemo(() => products.filter(p => p.active !== false), [products]);

  const familyById = useMemo(() => {
    const m = new Map<string, ProductFamily>();
    for (const f of families) m.set(f.id, f);
    return m;
  }, [families]);

  const productById = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products) m.set(p.id, p);
    return m;
  }, [products]);

  const getPrinterForProductId = useCallback(
    (productId: string | null): string | null => {
      if (!productId) return null;
      const prod = productById.get(productId);
      if (!prod?.family_id) return null;
      return familyById.get(prod.family_id)?.printer_name?.trim() || null;
    },
    [productById, familyById],
  );

  const familiesWithProducts = useMemo(() => {
    const map = new Map<string, Product[]>();
    for (const p of activeProducts) {
      const fid = p.family_id ?? '__none';
      const arr = map.get(fid) ?? [];
      arr.push(p);
      map.set(fid, arr);
    }
    return map;
  }, [activeProducts]);

  const familyTabs = useMemo(() => {
    const tabs: { id: string; name: string; color: string; count: number; printer: string | null }[] = [];
    for (const fam of [...families].sort((a, b) => a.sort_order - b.sort_order)) {
      const prods = familiesWithProducts.get(fam.id);
      if (prods && prods.length > 0) {
        tabs.push({
          id: fam.id,
          name: fam.name,
          color: fam.color,
          count: prods.length,
          printer: fam.printer_name?.trim() || null,
        });
      }
    }
    const noneProds = familiesWithProducts.get('__none');
    if (noneProds && noneProds.length > 0) {
      tabs.push({ id: '__none', name: 'Autres', color: '#6b7280', count: noneProds.length, printer: null });
    }
    return tabs;
  }, [families, familiesWithProducts]);

  useEffect(() => {
    if (familyTabs.length > 0 && activeFamilyId === null) {
      setActiveFamilyId(familyTabs[0].id);
    }
  }, [familyTabs, activeFamilyId]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = q
      ? activeProducts
      : activeFamilyId
      ? (familiesWithProducts.get(activeFamilyId) ?? [])
      : activeProducts;
    if (q) {
      list = list.filter(
        p =>
          p.name.toLowerCase().includes(q) ||
          (p.reference ?? '').toLowerCase().includes(q),
      );
    }
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [activeFamilyId, familiesWithProducts, activeProducts, searchQuery]);

  const loadEdit = useCallback(async () => {
    if (!editId || !fetchOne) return;
    const ord = await fetchOne(editId);
    if (!ord) {
      setLoadingEdit(false);
      return;
    }
    setOrderNumber(ord.order_number);
    setCustomerId(ord.customer_id);
    setCommercialId(ord.commercial_id ?? '');
    setDate(ord.date);
    setTaxRate(String(ord.tax_rate));
    setNotes(ord.notes);
    setContactName(ord.contact_name ?? '');
    setContactEmail(ord.contact_email ?? '');
    setContactPhone(ord.contact_phone ?? '');
    setCart(
      (ord.items ?? []).map(i => ({
        key: uid(),
        id: i.id,
        product_id: i.product_id,
        description: i.description,
        quantity: i.quantity,
        unit_price: i.unit_price,
        printed_at: i.printed_at ?? null,
      })),
    );
    setLoadingEdit(false);
  }, [editId, fetchOne]);

  useEffect(() => {
    void loadEdit();
  }, [loadEdit]);

  const selectedCustomer = customers.find(c => c.id === customerId);
  const isEnterprise = selectedCustomer?.type === 'entreprise';

  useEffect(() => {
    setSelectedContactId('');
    if (!editId) {
      setContactName('');
      setContactEmail('');
      setContactPhone('');
    }
    if (!fetchCustomerContacts || !customerId || !isEnterprise) {
      setCustomerContacts([]);
      return;
    }
    fetchCustomerContacts(customerId)
      .then(setCustomerContacts)
      .catch(() => setCustomerContacts([]));
  }, [customerId, isEnterprise, fetchCustomerContacts, editId]);

  void selectedContactId;
  void customerContacts;

  /**
   * Restaurant behavior:
   * Only merge into an UNPRINTED line. If the product was already printed to the
   * kitchen/bar/pastry printer, create a brand-new unprinted line so ONLY the newly
   * added quantity will be dispatched to the printer.
   */
  function addToCart(product: Product) {
    setCart(prev => {
      const existingUnprinted = prev.find(l => !l.printed_at && l.product_id === product.id);
      if (existingUnprinted) {
        const updated: CartLine = { ...existingUnprinted, quantity: existingUnprinted.quantity + 1 };
        return [updated, ...prev.filter(l => l.key !== existingUnprinted.key)];
      }
      return [
        {
          key: uid(),
          product_id: product.id,
          description: product.name,
          quantity: 1,
          unit_price: product.price,
          printed_at: null,
        },
        ...prev,
      ];
    });
  }

  function addAnotherRound(line: CartLine) {
    setCart(prev => {
      const existingUnprinted = prev.find(
        l => !l.printed_at && l.product_id === line.product_id && l.description === line.description,
      );
      if (existingUnprinted) {
        const updated: CartLine = { ...existingUnprinted, quantity: existingUnprinted.quantity + 1 };
        return [updated, ...prev.filter(l => l.key !== existingUnprinted.key)];
      }
      return [
        {
          key: uid(),
          product_id: line.product_id,
          description: line.description,
          quantity: 1,
          unit_price: line.unit_price,
          printed_at: null,
        },
        ...prev,
      ];
    });
  }

  function incrementQty(key: string) {
    setCart(prev => prev.map(l => (l.key === key && !l.printed_at ? { ...l, quantity: l.quantity + 1 } : l)));
  }
  function decrementQty(key: string) {
    setCart(prev =>
      prev
        .map(l => {
          if (l.key !== key || l.printed_at) return l;
          if (l.quantity <= 1) return null as unknown as CartLine;
          return { ...l, quantity: l.quantity - 1 };
        })
        .filter(Boolean) as CartLine[],
    );
  }
  function setQty(key: string, qty: number) {
    setCart(prev =>
      prev.map(l => (l.key === key && !l.printed_at ? { ...l, quantity: Math.max(1, qty) } : l)),
    );
  }
  function setPrice(key: string, price: number) {
    setCart(prev =>
      prev.map(l => (l.key === key && !l.printed_at ? { ...l, unit_price: Math.max(0, price) } : l)),
    );
  }
  function removeFromCart(key: string) {
    setCart(prev => prev.filter(l => !(l.key === key && !l.printed_at)));
  }
  function removePrintedLine(key: string) {
    setCart(prev => prev.filter(l => l.key !== key));
    setConfirmDeletePrintedKey(prev => (prev === key ? null : prev));
  }
  function decrementPrintedQty(key: string) {
    setCart(prev =>
      prev
        .map(l => {
          if (l.key !== key) return l;
          if (l.quantity <= 1) return null as unknown as CartLine;
          return { ...l, quantity: l.quantity - 1 };
        })
        .filter(Boolean) as CartLine[],
    );
  }

  const unprintedLines = useMemo(() => cart.filter(l => !l.printed_at), [cart]);
  const printedLines = useMemo(() => cart.filter(l => Boolean(l.printed_at)), [cart]);

  // Live summary of which printers will receive the newly added items
  const pendingPrinterSummary = useMemo(() => {
    const counts = new Map<string, number>();
    let defaultCount = 0;
    for (const l of unprintedLines) {
      const pn = getPrinterForProductId(l.product_id);
      if (pn) {
        counts.set(pn, (counts.get(pn) ?? 0) + l.quantity);
      } else {
        defaultCount += l.quantity;
      }
    }
    const list = Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'fr'))
      .map(([name, qty]) => ({ name, qty }));
    if (defaultCount > 0) list.push({ name: 'Par défaut', qty: defaultCount });
    return list;
  }, [unprintedLines, getPrinterForProductId]);

  const subtotal = cart.reduce((s, l) => s + l.quantity * l.unit_price, 0);
  const rate = parseFloat(taxRate) || 0;
  const taxAmt = subtotal * (rate / 100);
  const total = subtotal + taxAmt;
  const totalItems = cart.reduce((s, l) => s + l.quantity, 0);
  const newItemsQty = unprintedLines.reduce((s, l) => s + l.quantity, 0);

  function buildItems(): LineItemInput[] {
    return cart.map((l, i) => ({
      id: l.id,
      product_id: l.product_id,
      description: l.description.trim(),
      quantity: l.quantity,
      unit_price: l.unit_price,
      sort_order: i,
    }));
  }

  async function saveOrderFlow(openDispatchAfterSave: boolean) {
    setErr('');
    if (!customerId) {
      setErr('Sélectionnez un client ou une table.');
      return;
    }
    const items = buildItems();
    if (!editId && items.length === 0) {
      setErr('Ajoutez au moins un article.');
      return;
    }
    setSaving(true);
    try {
      const input: CreateOrderInput = {
        customer_id: customerId,
        commercial_id: commercialId || null,
        date,
        tax_rate: rate,
        notes,
        items,
        contact_name: contactName.trim() || null,
        contact_email: contactEmail.trim() || null,
        contact_phone: contactPhone.trim() || null,
      };

      let savedOrder: Order | null = null;
      if (editId && onUpdate) {
        const res = await onUpdate(editId, input);
        if (res && typeof res === 'object' && 'id' in res) {
          savedOrder = res;
        } else if (fetchOne) {
          savedOrder = await fetchOne(editId);
        }
      } else {
        savedOrder = await onSave(input);
      }

      const hasUnprinted = (savedOrder?.items ?? []).some(i => !i.printed_at);
      if (openDispatchAfterSave && savedOrder && hasUnprinted) {
        setShowCartMobile(false);
        setDispatchOrder(savedOrder);
        setSaving(false);
        return;
      }

      if (savedOrder) {
        onNavigate({ page: 'order-detail', id: savedOrder.id });
      } else {
        onNavigate({ page: 'orders' });
      }
    } catch (e) {
      setErr(e instanceof Error ? translateError(e.message) : "Erreur lors de l'enregistrement");
      setSaving(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await saveOrderFlow(true);
  }

  async function handleMarkPrintedInModal(itemIds: string[]) {
    if (onMarkItemsPrinted) {
      await onMarkItemsPrinted(itemIds);
    }
    if (dispatchOrder) {
      const idSet = new Set(itemIds);
      const now = new Date().toISOString();
      setDispatchOrder(prev =>
        prev
          ? {
              ...prev,
              items: (prev.items ?? []).map(i => (idSet.has(i.id) ? { ...i, printed_at: now } : i)),
            }
          : null,
      );
    }
  }

  if (loadingEdit) return <div className="h-64 animate-pulse rounded-xl bg-gray-100/40" />;

  const CartPanel = (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
      <div className="border-b border-gray-200 px-4 py-3 shrink-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5 text-blue-600" />
            <h3 className="text-sm font-bold text-gray-900">Commande</h3>
            {totalItems > 0 && (
              <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-700">
                {totalItems}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {unprintedLines.length > 0 && (
              <button
                type="button"
                onClick={() => setCart(prev => prev.filter(l => Boolean(l.printed_at)))}
                className="text-xs text-red-500 hover:text-red-600 font-medium"
              >
                {printedLines.length > 0 ? 'Vider ajouts' : 'Vider'}
              </button>
            )}
            {showCartMobile && (
              <button
                type="button"
                onClick={() => setShowCartMobile(false)}
                className="lg:hidden rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="cart-scroll flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-3">
        {cart.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <ShoppingCart className="h-10 w-10 text-gray-200 mb-2" />
            <p className="text-sm text-gray-400">Commande vide</p>
            <p className="text-xs text-gray-300 mt-1">Cliquez sur un article pour l’ajouter</p>
          </div>
        ) : (
          <>
            {/* Newly added (unprinted) items */}
            {unprintedLines.length > 0 && (
              <div className="space-y-2">
                {printedLines.length > 0 && (
                  <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-amber-700">
                    Nouveaux articles à envoyer ({newItemsQty})
                  </p>
                )}
                {unprintedLines.map(line => {
                  const prod = line.product_id ? productById.get(line.product_id) : undefined;
                  const printerName = getPrinterForProductId(line.product_id);
                  return (
                    <div key={line.key} className="rounded-lg border border-blue-200 bg-white p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-gray-900 truncate">{line.description}</p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            {printerName ? (
                              <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                <Printer className="h-2.5 w-2.5" />
                                {printerName}
                              </span>
                            ) : (
                              <span className="text-[10px] text-gray-400">Imprimante par défaut</span>
                            )}
                            {prod?.unit && <span className="text-[10px] text-gray-400">· {prod.unit}</span>}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeFromCart(line.key)}
                          className="rounded p-1 text-gray-300 hover:bg-red-50 hover:text-red-500 transition shrink-0"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => decrementQty(line.key)}
                            className="flex h-7 w-7 items-center justify-center rounded-md bg-gray-100 text-gray-600 hover:bg-gray-200 transition"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <input
                            type="number"
                            min="1"
                            value={line.quantity}
                            onChange={e => setQty(line.key, parseInt(e.target.value) || 1)}
                            className="w-12 rounded-md border border-gray-200 px-1 py-1 text-center text-sm font-semibold text-gray-800 outline-none focus:border-blue-500 tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => incrementQty(line.key)}
                            className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-100 text-blue-600 hover:bg-blue-200 transition"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="0"
                            value={line.unit_price}
                            onChange={e => setPrice(line.key, parseFloat(e.target.value) || 0)}
                            className="w-20 rounded-md border border-gray-200 px-2 py-1 text-right text-sm font-medium text-gray-800 outline-none focus:border-blue-500 tabular-nums"
                          />
                          <span className="text-xs text-gray-400">F</span>
                        </div>
                      </div>
                      <div className="mt-1.5 text-right">
                        <span className="text-sm font-bold text-gray-900 tabular-nums">
                          {fmtN(line.quantity * line.unit_price)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Already printed / sent items (locked so only new rounds go to printers) */}
            {printedLines.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-gray-200">
                <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
                  Déjà envoyés en préparation ({printedLines.reduce((s, l) => s + l.quantity, 0)})
                </p>
                {printedLines.map(line => {
                  const printerName = getPrinterForProductId(line.product_id);
                  return (
                    <div
                      key={line.key}
                      className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-gray-700">{line.quantity}x</span>
                            <span className="font-medium text-gray-700 truncate">{line.description}</span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-emerald-700">
                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                            <span>Envoyé{printerName ? ` · ${printerName}` : ''}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-semibold text-gray-600 tabular-nums mr-0.5">
                            {fmtN(line.quantity * line.unit_price)}
                          </span>
                          {confirmDeletePrintedKey === line.key ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => removePrintedLine(line.key)}
                                className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-red-500 transition"
                              >
                                Retirer
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePrintedKey(null)}
                                className="rounded-md border border-gray-200 bg-white p-1 text-gray-500 hover:bg-gray-100"
                                title="Annuler"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          ) : (
                            <>
                              {line.quantity > 1 && (
                                <button
                                  type="button"
                                  onClick={() => decrementPrintedQty(line.key)}
                                  title="Retirer 1 unité de cet article commandé"
                                  className="rounded-md border border-gray-200 bg-white px-1.5 py-1 text-[11px] font-bold text-gray-600 hover:bg-red-50 hover:border-red-200 hover:text-red-600 transition"
                                >
                                  −1
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => addAnotherRound(line)}
                                title="Commander 1 de plus (sera envoyé à l'imprimante)"
                                className="rounded-md border border-blue-200 bg-white px-1.5 py-1 text-[11px] font-bold text-blue-600 hover:bg-blue-50 transition"
                              >
                                +1
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePrintedKey(line.key)}
                                title="Supprimer cet article commandé"
                                className="rounded-md border border-red-200 bg-white p-1 text-red-500 hover:bg-red-50 hover:text-red-600 transition"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {/* Totals + Notes + TVA inside scroll so small smartphone screens can always scroll smoothly */}
            <div className="border-t border-gray-200 pt-3 space-y-2.5">
              {pendingPrinterSummary.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-700">
                  <span className="font-semibold text-slate-900">Envoi prévu : </span>
                  {pendingPrinterSummary.map((p, idx) => (
                    <span key={p.name}>
                      {idx > 0 ? ' · ' : ''}
                      <strong>{p.name}</strong> ({p.qty})
                    </span>
                  ))}
                </div>
              )}
              <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 space-y-1">
                <div className="flex justify-between text-sm text-gray-500">
                  <span>Sous-total HT</span>
                  <span className="tabular-nums font-medium text-gray-800">{fmtN(subtotal)}</span>
                </div>
                {rate > 0 && (
                  <div className="flex justify-between text-sm text-gray-500">
                    <span>TVA ({rate}%)</span>
                    <span className="tabular-nums font-medium text-gray-800">{fmtN(taxAmt)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-gray-200 pt-1.5 text-base font-bold text-gray-900">
                  <span>Total</span>
                  <span className="tabular-nums">{fmtN(total)}</span>
                </div>
              </div>
              <input
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="Notes cuisine / table (ex. sans piment, bien cuit…)"
                className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-700 outline-none focus:border-blue-500"
              />
              <div className="flex items-center gap-2 pb-1">
                <label className="text-xs text-gray-500 shrink-0">TVA %</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  max="100"
                  value={taxRate}
                  onChange={e => setTaxRate(e.target.value)}
                  className="w-20 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-800 outline-none focus:border-blue-500 tabular-nums"
                />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );

  const SubmitFooter = (
    <div className="border-t border-gray-200 bg-white px-4 py-3 pb-safe shrink-0 space-y-2">
      {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">{err}</p>}
      <button
        type="submit"
        disabled={saving || (!editId && cart.length === 0) || !customerId}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 text-sm font-bold text-white hover:bg-blue-500 active:scale-95 transition disabled:opacity-50"
      >
        {unprintedLines.length > 0 ? <Printer className="h-4 w-4" /> : <Save className="h-4 w-4" />}
        {saving
          ? 'Enregistrement…'
          : unprintedLines.length > 0
          ? editId
            ? `Ajouter & envoyer (${newItemsQty})`
            : 'Commander & envoyer aux imprimantes'
          : 'Mettre à jour'}
      </button>
      {unprintedLines.length > 0 && (
        <button
          type="button"
          disabled={saving || cart.length === 0 || !customerId}
          onClick={() => void saveOrderFlow(false)}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50 transition disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          Enregistrer sans imprimer
        </button>
      )}
    </div>
  );

  return (
    <>
      <form onSubmit={handleSave} className="flex flex-1 h-full min-h-0 flex-col lg:flex-row gap-0 overflow-hidden">
        {/* Left: Products area */}
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
          {/* Header */}
          <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-200 bg-white shrink-0">
            <button
              type="button"
              onClick={() => onNavigate(editId ? { page: 'order-detail', id: editId } : { page: 'orders' })}
              className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900 transition"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="flex-1 min-w-0">
              <h1 className="text-lg font-bold text-gray-900 truncate">
                {editId ? `Ajouter à la commande ${orderNumber ?? ''}` : 'Nouvelle commande'}
              </h1>
              <p className="text-xs text-gray-400">
                {totalItems} article{totalItems !== 1 ? 's' : ''} au total
                {printedLines.length > 0 && unprintedLines.length > 0 && (
                  <span className="ml-1.5 font-semibold text-amber-700">
                    · {newItemsQty} nouveau{newItemsQty > 1 ? 'x' : ''} à envoyer
                  </span>
                )}
              </p>
            </div>
            {/* Mobile cart toggle */}
            <button
              type="button"
              onClick={() => setShowCartMobile(v => !v)}
              className="lg:hidden flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white"
            >
              <ShoppingCart className="h-4 w-4" />
              {totalItems > 0 && <span className="rounded-full bg-white/20 px-1.5 text-[10px]">{totalItems}</span>}
            </button>
          </div>

          {/* Customer / Table bar */}
          <div className="border-b border-gray-200 bg-gray-50 px-4 py-2.5 shrink-0">
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="sm:col-span-1">
                <label className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-0.5">
                  Client / Table *
                </label>
                <SearchableSelect
                  value={customerId}
                  onChange={setCustomerId}
                  placeholder="— Sélectionner —"
                  emptyOption="— Sélectionner un client / table —"
                  options={customers.map(c => ({ value: c.id, label: c.name, sublabel: c.code ? c.code : undefined }))}
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-0.5">
                  Serveur / Commercial
                </label>
                <select
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 outline-none focus:border-blue-500"
                  value={commercialId}
                  onChange={e => setCommercialId(e.target.value)}
                >
                  <option value="">— Aucun —</option>
                  {commerciaux.filter(c => c.active).map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-0.5">
                  Date
                </label>
                <input
                  type="date"
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 outline-none focus:border-blue-500"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Search + family tabs */}
          <div className="border-b border-gray-200 bg-white px-4 py-2.5 shrink-0">
            <div className="relative mb-2.5">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                ref={searchRef}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Rechercher un article…"
                className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2 pl-9 pr-9 text-sm text-gray-800 placeholder-gray-400 outline-none focus:border-blue-500 focus:bg-white transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            {!searchQuery && familyTabs.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {familyTabs.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveFamilyId(tab.id)}
                    className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition ${
                      activeFamilyId === tab.id
                        ? 'text-white shadow-sm'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                    style={activeFamilyId === tab.id ? { backgroundColor: tab.color } : undefined}
                  >
                    {tab.id === '__none' ? <FolderOpen className="h-3.5 w-3.5" /> : <Utensils className="h-3.5 w-3.5" />}
                    {tab.name}
                    {tab.printer && (
                      <span
                        className={`inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[9px] font-medium ${
                          activeFamilyId === tab.id ? 'bg-black/20 text-white' : 'bg-white text-gray-500'
                        }`}
                      >
                        <Printer className="h-2.5 w-2.5" />
                        {tab.printer}
                      </span>
                    )}
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                        activeFamilyId === tab.id ? 'bg-white/20' : 'bg-gray-200'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Product grid */}
          <div className="cart-scroll flex-1 min-h-0 overflow-y-auto bg-gray-50 p-4">
            {filteredProducts.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <Search className="h-10 w-10 text-gray-200 mb-2" />
                <p className="text-sm text-gray-400">Aucun article trouvé</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {filteredProducts.map(product => {
                  const fam = product.family_id ? familyById.get(product.family_id) : undefined;
                  const newQtyForProd = unprintedLines
                    .filter(l => l.product_id === product.id)
                    .reduce((s, l) => s + l.quantity, 0);
                  const printedQtyForProd = printedLines
                    .filter(l => l.product_id === product.id)
                    .reduce((s, l) => s + l.quantity, 0);
                  const totalForProd = newQtyForProd + printedQtyForProd;

                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => addToCart(product)}
                      className="group relative flex flex-col rounded-xl border border-gray-200 bg-white p-3 text-left shadow-sm transition hover:border-blue-300 hover:shadow-md active:scale-95"
                    >
                      {fam?.color && (
                        <div className="absolute top-0 left-0 h-1 w-full rounded-t-xl" style={{ backgroundColor: fam.color }} />
                      )}
                      {totalForProd > 0 && (
                        <span
                          className={`absolute top-2 right-2 flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold text-white shadow-sm ${
                            newQtyForProd > 0 ? 'bg-blue-600' : 'bg-emerald-600'
                          }`}
                          title={
                            printedQtyForProd > 0 && newQtyForProd > 0
                              ? `${printedQtyForProd} envoyé(s) + ${newQtyForProd} nouveau(x)`
                              : printedQtyForProd > 0
                              ? `${printedQtyForProd} déjà envoyé(s)`
                              : `${newQtyForProd} au panier`
                          }
                        >
                          {newQtyForProd > 0 && printedQtyForProd > 0
                            ? `+${newQtyForProd}`
                            : totalForProd}
                        </span>
                      )}
                      {product.photo_url ? (
                        <img src={product.photo_url} alt={product.name} className="mb-2 h-16 w-full rounded-lg object-cover" />
                      ) : (
                        <div className="mb-2 flex h-16 w-full items-center justify-center rounded-lg bg-gray-100">
                          <Utensils className="h-7 w-7 text-gray-300" />
                        </div>
                      )}
                      <p className="text-sm font-medium text-gray-900 line-clamp-2 leading-tight">{product.name}</p>
                      {fam?.printer_name && (
                        <p className="mt-0.5 flex items-center gap-1 text-[10px] text-gray-400 truncate">
                          <Printer className="h-2.5 w-2.5 shrink-0" />
                          {fam.printer_name}
                        </p>
                      )}
                      <p className="mt-1.5 text-sm font-bold text-blue-600 tabular-nums">{fmtN(product.price)}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Cart panel (desktop sidebar) */}
        <div className="hidden lg:flex w-80 xl:w-96 shrink-0 min-h-0 overflow-hidden border-l border-gray-200 bg-white flex-col">
          {CartPanel}
          {SubmitFooter}
        </div>

        {/* Mobile cart overlay (no backdrop outside-click close) */}
        {showCartMobile && (
          <div className="lg:hidden fixed inset-0 z-50 flex h-[100dvh] overflow-hidden">
            <div className="absolute inset-0 bg-black/40" />
            <div className="relative z-10 ml-auto flex h-full min-h-0 w-full max-w-sm sm:w-96 flex-col overflow-hidden bg-white shadow-xl">
              {CartPanel}
              {SubmitFooter}
            </div>
          </div>
        )}
      </form>

      {/* Immediate printer dispatch modal after creating or adding items */}
      {dispatchOrder && (
        <KitchenDispatchModal
          order={dispatchOrder}
          products={products}
          families={families}
          settings={settings}
          onMarkItemsPrinted={handleMarkPrintedInModal}
          onAllPrinted={() => {
            setDispatchOrder(null);
            onNavigate({ page: 'orders' });
          }}
          onClose={() => {
            setDispatchOrder(null);
            onNavigate({ page: 'orders' });
          }}
        />
      )}
    </>
  );
}
