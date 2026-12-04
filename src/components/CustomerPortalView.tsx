import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  LayoutDashboard, ShoppingBag, ClipboardCheck, FileText, User,
  Search, Plus, Minus, Trash2, ShoppingCart, LogOut, Download,
  CheckCircle2, Clock, XCircle, MapPin, Phone, Mail, ArrowLeft,
  RefreshCw, RotateCcw, ChevronDown, ChevronUp, KeyRound, Eye, Package,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { translateError } from '../lib/translateError';
import { useProducts } from '../hooks/useProducts';
import { useProductFamilies } from '../hooks/useProductFamilies';
import { useSalesLocations } from '../hooks/useSalesLocations';
import { useSettings } from '../hooks/useSettings';
import type {
  Customer, CustomerContact, Invoice, InvoiceItem,
  Order, OrderItem, Payment, Product,
} from '../types';
import { METHOD_LABELS, ORDER_STATUS_LABELS, STATUS_LABELS } from '../types';
import {
  exportPortalInvoicePdf,
  exportPortalOrderPdf,
  exportPortalStatementPdf,
  type PortalStatementRow,
} from '../lib/customerPortalDocs';
import { extractPortalUidFromNotes } from '../lib/customerPortalAccess';
import { PWAInstallButton } from './PWAInstallButton';

export type PortalTab = 'overview' | 'catalog' | 'orders' | 'billing' | 'profile';

interface CartItem {
  productId: string;
  name: string;
  reference: string | null;
  unit: string;
  unitPrice: number;
  quantity: number;
  maxStock: number | null;
}

interface CustomerPortalViewProps {
  mode: 'client' | 'preview';
  customerId: string | null;
  tenantId: string | null;
  tenantName?: string | null;
  userEmail?: string;
  onSignOut?: () => void;
  onExitPreview?: () => void;
  onManageAccess?: () => void;
}

function fmtAmount(n: number): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(n));
}

function fmtDate(d: string | null | undefined): string {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function CustomerPortalView({
  mode,
  customerId,
  tenantId,
  tenantName,
  userEmail,
  onSignOut,
  onExitPreview,
  onManageAccess,
}: CustomerPortalViewProps) {
  const [activeTab, setActiveTab] = useState<PortalTab>('overview');
  const [billingSubTab, setBillingSubTab] = useState<'invoices' | 'payments' | 'statement'>('invoices');

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [contacts, setContacts] = useState<CustomerContact[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [portalError, setPortalError] = useState('');

  // Location & catalog state
  const { locations } = useSalesLocations(tenantId);
  const activeLocations = useMemo(() => locations.filter(l => l.active), [locations]);
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);

  useEffect(() => {
    if (customer?.location_id) {
      setSelectedLocationId(customer.location_id);
    } else if (!selectedLocationId && activeLocations.length > 0) {
      setSelectedLocationId(activeLocations[0].id);
    }
  }, [customer?.location_id, activeLocations, selectedLocationId]);

  const { products, loading: productsLoading, refetch: refetchProducts } = useProducts(selectedLocationId, tenantId);
  const { families } = useProductFamilies(tenantId);
  const { settings } = useSettings(tenantId);
  const currency = settings?.currency || 'FCFA';
  const brandName = settings?.name || tenantName || 'Espace Client';

  // Catalog filters & Cart
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFamilyId, setSelectedFamilyId] = useState<string>('all');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [showCartDrawer, setShowCartDrawer] = useState(false);
  const [orderNotes, setOrderNotes] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [lastPlacedOrder, setLastPlacedOrder] = useState<Order | null>(null);

  // Orders & Invoices filters / expanded details
  const [orderFilter, setOrderFilter] = useState<'all' | 'brouillon' | 'validee' | 'convertie' | 'annulee'>('all');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [confirmCancelOrderId, setConfirmCancelOrderId] = useState<string | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);

  const [invoiceFilter, setInvoiceFilter] = useState<'all' | 'unpaid' | 'paid' | 'quote'>('all');
  const [expandedInvoiceId, setExpandedInvoiceId] = useState<string | null>(null);
  const [invoiceItemsMap, setInvoiceItemsMap] = useState<Record<string, InvoiceItem[]>>({});
  const [busyPdfId, setBusyPdfId] = useState<string | null>(null);

  // Statement date filter
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const yearStartIso = useMemo(() => `${new Date().getFullYear()}-01-01`, []);
  const [stmtStart, setStmtStart] = useState(yearStartIso);
  const [stmtEnd, setStmtEnd] = useState(todayIso);

  // Profile & password state
  const [profileForm, setProfileForm] = useState({ phone: '', email: '', address: '', city: '' });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSavedMsg, setProfileSavedMsg] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadAccountData = useCallback(async () => {
    if (!customerId) {
      setLoadingData(false);
      return;
    }
    setLoadingData(true);
    setPortalError('');
    try {
      const [custRes, contactsRes, invRes, payRes, ordRes] = await Promise.all([
        supabase.from('customers').select('*').eq('id', customerId).maybeSingle(),
        supabase.from('customer_contacts').select('*').eq('customer_id', customerId).order('is_default', { ascending: false }),
        supabase.from('invoices').select('*').eq('customer_id', customerId).order('date', { ascending: false }),
        supabase.from('payments').select('*, invoice:invoices(id, invoice_number, total)').eq('customer_id', customerId).order('payment_date', { ascending: false }),
        supabase.from('orders').select('*').eq('customer_id', customerId).order('created_at', { ascending: false }),
      ]);

      if (custRes.error) throw new Error(translateError(custRes.error.message));
      const cust = (custRes.data as Customer | null) ?? null;
      setCustomer(cust);

      const rawContacts = (contactsRes.data ?? []) as CustomerContact[];
      const visibleContacts = rawContacts.filter(c => !extractPortalUidFromNotes(c.notes));
      setContacts(visibleContacts);

      if (cust) {
        setProfileForm({
          phone: cust.phone || '',
          email: cust.email || '',
          address: cust.address || '',
          city: cust.city || '',
        });
        const defContact = visibleContacts.find(c => c.is_default) ?? visibleContacts[0];
        setContactName(prev => prev || defContact?.name || cust.name || '');
        setContactPhone(prev => prev || defContact?.phone || cust.phone || '');
        setContactEmail(prev => prev || defContact?.email || cust.email || userEmail || '');
      }

      setInvoices((invRes.data ?? []) as Invoice[]);
      setPayments((payRes.data ?? []) as Payment[]);

      const rawOrders = (ordRes.data ?? []) as Order[];
      if (rawOrders.length > 0) {
        const orderIds = rawOrders.map(o => o.id);
        const { data: ordItems } = await supabase
          .from('order_items')
          .select('*')
          .in('order_id', orderIds)
          .order('sort_order', { ascending: true });
        const byOrder = new Map<string, OrderItem[]>();
        for (const it of (ordItems ?? []) as OrderItem[]) {
          const list = byOrder.get(it.order_id) ?? [];
          list.push(it);
          byOrder.set(it.order_id, list);
        }
        setOrders(rawOrders.map(o => ({ ...o, items: byOrder.get(o.id) ?? [] })));
      } else {
        setOrders([]);
      }
    } catch (e) {
      setPortalError(e instanceof Error ? e.message : 'Erreur de chargement du compte client.');
    } finally {
      setLoadingData(false);
    }
  }, [customerId, userEmail]);

  useEffect(() => {
    void loadAccountData();
  }, [loadAccountData]);

  // Financial KPIs (exclude quotes 'brouillon' and cancelled 'annulee')
  const accountStats = useMemo(() => {
    const activeInvoices = invoices.filter(i => i.status !== 'brouillon' && i.status !== 'annulee');
    const totalInvoiced = activeInvoices.reduce((s, i) => s + (i.is_credit_note ? -Math.abs(i.total) : i.total), 0);
    const totalPaid = activeInvoices.reduce((s, i) => s + i.amount_paid, 0);
    const balanceDue = activeInvoices.reduce((s, i) => s + (i.is_credit_note ? 0 : i.balance_due), 0);
    const activeOrdersCount = orders.filter(o => o.status === 'brouillon' || o.status === 'validee').length;
    return { totalInvoiced, totalPaid, balanceDue, activeOrdersCount };
  }, [invoices, orders]);

  // Catalog filtering (NEVER expose purchase_price!)
  const sellableProducts = useMemo(() => {
    return products.filter(p => p.active !== false && p.price >= 0);
  }, [products]);

  const filteredCatalog = useMemo(() => {
    let list = sellableProducts;
    if (selectedFamilyId !== 'all') {
      list = selectedFamilyId === '__none'
        ? list.filter(p => !p.family_id)
        : list.filter(p => p.family_id === selectedFamilyId);
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(p =>
        p.name.toLowerCase().includes(q) ||
        (p.reference ?? '').toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q),
      );
    }
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [sellableProducts, selectedFamilyId, searchQuery]);

  // Cart helpers
  const cartCount = useMemo(() => cart.reduce((s, i) => s + i.quantity, 0), [cart]);
  const cartTotal = useMemo(() => cart.reduce((s, i) => s + i.quantity * i.unitPrice, 0), [cart]);

  function addToCart(product: Product, delta = 1) {
    setLastPlacedOrder(null);
    setCart(prev => {
      const existing = prev.find(i => i.productId === product.id);
      const maxStock = product.track_stock ? Math.max(0, product.stock_quantity) : null;
      if (existing) {
        const nextQty = existing.quantity + delta;
        if (nextQty <= 0) return prev.filter(i => i.productId !== product.id);
        const clamped = maxStock !== null && maxStock > 0 ? Math.min(nextQty, maxStock) : nextQty;
        return prev.map(i => (i.productId === product.id ? { ...i, quantity: clamped } : i));
      }
      if (delta <= 0) return prev;
      return [
        ...prev,
        {
          productId: product.id,
          name: product.name,
          reference: product.reference,
          unit: product.unit || 'unité',
          unitPrice: product.price,
          quantity: delta,
          maxStock,
        },
      ];
    });
  }

  function setCartItemQty(productId: string, qty: number) {
    if (!Number.isFinite(qty) || qty <= 0) {
      setCart(prev => prev.filter(i => i.productId !== productId));
      return;
    }
    setCart(prev =>
      prev.map(i => {
        if (i.productId !== productId) return i;
        const clamped = i.maxStock !== null && i.maxStock > 0 ? Math.min(qty, i.maxStock) : qty;
        return { ...i, quantity: clamped };
      }),
    );
  }

  async function handleSubmitOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!customer || cart.length === 0) return;
    setSubmittingOrder(true);
    setPortalError('');
    try {
      const now = new Date().toISOString();
      const ordId = crypto.randomUUID();
      const ordNumber = `CMD-${ordId.slice(0, 8).toUpperCase()}`;
      const subtotal = Math.round(cartTotal * 100) / 100;
      const effectiveLocId = selectedLocationId ?? customer.location_id ?? null;

      const { data: { session } } = await supabase.auth.getSession();

      const { error: ordErr } = await supabase.from('orders').insert({
        id: ordId,
        order_number: ordNumber,
        customer_id: customer.id,
        commercial_id: null,
        location_id: effectiveLocId,
        date: now.slice(0, 10),
        status: 'brouillon',
        tax_rate: 0,
        subtotal,
        tax_amount: 0,
        total: subtotal,
        notes: orderNotes.trim()
          ? `[Portail Client] ${orderNotes.trim()}`
          : '[Portail Client] Commande passée en ligne',
        contact_name: contactName.trim() || customer.name,
        contact_phone: contactPhone.trim() || customer.phone || null,
        contact_email: contactEmail.trim() || customer.email || null,
        created_by: session?.user?.id ?? null,
        created_at: now,
        updated_at: now,
      });

      if (ordErr) throw new Error(translateError(ordErr.message));

      const itemRows = cart.map((item, idx) => ({
        id: crypto.randomUUID(),
        order_id: ordId,
        product_id: item.productId,
        description: item.name,
        quantity: item.quantity,
        unit_price: item.unitPrice,
        sort_order: idx,
        created_at: now,
        updated_at: now,
      }));

      const { error: itemsErr } = await supabase.from('order_items').insert(itemRows);
      if (itemsErr) throw new Error(translateError(itemsErr.message));

      // Notify store admin in real-time via admin_notifications (best-effort)
      if (tenantId) {
        void supabase
          .from('admin_notifications')
          .insert({
            type: 'client_order',
            title: `Nouvelle commande client — ${ordNumber}`,
            body: `${customer.name} a passé une commande de ${fmtAmount(subtotal)} ${currency} (${cart.length} article${cart.length > 1 ? 's' : ''}) depuis le portail client.`,
            tenant_id: tenantId,
          })
          .then(() => {}, () => {});
      }

      const createdOrder: Order = {
        id: ordId,
        order_number: ordNumber,
        customer_id: customer.id,
        commercial_id: null,
        location_id: effectiveLocId,
        date: now.slice(0, 10),
        status: 'brouillon',
        tax_rate: 0,
        subtotal,
        tax_amount: 0,
        total: subtotal,
        notes: orderNotes.trim(),
        contact_name: contactName.trim() || customer.name,
        contact_phone: contactPhone.trim() || customer.phone || null,
        contact_email: contactEmail.trim() || customer.email || null,
        created_by: session?.user?.id ?? null,
        created_at: now,
        updated_at: now,
        items: itemRows.map(r => ({
          ...r,
          total: Math.round(r.quantity * r.unit_price * 100) / 100,
          printed_at: null,
        })),
      };

      setCart([]);
      setOrderNotes('');
      setShowCartDrawer(false);
      setLastPlacedOrder(createdOrder);
      await loadAccountData();
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : 'Impossible d\'enregistrer la commande.');
    } finally {
      setSubmittingOrder(false);
    }
  }

  function handleReorder(order: Order) {
    const orderItems = order.items ?? [];
    if (orderItems.length === 0) return;
    const rebuilt: CartItem[] = [];
    for (const it of orderItems) {
      const liveProd = it.product_id ? sellableProducts.find(p => p.id === it.product_id) : undefined;
      if (liveProd) {
        rebuilt.push({
          productId: liveProd.id,
          name: liveProd.name,
          reference: liveProd.reference,
          unit: liveProd.unit || 'unité',
          unitPrice: liveProd.price,
          quantity: it.quantity,
          maxStock: liveProd.track_stock ? Math.max(0, liveProd.stock_quantity) : null,
        });
      }
    }
    if (rebuilt.length > 0) {
      setCart(rebuilt);
      setActiveTab('catalog');
      setShowCartDrawer(true);
    }
  }

  async function handleCancelOrder(orderId: string) {
    setCancellingOrderId(orderId);
    try {
      const { error } = await supabase
        .from('orders')
        .update({ status: 'annulee', updated_at: new Date().toISOString() })
        .eq('id', orderId)
        .eq('status', 'brouillon');
      if (error) throw new Error(translateError(error.message));
      setConfirmCancelOrderId(null);
      await loadAccountData();
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : 'Impossible d\'annuler la commande.');
    } finally {
      setCancellingOrderId(null);
    }
  }

  async function ensureInvoiceItems(invoiceId: string): Promise<InvoiceItem[]> {
    if (invoiceItemsMap[invoiceId]) return invoiceItemsMap[invoiceId];
    const { data } = await supabase
      .from('invoice_items')
      .select('*')
      .eq('invoice_id', invoiceId)
      .order('sort_order', { ascending: true });
    const items = (data ?? []) as InvoiceItem[];
    setInvoiceItemsMap(prev => ({ ...prev, [invoiceId]: items }));
    return items;
  }

  async function toggleInvoiceExpand(invoiceId: string) {
    if (expandedInvoiceId === invoiceId) {
      setExpandedInvoiceId(null);
      return;
    }
    setExpandedInvoiceId(invoiceId);
    await ensureInvoiceItems(invoiceId);
  }

  // Chronological Statement computation
  const statementData = useMemo(() => {
    const rawEvents: { date: string; sortTs: number; ref: string; label: string; debit: number; credit: number }[] = [];

    for (const inv of invoices) {
      if (inv.status === 'brouillon' || inv.status === 'annulee') continue;
      const d = inv.date || inv.created_at.slice(0, 10);
      if (inv.is_credit_note) {
        rawEvents.push({
          date: d,
          sortTs: new Date(inv.created_at || d).getTime(),
          ref: inv.invoice_number,
          label: 'Facture d\'avoir',
          debit: 0,
          credit: Math.abs(inv.total),
        });
      } else {
        rawEvents.push({
          date: d,
          sortTs: new Date(inv.created_at || d).getTime(),
          ref: inv.invoice_number,
          label: 'Facture vente',
          debit: inv.total,
          credit: 0,
        });
      }
    }

    for (const pay of payments) {
      const d = pay.payment_date || pay.created_at.slice(0, 10);
      rawEvents.push({
        date: d,
        sortTs: new Date(pay.created_at || d).getTime() + 1,
        ref: pay.invoice?.invoice_number || 'Règlement',
        label: `Règlement ${METHOD_LABELS[pay.method] || pay.method}${pay.notes ? ` — ${pay.notes}` : ''}`,
        debit: 0,
        credit: pay.amount,
      });
    }

    rawEvents.sort((a, b) => a.date.localeCompare(b.date) || a.sortTs - b.sortTs);

    let running = 0;
    let openingBalance = 0;
    const periodRows: PortalStatementRow[] = [];

    for (const ev of rawEvents) {
      if (ev.date < stmtStart) {
        running += ev.debit - ev.credit;
        openingBalance = running;
      } else if (ev.date <= stmtEnd) {
        running += ev.debit - ev.credit;
        periodRows.push({
          date: ev.date,
          ref: ev.ref,
          label: ev.label,
          debit: ev.debit,
          credit: ev.credit,
          balance: running,
        });
      }
    }

    return { openingBalance, rows: periodRows };
  }, [invoices, payments, stmtStart, stmtEnd]);

  const filteredOrders = useMemo(() => {
    if (orderFilter === 'all') return orders;
    return orders.filter(o => o.status === orderFilter);
  }, [orders, orderFilter]);

  const filteredInvoices = useMemo(() => {
    if (invoiceFilter === 'unpaid') {
      return invoices.filter(i => i.status !== 'brouillon' && i.status !== 'annulee' && i.balance_due > 0);
    }
    if (invoiceFilter === 'paid') {
      return invoices.filter(i => i.status === 'payee');
    }
    if (invoiceFilter === 'quote') {
      return invoices.filter(i => i.status === 'brouillon');
    }
    return invoices;
  }, [invoices, invoiceFilter]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!customer) return;
    setSavingProfile(true);
    setProfileSavedMsg('');
    try {
      const { error } = await supabase
        .from('customers')
        .update({
          phone: profileForm.phone.trim(),
          email: profileForm.email.trim(),
          address: profileForm.address.trim(),
          city: profileForm.city.trim(),
        })
        .eq('id', customer.id);
      if (error) throw new Error(translateError(error.message));
      setProfileSavedMsg('Coordonnées enregistrées.');
      await loadAccountData();
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : 'Erreur de sauvegarde.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleUpdatePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordMsg(null);
    if (newPassword.length < 6) {
      setPasswordMsg({ type: 'err', text: 'Le mot de passe doit contenir au moins 6 caractères.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ type: 'err', text: 'Les mots de passe ne correspondent pas.' });
      return;
    }
    setSavingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw new Error(translateError(error.message));
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMsg({ type: 'ok', text: 'Mot de passe mis à jour avec succès.' });
    } catch (err) {
      setPasswordMsg({ type: 'err', text: err instanceof Error ? err.message : 'Erreur' });
    } finally {
      setSavingPassword(false);
    }
  }

  // Unlinked client account state
  if (!customerId) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <Clock className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">Rattachement de votre fiche client en cours</h1>
            <p className="mt-1.5 text-sm text-slate-500 leading-relaxed">
              Votre compte ({userEmail}) est actif, mais n’est pas encore rattaché à une fiche client. Contactez votre fournisseur ({brandName}) afin qu’il associe votre dossier dans la rubrique Portail clients.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Actualiser
            </button>
            {onSignOut && (
              <button
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Déconnexion
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const navItems: { id: PortalTab; label: string; icon: React.ElementType; count?: number }[] = [
    { id: 'overview', label: 'Vue d’ensemble', icon: LayoutDashboard },
    { id: 'catalog', label: 'Commander', icon: ShoppingBag },
    { id: 'orders', label: 'Mes commandes', icon: ClipboardCheck, count: accountStats.activeOrdersCount || undefined },
    { id: 'billing', label: 'Factures & Relevé', icon: FileText },
    { id: 'profile', label: 'Mon compte', icon: User },
  ];

  const assignedLocName = locations.find(l => l.id === (selectedLocationId ?? customer?.location_id))?.name ?? null;

  return (
    <div className={mode === 'client' ? 'min-h-screen bg-slate-50 flex flex-col' : 'space-y-4'}>
      {/* Preview Mode Banner for Staff/Admin */}
      {mode === 'preview' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            {onExitPreview && (
              <button
                onClick={onExitPreview}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Portail clients
              </button>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Eye className="h-4 w-4 text-blue-600 shrink-0" />
                <span className="text-sm font-bold text-slate-900 truncate">
                  Espace client : {customer?.name ?? 'Chargement…'}
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate">
                Vue identique à celle du client · vous pouvez consulter son relevé ou saisir une commande pour son compte
              </p>
            </div>
          </div>
          {onManageAccess && (
            <button
              onClick={onManageAccess}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Identifiants d’accès
            </button>
          )}
        </div>
      )}

      {/* Top Navigation Bar (3-zone Top Bar Contract) */}
      <header className={`${mode === 'client' ? 'sticky top-0 z-30 border-b border-slate-200 bg-white pt-safe' : 'rounded-xl border border-slate-200 bg-white'}`}>
        <div className="mx-auto max-w-6xl px-4 lg:px-6">
          <div className="flex h-16 items-center justify-between gap-4">
            {/* Zone 1: Supplier Brand */}
            <div className="flex items-center gap-3 min-w-0">
              {settings?.logo_url ? (
                <img
                  src={settings.logo_url}
                  alt={brandName}
                  className="h-9 w-9 rounded-lg object-contain border border-slate-200 bg-white shrink-0"
                />
              ) : (
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white font-bold text-sm shrink-0">
                  {brandName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">{brandName}</p>
                <p className="text-xs text-slate-500 truncate">
                  Portail Client{customer?.code ? ` · ${customer.code}` : ''}
                </p>
              </div>
            </div>

            {/* Zone 2: Primary Desktop Navigation */}
            <nav className="hidden md:flex items-center gap-1">
              {navItems.map(item => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id)}
                    className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{item.label}</span>
                    {item.count != null && item.count > 0 && (
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                        active ? 'bg-white/20 text-white' : 'bg-blue-50 text-blue-700'
                      }`}>
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: Cart & Session Actions */}
            <div className="flex items-center gap-2 shrink-0">
              {mode === 'client' && <PWAInstallButton variant="portal" />}
              <button
                onClick={() => {
                  setActiveTab('catalog');
                  setShowCartDrawer(true);
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0 transition-colors"
              >
                <ShoppingCart className="h-4 w-4 text-blue-600 shrink-0" />
                <span className="tabular-nums">Panier ({cartCount})</span>
              </button>
              {mode === 'client' && onSignOut && (
                <button
                  onClick={onSignOut}
                  title="Se déconnecter"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-red-50 hover:text-red-600 hover:border-red-200 whitespace-nowrap shrink-0 transition-colors"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Déconnexion</span>
                </button>
              )}
            </div>
          </div>

          {/* Mobile Tab Strip */}
          <div className="flex md:hidden items-center gap-1 overflow-x-auto border-t border-slate-100 py-2">
            {navItems.map(item => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                    active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <div className={mode === 'client' ? 'mx-auto w-full max-w-6xl flex-1 px-4 py-6 lg:px-6 space-y-6' : 'space-y-6'}>
        {portalError && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <span>{portalError}</span>
            <button onClick={() => setPortalError('')} className="text-xs font-semibold underline">Fermer</button>
          </div>
        )}

        {lastPlacedOrder && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm text-emerald-900">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
              <div>
                <p className="font-bold">
                  Commande {lastPlacedOrder.order_number} enregistrée avec succès ({fmtAmount(lastPlacedOrder.total)} {currency})
                </p>
                <p className="text-xs text-emerald-700">
                  Votre commande a été transmise à {brandName} et est en attente de validation.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {customer && (
                <button
                  onClick={() => {
                    void exportPortalOrderPdf({
                      order: lastPlacedOrder,
                      customer,
                      settings,
                      tenantName,
                      currency,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Bon de commande PDF
                </button>
              )}
              <button
                onClick={() => {
                  setActiveTab('orders');
                  setLastPlacedOrder(null);
                }}
                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600 whitespace-nowrap"
              >
                Suivre ma commande
              </button>
            </div>
          </div>
        )}

        {loadingData ? (
          <div className="space-y-4 animate-pulse">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {[0, 1, 2, 3].map(i => (
                <div key={i} className="h-24 rounded-xl bg-slate-200/70" />
              ))}
            </div>
            <div className="h-64 rounded-xl bg-slate-200/50" />
          </div>
        ) : !customer ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            Fiche client introuvable.
          </div>
        ) : (
          <>
            {/* ── TAB 1: OVERVIEW (SUIVI DU COMPTE) ── */}
            {activeTab === 'overview' && (
              <div className="space-y-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                      Bonjour, {customer.name}
                    </h1>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {[
                        customer.type === 'entreprise' ? 'Compte Entreprise' : 'Compte Particulier',
                        customer.code ? `Réf. ${customer.code}` : null,
                        assignedLocName ? `Point de vente : ${assignedLocName}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => {
                        setActiveTab('billing');
                        setBillingSubTab('statement');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      Relevé de compte
                    </button>
                    <button
                      onClick={() => setActiveTab('catalog')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
                    >
                      <Plus className="h-4 w-4" />
                      Passer une commande
                    </button>
                  </div>
                </div>

                {/* KPI Strip */}
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">Total facturé</p>
                    <p className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
                      {fmtAmount(accountStats.totalInvoiced)}{' '}
                      <span className="text-xs font-normal text-slate-400">{currency}</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">Total réglé</p>
                    <p className="mt-1.5 text-xl font-bold text-emerald-600 tabular-nums">
                      {fmtAmount(accountStats.totalPaid)}{' '}
                      <span className="text-xs font-normal text-slate-400">{currency}</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">Solde dû (Reste à payer)</p>
                    <p className={`mt-1.5 text-xl font-bold tabular-nums ${
                      accountStats.balanceDue > 0 ? 'text-rose-600' : 'text-slate-900'
                    }`}>
                      {fmtAmount(accountStats.balanceDue)}{' '}
                      <span className="text-xs font-normal text-slate-400">{currency}</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">Commandes en cours</p>
                    <p className="mt-1.5 text-xl font-bold text-blue-600 tabular-nums">
                      {accountStats.activeOrdersCount}
                    </p>
                  </div>
                </div>

                {/* Two-column recent activity */}
                <div className="grid gap-6 lg:grid-cols-2">
                  {/* Recent Orders */}
                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
                      <h2 className="text-sm font-bold text-slate-900">Dernières commandes</h2>
                      <button
                        onClick={() => setActiveTab('orders')}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-500"
                      >
                        Tout voir
                      </button>
                    </div>
                    {orders.length === 0 ? (
                      <div className="px-5 py-10 text-center text-sm text-slate-400">
                        Aucune commande passée pour le moment.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {orders.slice(0, 5).map(ord => (
                          <div key={ord.id} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50/70">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 truncate">
                                {ord.order_number}
                              </p>
                              <p className="text-xs text-slate-500">
                                {fmtDate(ord.date)} · {(ord.items ?? []).length} article{(ord.items ?? []).length > 1 ? 's' : ''} · {ORDER_STATUS_LABELS[ord.status]}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-sm font-bold text-slate-900 tabular-nums">
                                {fmtAmount(ord.total)} {currency}
                              </p>
                              <button
                                onClick={() => {
                                  setActiveTab('orders');
                                  setExpandedOrderId(ord.id);
                                }}
                                className="text-xs font-medium text-blue-600 hover:underline"
                              >
                                Détails
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Unpaid / Recent Invoices */}
                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
                      <h2 className="text-sm font-bold text-slate-900">Factures à régler & récentes</h2>
                      <button
                        onClick={() => {
                          setActiveTab('billing');
                          setBillingSubTab('invoices');
                        }}
                        className="text-xs font-semibold text-blue-600 hover:text-blue-500"
                      >
                        Tout voir
                      </button>
                    </div>
                    {invoices.length === 0 ? (
                      <div className="px-5 py-10 text-center text-sm text-slate-400">
                        Aucune facture enregistrée sur ce compte.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {invoices
                          .filter(i => i.status !== 'annulee')
                          .slice(0, 5)
                          .map(inv => (
                            <div key={inv.id} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50/70">
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-slate-900 truncate">
                                  {inv.invoice_number}
                                </p>
                                <p className="text-xs text-slate-500">
                                  {fmtDate(inv.date)} · {STATUS_LABELS[inv.status]}
                                  {inv.due_date ? ` · Éch. ${fmtDate(inv.due_date)}` : ''}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="text-sm font-bold text-slate-900 tabular-nums">
                                  {fmtAmount(inv.total)} {currency}
                                </p>
                                {inv.balance_due > 0 && inv.status !== 'brouillon' ? (
                                  <p className="text-xs font-semibold text-rose-600 tabular-nums">
                                    Reste : {fmtAmount(inv.balance_due)} {currency}
                                  </p>
                                ) : (
                                  <p className="text-xs text-emerald-600">Soldée</p>
                                )}
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ── TAB 2: CATALOG & ORDERING (PASSER UNE COMMANDE) ── */}
            {activeTab === 'catalog' && (
              <div className="grid gap-6 lg:grid-cols-12 items-start">
                {/* Left 8 cols: Product Catalog */}
                <div className="lg:col-span-8 space-y-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h1 className="text-lg font-bold text-slate-900">Catalogue des articles</h1>
                      <p className="text-xs text-slate-500">
                        Sélectionnez vos articles et quantités pour composer votre commande
                      </p>
                    </div>

                    {/* Point de vente selector if customer isn't locked or multiple boutiques exist */}
                    {activeLocations.length > 1 && !customer.location_id && (
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-slate-400 shrink-0" />
                        <select
                          value={selectedLocationId ?? ''}
                          onChange={e => {
                            setSelectedLocationId(e.target.value || null);
                            void refetchProducts();
                          }}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
                        >
                          {activeLocations.map(loc => (
                            <option key={loc.id} value={loc.id}>{loc.name}</option>
                          ))}
                        </select>
                      </div>
                    )}
                    {assignedLocName && customer.location_id && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                        <MapPin className="h-3.5 w-3.5 text-blue-600" />
                        {assignedLocName}
                      </span>
                    )}
                  </div>

                  {/* Search + Family Filters */}
                  <div className="space-y-3">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        placeholder="Rechercher un article par désignation, référence ou code-barres…"
                        className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                      />
                    </div>

                    {families.length > 0 && (
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                        <button
                          onClick={() => setSelectedFamilyId('all')}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                            selectedFamilyId === 'all'
                              ? 'bg-slate-900 text-white'
                              : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          Tous ({sellableProducts.length})
                        </button>
                        {families.map(fam => {
                          const count = sellableProducts.filter(p => p.family_id === fam.id).length;
                          if (count === 0) return null;
                          return (
                            <button
                              key={fam.id}
                              onClick={() => setSelectedFamilyId(fam.id)}
                              className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                                selectedFamilyId === fam.id
                                  ? 'bg-slate-900 text-white'
                                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              {fam.name} ({count})
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Product Grid */}
                  {productsLoading ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {[0, 1, 2, 3].map(i => (
                        <div key={i} className="h-32 rounded-xl bg-slate-200/60 animate-pulse" />
                      ))}
                    </div>
                  ) : filteredCatalog.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-white py-12 text-center text-sm text-slate-400">
                      Aucun article trouvé pour cette recherche.
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {filteredCatalog.map(prod => {
                        const inCart = cart.find(c => c.productId === prod.id);
                        const outOfStock = prod.track_stock && prod.stock_quantity <= 0;
                        const metaParts = [
                          prod.reference ? `Réf. ${prod.reference}` : null,
                          prod.unit || 'unité',
                          prod.weight ? `${prod.weight} kg` : null,
                        ].filter(Boolean);

                        return (
                          <div
                            key={prod.id}
                            className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300"
                          >
                            <div className="flex items-start gap-3">
                              {prod.photo_url ? (
                                <img
                                  src={prod.photo_url}
                                  alt={prod.name}
                                  className="h-14 w-14 rounded-lg object-cover border border-slate-100 shrink-0"
                                />
                              ) : (
                                <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-slate-100 text-slate-400 shrink-0">
                                  <Package className="h-6 w-6" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                                  {prod.name}
                                </p>
                                <p className="mt-0.5 text-xs text-slate-400 truncate">
                                  {metaParts.join(' · ')}
                                </p>
                                <p className={`mt-1 text-xs font-medium ${
                                  outOfStock ? 'text-amber-600' : 'text-emerald-600'
                                }`}>
                                  {prod.track_stock
                                    ? outOfStock
                                      ? 'Sur commande (stock épuisé)'
                                      : `Disponible (${prod.stock_quantity} en stock)`
                                    : 'Disponible'}
                                </p>
                              </div>
                            </div>

                            <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                              <div>
                                <span className="text-base font-bold text-slate-900 tabular-nums">
                                  {fmtAmount(prod.price)}
                                </span>{' '}
                                <span className="text-xs text-slate-500">{currency}</span>
                              </div>

                              {inCart ? (
                                <div className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50/60 p-0.5">
                                  <button
                                    type="button"
                                    onClick={() => addToCart(prod, -1)}
                                    className="flex h-7 w-7 items-center justify-center rounded-md bg-white text-slate-700 hover:bg-slate-100"
                                  >
                                    <Minus className="h-3.5 w-3.5" />
                                  </button>
                                  <input
                                    type="number"
                                    min={1}
                                    value={inCart.quantity}
                                    onChange={e => setCartItemQty(prod.id, parseInt(e.target.value, 10) || 0)}
                                    className="w-11 bg-transparent text-center text-xs font-bold text-blue-900 tabular-nums focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => addToCart(prod, 1)}
                                    className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-600 text-white hover:bg-blue-500"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => addToCart(prod, 1)}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  Ajouter
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Right 4 cols: Order Cart Summary */}
                <div className={`lg:col-span-4 ${showCartDrawer ? 'block' : 'hidden lg:block'}`}>
                  <form
                    onSubmit={handleSubmitOrder}
                    className="sticky top-20 rounded-xl border border-slate-200 bg-white overflow-hidden"
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <ShoppingCart className="h-4 w-4 text-blue-600" />
                        <h2 className="text-sm font-bold text-slate-900">Votre commande</h2>
                      </div>
                      {cart.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setCart([])}
                          className="text-xs font-medium text-slate-400 hover:text-red-600"
                        >
                          Vider
                        </button>
                      )}
                    </div>

                    {cart.length === 0 ? (
                      <div className="px-5 py-10 text-center">
                        <p className="text-sm font-medium text-slate-500">Votre panier est vide</p>
                        <p className="mt-1 text-xs text-slate-400">
                          Cliquez sur « Ajouter » sur les articles souhaités.
                        </p>
                      </div>
                    ) : (
                      <div className="p-5 space-y-4">
                        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 -mx-5 px-5">
                          {cart.map(item => (
                            <div key={item.productId} className="py-2.5 flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-slate-900 truncate">{item.name}</p>
                                <p className="text-[11px] text-slate-500 tabular-nums">
                                  {fmtAmount(item.unitPrice)} {currency} × {item.quantity}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-xs font-bold text-slate-900 tabular-nums">
                                  {fmtAmount(item.unitPrice * item.quantity)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setCartItemQty(item.productId, 0)}
                                  className="text-slate-400 hover:text-red-500"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Contact & Delivery Notes */}
                        <div className="space-y-2.5 border-t border-slate-100 pt-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Interlocuteur / Réceptionnaire
                            </label>
                            <input
                              type="text"
                              value={contactName}
                              onChange={e => setContactName(e.target.value)}
                              placeholder="Nom du contact"
                              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Téléphone
                              </label>
                              <input
                                type="text"
                                value={contactPhone}
                                onChange={e => setContactPhone(e.target.value)}
                                placeholder="Téléphone"
                                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                E-mail
                              </label>
                              <input
                                type="email"
                                value={contactEmail}
                                onChange={e => setContactEmail(e.target.value)}
                                placeholder="E-mail"
                                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Instructions / Livraison (optionnel)
                            </label>
                            <textarea
                              rows={2}
                              value={orderNotes}
                              onChange={e => setOrderNotes(e.target.value)}
                              placeholder="Date souhaitée, lieu de livraison, précision…"
                              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none resize-none"
                            />
                          </div>
                        </div>

                        {/* Total & Submit */}
                        <div className="border-t border-slate-200 pt-3 space-y-3">
                          <div className="flex items-baseline justify-between">
                            <span className="text-xs font-semibold text-slate-600">
                              Total ({cartCount} article{cartCount > 1 ? 's' : ''})
                            </span>
                            <span className="text-lg font-extrabold text-slate-900 tabular-nums">
                              {fmtAmount(cartTotal)} {currency}
                            </span>
                          </div>
                          <button
                            type="submit"
                            disabled={submittingOrder}
                            className="w-full rounded-xl bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50 transition-colors"
                          >
                            {submittingOrder ? 'Transmission en cours…' : 'Valider ma commande'}
                          </button>
                        </div>
                      </div>
                    )}
                  </form>
                </div>
              </div>
            )}

            {/* ── TAB 3: MES COMMANDES ── */}
            {activeTab === 'orders' && (
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h1 className="text-lg font-bold text-slate-900">Mes commandes</h1>
                    <p className="text-xs text-slate-500">
                      Suivez l’état d’avancement de vos commandes et téléchargez vos bons de commande
                    </p>
                  </div>
                  <button
                    onClick={() => setActiveTab('catalog')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Nouvelle commande
                  </button>
                </div>

                {/* Order Status Filter */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {([
                    { id: 'all', label: `Toutes (${orders.length})` },
                    { id: 'brouillon', label: `En attente (${orders.filter(o => o.status === 'brouillon').length})` },
                    { id: 'validee', label: `Validées (${orders.filter(o => o.status === 'validee').length})` },
                    { id: 'convertie', label: `Facturées (${orders.filter(o => o.status === 'convertie').length})` },
                    { id: 'annulee', label: `Annulées (${orders.filter(o => o.status === 'annulee').length})` },
                  ] as const).map(f => (
                    <button
                      key={f.id}
                      onClick={() => setOrderFilter(f.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        orderFilter === f.id
                          ? 'bg-slate-900 text-white'
                          : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {filteredOrders.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white py-12 text-center text-sm text-slate-400">
                    Aucune commande dans cette catégorie.
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                    {filteredOrders.map(ord => {
                      const expanded = expandedOrderId === ord.id;
                      const statusColor =
                        ord.status === 'validee'
                          ? 'text-blue-700 bg-blue-50'
                          : ord.status === 'convertie'
                            ? 'text-emerald-700 bg-emerald-50'
                            : ord.status === 'annulee'
                              ? 'text-slate-500 bg-slate-100'
                              : 'text-amber-700 bg-amber-50';
                      const statusLabel =
                        ord.status === 'brouillon'
                          ? 'En attente de validation'
                          : ord.status === 'convertie'
                            ? 'Facturée'
                            : ORDER_STATUS_LABELS[ord.status];

                      return (
                        <div key={ord.id}>
                          <div
                            onClick={() => setExpandedOrderId(expanded ? null : ord.id)}
                            className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 cursor-pointer hover:bg-slate-50/70 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2.5">
                                <span className="font-mono text-sm font-bold text-slate-900">
                                  {ord.order_number}
                                </span>
                                <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${statusColor}`}>
                                  {statusLabel}
                                </span>
                              </div>
                              <p className="mt-0.5 text-xs text-slate-500">
                                {fmtDate(ord.date)} · {(ord.items ?? []).length} ligne{(ord.items ?? []).length > 1 ? 's' : ''}
                                {ord.notes ? ` · ${ord.notes.replace('[Portail Client] ', '')}` : ''}
                              </p>
                            </div>

                            <div className="flex items-center gap-4 shrink-0">
                              <span className="text-sm font-bold text-slate-900 tabular-nums">
                                {fmtAmount(ord.total)} {currency}
                              </span>
                              {expanded ? (
                                <ChevronUp className="h-4 w-4 text-slate-400" />
                              ) : (
                                <ChevronDown className="h-4 w-4 text-slate-400" />
                              )}
                            </div>
                          </div>

                          {expanded && (
                            <div className="border-t border-slate-100 bg-slate-50/50 px-5 py-4 space-y-4">
                              <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="border-b border-slate-200 text-slate-500">
                                      <th className="py-2 text-left font-semibold">Article</th>
                                      <th className="py-2 text-right font-semibold">Qté</th>
                                      <th className="py-2 text-right font-semibold">Prix unitaire</th>
                                      <th className="py-2 text-right font-semibold">Montant</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-200/60">
                                    {(ord.items ?? []).map(it => (
                                      <tr key={it.id}>
                                        <td className="py-2 font-medium text-slate-800">{it.description}</td>
                                        <td className="py-2 text-right tabular-nums text-slate-700">{it.quantity}</td>
                                        <td className="py-2 text-right tabular-nums text-slate-600">
                                          {fmtAmount(it.unit_price)} {currency}
                                        </td>
                                        <td className="py-2 text-right font-semibold tabular-nums text-slate-900">
                                          {fmtAmount(it.quantity * it.unit_price)} {currency}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={busyPdfId === ord.id}
                                    onClick={async () => {
                                      setBusyPdfId(ord.id);
                                      try {
                                        await exportPortalOrderPdf({
                                          order: ord,
                                          customer,
                                          settings,
                                          tenantName,
                                          currency,
                                        });
                                      } finally {
                                        setBusyPdfId(null);
                                      }
                                    }}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                    {busyPdfId === ord.id ? 'Génération…' : 'Bon de commande PDF'}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleReorder(ord)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-600 hover:bg-blue-50 whitespace-nowrap"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                    Commander à nouveau
                                  </button>
                                </div>

                                {ord.status === 'brouillon' && (
                                  <div>
                                    {confirmCancelOrderId === ord.id ? (
                                      <div className="inline-flex items-center gap-2">
                                        <span className="text-xs text-slate-600">Confirmer l’annulation ?</span>
                                        <button
                                          type="button"
                                          disabled={cancellingOrderId === ord.id}
                                          onClick={() => void handleCancelOrder(ord.id)}
                                          className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-500"
                                        >
                                          {cancellingOrderId === ord.id ? 'Annulation…' : 'Oui, annuler'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmCancelOrderId(null)}
                                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600"
                                        >
                                          Non
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmCancelOrderId(ord.id)}
                                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 whitespace-nowrap"
                                      >
                                        <XCircle className="h-3.5 w-3.5" />
                                        Annuler la commande
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ── TAB 4: FACTURES, RÈGLEMENTS & RELEVÉ DE COMPTE ── */}
            {activeTab === 'billing' && (
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h1 className="text-lg font-bold text-slate-900">Factures, règlements & relevé</h1>
                    <p className="text-xs text-slate-500">
                      Consultez vos pièces comptables et exportez votre relevé de compte en PDF
                    </p>
                  </div>

                  {/* Sub-view selector */}
                  <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 self-start">
                    {([
                      { id: 'invoices', label: `Factures (${invoices.length})` },
                      { id: 'payments', label: `Règlements (${payments.length})` },
                      { id: 'statement', label: 'Relevé de compte' },
                    ] as const).map(st => (
                      <button
                        key={st.id}
                        onClick={() => setBillingSubTab(st.id)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                          billingSubTab === st.id
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sub-tab A: Invoices */}
                {billingSubTab === 'invoices' && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                      {([
                        { id: 'all', label: 'Toutes' },
                        { id: 'unpaid', label: 'À régler' },
                        { id: 'paid', label: 'Payées' },
                        { id: 'quote', label: 'Devis' },
                      ] as const).map(f => (
                        <button
                          key={f.id}
                          onClick={() => setInvoiceFilter(f.id)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                            invoiceFilter === f.id
                              ? 'bg-blue-600 text-white'
                              : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                      {filteredInvoices.length === 0 ? (
                        <p className="py-12 text-center text-sm text-slate-400">Aucune pièce trouvée.</p>
                      ) : (
                        filteredInvoices.map(inv => {
                          const expanded = expandedInvoiceId === inv.id;
                          const items = invoiceItemsMap[inv.id] ?? [];
                          return (
                            <div key={inv.id}>
                              <div
                                onClick={() => void toggleInvoiceExpand(inv.id)}
                                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 cursor-pointer hover:bg-slate-50/70"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-sm font-bold text-blue-600">
                                      {inv.invoice_number}
                                    </span>
                                    <span className="text-xs font-medium text-slate-600">
                                      · {inv.is_credit_note ? 'Avoir' : STATUS_LABELS[inv.status]}
                                    </span>
                                  </div>
                                  <p className="text-xs text-slate-500">
                                    Émise le {fmtDate(inv.date)}
                                    {inv.due_date ? ` · Échéance ${fmtDate(inv.due_date)}` : ''}
                                  </p>
                                </div>

                                <div className="flex items-center gap-4 shrink-0">
                                  <div className="text-right">
                                    <p className="text-sm font-bold text-slate-900 tabular-nums">
                                      {fmtAmount(inv.total)} {currency}
                                    </p>
                                    {inv.status !== 'brouillon' && inv.status !== 'annulee' && !inv.is_credit_note && (
                                      <p className={`text-xs font-semibold tabular-nums ${
                                        inv.balance_due > 0 ? 'text-rose-600' : 'text-emerald-600'
                                      }`}>
                                        {inv.balance_due > 0
                                          ? `Solde : ${fmtAmount(inv.balance_due)} ${currency}`
                                          : 'Payée'}
                                      </p>
                                    )}
                                  </div>
                                  {expanded ? (
                                    <ChevronUp className="h-4 w-4 text-slate-400" />
                                  ) : (
                                    <ChevronDown className="h-4 w-4 text-slate-400" />
                                  )}
                                </div>
                              </div>

                              {expanded && (
                                <div className="border-t border-slate-100 bg-slate-50/50 px-5 py-4 space-y-3">
                                  <div className="overflow-x-auto">
                                    <table className="w-full text-xs">
                                      <thead>
                                        <tr className="border-b border-slate-200 text-slate-500">
                                          <th className="py-2 text-left font-semibold">Désignation</th>
                                          <th className="py-2 text-right font-semibold">Qté</th>
                                          <th className="py-2 text-right font-semibold">P.U.</th>
                                          <th className="py-2 text-right font-semibold">Total</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-200/60">
                                        {items.map(it => (
                                          <tr key={it.id}>
                                            <td className="py-2 text-slate-800">{it.description}</td>
                                            <td className="py-2 text-right tabular-nums">{it.quantity}</td>
                                            <td className="py-2 text-right tabular-nums">
                                              {fmtAmount(it.unit_price)} {currency}
                                            </td>
                                            <td className="py-2 text-right font-semibold tabular-nums text-slate-900">
                                              {fmtAmount(it.total)} {currency}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                  <div className="flex justify-end">
                                    <button
                                      type="button"
                                      disabled={busyPdfId === inv.id}
                                      onClick={async () => {
                                        setBusyPdfId(inv.id);
                                        try {
                                          const loaded = await ensureInvoiceItems(inv.id);
                                          await exportPortalInvoicePdf({
                                            invoice: inv,
                                            items: loaded,
                                            customer,
                                            settings,
                                            tenantName,
                                            currency,
                                          });
                                        } finally {
                                          setBusyPdfId(null);
                                        }
                                      }}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                    >
                                      <Download className="h-3.5 w-3.5" />
                                      {busyPdfId === inv.id ? 'Export PDF…' : 'Télécharger PDF'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* Sub-tab B: Payments */}
                {billingSubTab === 'payments' && (
                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    {payments.length === 0 ? (
                      <p className="py-12 text-center text-sm text-slate-400">Aucun règlement enregistré.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500">
                              <th className="px-4 py-3 text-left">Date</th>
                              <th className="px-4 py-3 text-left">Mode</th>
                              <th className="px-4 py-3 text-left">Facture liée</th>
                              <th className="px-4 py-3 text-left">Référence / Note</th>
                              <th className="px-4 py-3 text-right">Montant</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {payments.map(p => (
                              <tr key={p.id} className="hover:bg-slate-50/60">
                                <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{fmtDate(p.payment_date)}</td>
                                <td className="px-4 py-3 text-slate-800 font-medium">{METHOD_LABELS[p.method] || p.method}</td>
                                <td className="px-4 py-3 font-mono text-xs text-blue-600">{p.invoice?.invoice_number || '—'}</td>
                                <td className="px-4 py-3 text-xs text-slate-500">{p.notes || '—'}</td>
                                <td className="px-4 py-3 text-right font-semibold text-emerald-600 tabular-nums whitespace-nowrap">
                                  +{fmtAmount(p.amount)} {currency}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* Sub-tab C: Chronological Statement */}
                {billingSubTab === 'statement' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex flex-wrap items-end gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">Du</label>
                          <input
                            type="date"
                            value={stmtStart}
                            onChange={e => setStmtStart(e.target.value)}
                            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-800"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">Au</label>
                          <input
                            type="date"
                            value={stmtEnd}
                            onChange={e => setStmtEnd(e.target.value)}
                            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-800"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busyPdfId === 'stmt'}
                        onClick={async () => {
                          setBusyPdfId('stmt');
                          try {
                            await exportPortalStatementPdf({
                              customer,
                              rows: statementData.rows,
                              openingBalance: statementData.openingBalance,
                              startDate: stmtStart,
                              endDate: stmtEnd,
                              settings,
                              tenantName,
                              currency,
                            });
                          } finally {
                            setBusyPdfId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {busyPdfId === 'stmt' ? 'Export PDF…' : 'Exporter le relevé PDF'}
                      </button>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500">
                              <th className="px-4 py-3 text-left">Date</th>
                              <th className="px-4 py-3 text-left">Référence</th>
                              <th className="px-4 py-3 text-left">Opération</th>
                              <th className="px-4 py-3 text-right">Débit</th>
                              <th className="px-4 py-3 text-right">Crédit</th>
                              <th className="px-4 py-3 text-right">Solde dû</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            <tr className="bg-slate-50/40 font-medium">
                              <td className="px-4 py-2.5 text-xs text-slate-500">{fmtDate(stmtStart)}</td>
                              <td className="px-4 py-2.5 text-xs text-slate-400">—</td>
                              <td className="px-4 py-2.5 text-xs font-semibold text-slate-700">Solde reporté antérieur</td>
                              <td className="px-4 py-2.5 text-right text-xs text-slate-400">—</td>
                              <td className="px-4 py-2.5 text-right text-xs text-slate-400">—</td>
                              <td className="px-4 py-2.5 text-right text-xs font-bold text-slate-900 tabular-nums">
                                {fmtAmount(statementData.openingBalance)} {currency}
                              </td>
                            </tr>
                            {statementData.rows.length === 0 ? (
                              <tr>
                                <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">
                                  Aucun mouvement sur cette période.
                                </td>
                              </tr>
                            ) : (
                              statementData.rows.map((r, idx) => (
                                <tr key={`${r.ref}-${idx}`} className="hover:bg-slate-50/60">
                                  <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{fmtDate(r.date)}</td>
                                  <td className="px-4 py-3 font-mono text-xs text-blue-600">{r.ref}</td>
                                  <td className="px-4 py-3 text-xs text-slate-800">{r.label}</td>
                                  <td className="px-4 py-3 text-right text-xs font-medium text-slate-800 tabular-nums whitespace-nowrap">
                                    {r.debit > 0 ? `${fmtAmount(r.debit)} ${currency}` : '—'}
                                  </td>
                                  <td className="px-4 py-3 text-right text-xs font-medium text-emerald-600 tabular-nums whitespace-nowrap">
                                    {r.credit > 0 ? `${fmtAmount(r.credit)} ${currency}` : '—'}
                                  </td>
                                  <td className={`px-4 py-3 text-right text-xs font-bold tabular-nums whitespace-nowrap ${
                                    r.balance > 0 ? 'text-rose-600' : 'text-slate-900'
                                  }`}>
                                    {fmtAmount(r.balance)} {currency}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── TAB 5: MON COMPTE / PROFIL ── */}
            {activeTab === 'profile' && (
              <div className="grid gap-6 lg:grid-cols-2">
                <form
                  onSubmit={handleSaveProfile}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
                >
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Coordonnées du compte client</h2>
                    <p className="text-xs text-slate-500">
                      {customer.name}
                      {customer.code ? ` · Code ${customer.code}` : ''}
                      {customer.ncc ? ` · NCC ${customer.ncc}` : ''}
                    </p>
                  </div>

                  {profileSavedMsg && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
                      {profileSavedMsg}
                    </div>
                  )}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="label">Téléphone</label>
                      <input
                        type="text"
                        className="input"
                        value={profileForm.phone}
                        onChange={e => setProfileForm(f => ({ ...f, phone: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className="label">E-mail</label>
                      <input
                        type="email"
                        className="input"
                        value={profileForm.email}
                        onChange={e => setProfileForm(f => ({ ...f, email: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className="label">Adresse</label>
                      <input
                        type="text"
                        className="input"
                        value={profileForm.address}
                        onChange={e => setProfileForm(f => ({ ...f, address: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className="label">Ville</label>
                      <input
                        type="text"
                        className="input"
                        value={profileForm.city}
                        onChange={e => setProfileForm(f => ({ ...f, city: e.target.value }))}
                      />
                    </div>
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={savingProfile}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                    >
                      {savingProfile ? 'Enregistrement…' : 'Enregistrer mes coordonnées'}
                    </button>
                  </div>
                </form>

                <div className="space-y-6">
                  {/* Interlocuteurs */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                    <h2 className="text-base font-bold text-slate-900">Interlocuteurs enregistrés</h2>
                    {contacts.length === 0 ? (
                      <p className="text-xs text-slate-400">Aucun interlocuteur secondaire enregistré.</p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {contacts.map(c => (
                          <div key={c.id} className="py-2.5 first:pt-0 last:pb-0">
                            <p className="text-sm font-semibold text-slate-900">
                              {c.name}
                              {c.title ? <span className="font-normal text-slate-500"> · {c.title}</span> : null}
                            </p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                              {c.phone && (
                                <span className="inline-flex items-center gap-1">
                                  <Phone className="h-3 w-3" /> {c.phone}
                                </span>
                              )}
                              {c.email && (
                                <span className="inline-flex items-center gap-1">
                                  <Mail className="h-3 w-3" /> {c.email}
                                </span>
                              )}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Password change (only when logged in directly as client) */}
                  {mode === 'client' && (
                    <form
                      onSubmit={handleUpdatePassword}
                      className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
                    >
                      <h2 className="text-base font-bold text-slate-900">Modifier mon mot de passe</h2>
                      {passwordMsg && (
                        <div className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                          passwordMsg.type === 'ok'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-red-200 bg-red-50 text-red-700'
                        }`}>
                          {passwordMsg.text}
                        </div>
                      )}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="label">Nouveau mot de passe</label>
                          <input
                            type="password"
                            className="input"
                            placeholder="6 caractères minimum"
                            value={newPassword}
                            onChange={e => setNewPassword(e.target.value)}
                          />
                        </div>
                        <div>
                          <label className="label">Confirmer</label>
                          <input
                            type="password"
                            className="input"
                            placeholder="Répéter le mot de passe"
                            value={confirmPassword}
                            onChange={e => setConfirmPassword(e.target.value)}
                          />
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={savingPassword}
                          className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          {savingPassword ? 'Mise à jour…' : 'Mettre à jour le mot de passe'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
