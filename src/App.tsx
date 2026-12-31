import { useState, useMemo, useCallback, useEffect } from 'react';
import { Menu, MapPin, Building2, Wifi, WifiOff, RefreshCw, Cloud, CheckCircle2, AlertCircle, ShieldAlert } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { Dashboard } from './components/Dashboard';
import { InvoicesPage } from './components/InvoicesPage';
import { InvoiceForm } from './components/InvoiceForm';
import { InvoiceDetail } from './components/InvoiceDetail';
import { OrdersPage } from './components/OrdersPage';
import { OrderForm } from './components/OrderForm';
import { OrderDetail } from './components/OrderDetail';
import { CustomersPage } from './components/CustomersPage';
import { CustomerDetail } from './components/CustomerDetail';
import { ProductsPage } from './components/ProductsPage';
import { SettingsPage } from './components/SettingsPage';
import { PosPage } from './components/PosPage';
import { StockPage } from './components/StockPage';
import { InventoryPage } from './components/InventoryPage';
import { CaisseClosingPage } from './components/CaisseClosingPage';
import { AccountingPage } from './components/AccountingPage';
import { CashOpsPage } from './components/CashOpsPage';
import { ApprovisionnementPage } from './components/ApprovisionnementPage';
import DeconditioningPage from './components/DeconditioningPage';
import { StatementPage } from './components/StatementPage';
import AdminUsersPage from './components/AdminUsersPage';
import CommerciauxPage from './components/CommerciauxPage';
import PriceTypesPage from './components/PriceTypesPage';
import StockTransferPage from './components/StockTransferPage';
import DotationsPage from './components/DotationsPage';
import AuthPage from './components/AuthPage';
import PendingApproval from './components/PendingApproval';
import { TenantsPage } from './components/TenantsPage';
import { LicensesPage } from './components/LicensesPage';
import { LicenseExpired } from './components/LicenseExpired';
import { PendingSalesPage } from './components/PendingSalesPage';
import { InvoiceReportPage } from './components/InvoiceReportPage';
import { SalesSummaryPage } from './components/SalesSummaryPage';
import { PaymentJournalPage } from './components/PaymentJournalPage';
import { CustomerPortalView } from './components/CustomerPortalView';
import { CustomerPortalAdminPage } from './components/CustomerPortalAdminPage';
import { PWAInstallButton } from './components/PWAInstallButton';
import { PWAInstallHost } from './components/PWAInstallHost';
import { useAuth } from './hooks/useAuth';
import { useInvoices } from './hooks/useInvoices';
import { useCustomers } from './hooks/useCustomers';
import { useProducts } from './hooks/useProducts';
import { useProductFamilies } from './hooks/useProductFamilies';
import { useSettings } from './hooks/useSettings';
import { useSalesContracts } from './hooks/useSalesContracts';
import { usePayments } from './hooks/usePayments';
import { usePosSales } from './hooks/usePosSales';
import { useStock } from './hooks/useStock';
import { useSalesLocations } from './hooks/useSalesLocations';
import { useCommerciaux } from './hooks/useCommerciaux';
import { useHeldCarts } from './hooks/useHeldCarts';
import { useCaisses } from './hooks/useCaisses';
import { usePriceTypes } from './hooks/usePriceTypes';
import { useStockTransfers } from './hooks/useStockTransfers';
import { useDotations } from './hooks/useDotations';
import { useCaisseClosing } from './hooks/useCaisseClosing';
import { useApprovisionnement } from './hooks/useApprovisionnement';
import { useOrders } from './hooks/useOrders';
import { useSupplierPayments } from './hooks/useSupplierPayments';
import { useDeconditioning } from './hooks/useDeconditioning';
import { useOnlineStatus, useManualOffline } from './hooks/useOnlineStatus';
import { setManualOffline, toggleManualOffline } from './lib/offlineMode';
import { useOfflineQueue } from './hooks/useOfflineQueue';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { usePwaUpdate } from './hooks/usePwaUpdate';
import { ensureLocalBridgeRunning } from './lib/directPrint';
import { supabase, isSupabaseConfigured } from './lib/supabase';
import { setMeta as cacheMeta, getMeta as getCachedMeta } from './lib/offlineDb';
import {
  isCompanyLicenseActive,
  isCompanyLicenseSuspended,
  resolveLocationLicense,
  type TenantLicenseSnapshot,
} from './lib/license';

export type Route =
  | { page: 'dashboard' }
  | { page: 'pos' }
  | { page: 'caisse-closing' }
  | { page: 'accounting' }
  | { page: 'cash-ops' }
  | { page: 'invoices' }
  | { page: 'invoice-form'; customerId?: string; editId?: string }
  | { page: 'invoice-detail'; id: string }
  | { page: 'orders' }
  | { page: 'order-form'; customerId?: string; editId?: string }
  | { page: 'order-detail'; id: string }
  | { page: 'customers' }
  | { page: 'customer-detail'; id: string }
  | { page: 'client-portal'; customerId?: string }
  | { page: 'products' }
  | { page: 'stock' }
  | { page: 'inventory' }
  | { page: 'stock-transfers' }
  | { page: 'dotations' }
  | { page: 'approvisionnement'; highlightNoteId?: string }
  | { page: 'deconditionnement' }
  | { page: 'statement-client' }
  | { page: 'statement-supplier' }
  | { page: 'settings' }
  | { page: 'commerciaux' }
  | { page: 'price-types' }
  | { page: 'admin-users' }
  | { page: 'tenants' }
  | { page: 'licenses' }
  | { page: 'pending-sales' }
  | { page: 'invoice-report' }
  | { page: 'sales-summary' }
  | { page: 'payment-journal' };

function AppShell({
  profile,
  signOut,
  tenantName,
  tenantLicense,
  tenantLicenseLoaded,
  onRefreshLicense,
  onRefreshProfile,
}: {
  profile: import('./types').UserProfile;
  signOut: () => Promise<{ hadPendingData: boolean }>;
  tenantName: string | null;
  tenantLicense: TenantLicenseSnapshot | null;
  tenantLicenseLoaded: boolean;
  onRefreshLicense: () => Promise<void>;
  onRefreshProfile: () => Promise<void>;
}) {
  const [route, setRoute] = useState<Route>(() => {
    const defaultRoute: Route =
      profile.role === 'super_admin' ? { page: 'tenants' } :
      profile.role === 'auditeur_fne' ? { page: 'invoices' } :
      profile.role === 'caissier' ? { page: 'pos' } :
      profile.role === 'gerant'   ? { page: 'pos' } :
      profile.role === 'commercial' ? { page: 'orders' } :
      { page: 'dashboard' };

    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('page');
      if (param) {
        try {
          window.history.replaceState({}, '', window.location.pathname);
        } catch {
          // ignore history errors
        }
        const role = profile.role;
        if (param === 'pos' && (role === 'admin' || role === 'super_admin' || role === 'caissier' || role === 'gerant' || role === 'controleur')) {
          return { page: 'pos' };
        }
        if (param === 'orders' && (role === 'admin' || role === 'super_admin' || role === 'caissier' || role === 'gerant' || role === 'commercial')) {
          return { page: 'orders' };
        }
        if (param === 'invoices' && (role === 'admin' || role === 'super_admin' || role === 'caissier' || role === 'gerant' || role === 'commercial' || role === 'controleur' || role === 'auditeur_fne')) {
          return { page: 'invoices' };
        }
        if (param === 'stock' && (role === 'admin' || role === 'super_admin' || role === 'gerant' || role === 'commercial' || role === 'caissier')) {
          return { page: 'stock' };
        }
      }
    }
    return defaultRoute;
  });
  const [mobileOpen, setMobileOpen] = useState(false);

  const isSuperAdmin = profile.role === 'super_admin';
  const isAdmin = profile.role === 'admin' || isSuperAdmin;
  const isAuditeurFne = profile.role === 'auditeur_fne';

  const [tenantsList, setTenantsList] = useState<{ id: string; name: string }[]>([]);
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(profile.tenant_id ?? null);

  useEffect(() => {
    if (!isSuperAdmin) return;
    supabase
      .from('tenants')
      .select('id, name')
      .order('name')
      .then(({ data }) => {
        const list = (data ?? []) as { id: string; name: string }[];
        setTenantsList(list);
        setSelectedTenantId(prev => prev ?? profile.tenant_id ?? list[0]?.id ?? null);
      });
  }, [isSuperAdmin, profile.tenant_id]);

  const effectiveTenantId = profile.tenant_id ?? selectedTenantId;
  const effectiveTenantName =
    tenantName ?? (isSuperAdmin ? (tenantsList.find(t => t.id === effectiveTenantId)?.name ?? null) : null);

  // Non-admin users are locked to their assigned location; admins can switch
  const [activeLocationId, setActiveLocationId] = useState<string | null>(
    isAdmin ? null : (profile.location_id ?? null)
  );

  const { locations, loading: locationsLoading, refetch: refetchLocations } = useSalesLocations(effectiveTenantId);
  const activeLocations = useMemo(() => locations.filter(l => l.active), [locations]);
  const effectivePosLocationId = useMemo(
    () => activeLocationId ?? profile.location_id ?? (activeLocations.length === 1 ? activeLocations[0].id : null),
    [activeLocationId, profile.location_id, activeLocations],
  );

  const { commerciaux, loading: commLoading, fetch: fetchCommerciaux, save: saveCommercial, remove: removeCommercial } = useCommerciaux(activeLocationId, effectiveTenantId);
  const { heldCarts, fetch: fetchHeldCarts, save: saveHeldCart, remove: removeHeldCart } = useHeldCarts(effectivePosLocationId);
  const { priceTypes, loading: ptLoading, fetch: fetchPriceTypes, save: savePriceType, remove: removePriceType, saveProductPrices, fetchLocationProductPrices, saveLocationProductPrices } = usePriceTypes(effectiveTenantId);
  const { transfers, loading: transfersLoading, fetch: fetchTransfers, create: createTransfer, validate: validateTransfer, cancel: cancelTransfer } = useStockTransfers(activeLocationId, effectiveTenantId);
  const { services: dotationServices, dotations, loading: dotationsLoading, fetch: fetchDotations, saveService: saveDotationService, removeService: removeDotationService, createDotation } = useDotations(activeLocationId, effectiveTenantId);
  const {
    suppliers: appSuppliers, deliveryNotes: appDeliveryNotes, loading: appLoading, refetch: refetchApprovisionnement,
    saveSupplier: saveAppSupplier, removeSupplier: removeAppSupplier,
    createDeliveryNote: createDeliveryNote, validateDeliveryNote: validateDeliveryNote, deleteDeliveryNote: deleteDeliveryNote,
  } = useApprovisionnement(activeLocationId, effectiveTenantId);

  const { invoices, loading: invLoading, fetchOne, create, update, applyPayment, remove: removeInvoice, createCreditNote, refetch: refetchInvoices, returnInvoiceItems } = useInvoices(activeLocationId, effectiveTenantId, isAuditeurFne);
  const { orders, fetchOne: fetchOneOrder, create: createOrder, update: updateOrder, remove: removeOrder, removeItem: removeOrderItem, convertToCashReceipt, markItemsPrinted, refetch: refetchOrders } = useOrders(activeLocationId, effectiveTenantId);
  const { customers, loading: custLoading, save: saveCustomer, remove: removeCustomer, refetch: refetchCustomers, fetchContacts, saveContact, removeContact } = useCustomers(activeLocationId, effectiveTenantId);
  const { products, save: saveProduct, remove: removeProduct, bulkImport, refetch: refetchProducts, refreshProduct, fetchProductLocations, saveProductLocations, fetchProductSuppliers, saveProductSuppliers } = useProducts(activeLocationId, effectiveTenantId);
  const { families, refetch: refetchFamilies, saveFamily, removeFamily } = useProductFamilies(effectiveTenantId);
  const { settings, refetch: refetchSettings, save: saveSettings } = useSettings(effectiveTenantId);
  const { contracts: salesContracts } = useSalesContracts(effectiveTenantId);
  const activeContract = salesContracts.find(c => c.is_active) ?? null;
  const { fetchForCustomer, record: recordPayment } = usePayments();
  const { fetchForSupplier: fetchSupplierPayments, record: recordSupplierPayment, remove: removeSupplierPayment } = useSupplierPayments(effectiveTenantId);
  const { sales: posSales, fetchSales, fetchSaleForOrder, createSale, settleSale, updateSalePaymentMethod, deleteSale, returnSaleItems } = usePosSales(effectivePosLocationId, effectiveTenantId);
  const { movements, loading: movementsLoading, fetchMovements, addMovement, validateInventory } = useStock(activeLocationId);
  const { caisses, activeCaisse, refetch: refetchCaisses, openCaisse, closeCaisse, deleteCaisse } = useCaisses(effectivePosLocationId);
  const { closings, loading: closingsLoading, fetchClosings, computeExpected, computeProductSales, computePosJournal, computeInvoiceJournal, computePaymentSummary, computeCashSummary, saveClosing, caisseId: caisseClosingCaisseId, setCaisseId: setCaisseClosingCaisseId } = useCaisseClosing(effectivePosLocationId, effectiveTenantId);
  const { deconditionings, loading: decondLoading, fetch: fetchDeconditionings, execute: executeDeconditioning } = useDeconditioning(activeLocationId);
  const openCaissesAll = useMemo(
    () => caisses.filter(c => c.status === 'ouverte'),
    [caisses],
  );
  const myOpenCaisses = useMemo(
    () => caisses.filter(c => c.status === 'ouverte' && c.user_id === activeCaisse?.user_id),
    [caisses, activeCaisse],
  );

  const manualOffline = useManualOffline();
  const isOnline = useOnlineStatus();

  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const {
    queuedSales,
    queuedCustomers,
    queuedOps,
    totalPendingCount,
    errorCount,
    lastSyncedAt,
    syncing,
    syncNow,
    cancelSale,
    cancelCustomer,
    cancelOp,
    retryItem,
  } = useOfflineQueue(
    effectiveTenantId,
    effectivePosLocationId,
    isOnline,
    ({ syncedCount }) => {
      setSyncNotice(`${syncedCount} élément${syncedCount > 1 ? 's' : ''} synchronisé${syncedCount > 1 ? 's' : ''} avec succès`);
    },
  );

  useEffect(() => {
    if (!syncNotice) return;
    const t = setTimeout(() => setSyncNotice(null), 4500);
    return () => clearTimeout(t);
  }, [syncNotice]);

  useRealtimeSync(!isSuperAdmin, isOnline, {
    refetchProducts,
    refetchFamilies,
    refetchPriceTypes: fetchPriceTypes,
    refetchCustomers,
    refetchInvoices,
    refetchOrders,
    refetchPosSales: fetchSales,
    refetchCaisses,
    refetchHeldCarts: fetchHeldCarts,
    refetchCommerciaux: fetchCommerciaux,
    refetchLocations,
    refetchSettings,
    refetchMovements: fetchMovements,
    refetchTransfers: fetchTransfers,
    refetchApprovisionnement,
    refetchDotations: fetchDotations,
    refetchDeconditionings: fetchDeconditionings,
    refetchClosings: fetchClosings,
    refetchTenantInfo: () => { void onRefreshLicense(); },
    refetchProfile: () => { void onRefreshProfile(); },
  });

  const currency = settings?.currency ?? 'FCFA';

  useEffect(() => { fetchSales(); }, [fetchSales]);
  useEffect(() => { fetchCommerciaux(); }, [fetchCommerciaux]);
  useEffect(() => { fetchHeldCarts(); }, [fetchHeldCarts]);
  useEffect(() => { fetchPriceTypes(); }, [fetchPriceTypes]);
  useEffect(() => { fetchTransfers(); }, [fetchTransfers]);
  useEffect(() => {
    const onLicenseUpdated = () => { void refetchLocations(); };
    window.addEventListener('stocklite:license-updated', onLicenseUpdated);
    return () => window.removeEventListener('stocklite:license-updated', onLicenseUpdated);
  }, [refetchLocations]);

  const invoiceSummary = useMemo(() => {
    const map: Record<string, { total: number; paid: number; balance: number }> = {};
    for (const inv of invoices) {
      if (!map[inv.customer_id]) map[inv.customer_id] = { total: 0, paid: 0, balance: 0 };
      map[inv.customer_id].total += inv.total;
      map[inv.customer_id].paid += inv.amount_paid;
      map[inv.customer_id].balance += inv.balance_due;
    }
    return map;
  }, [invoices]);

  const lowStockCount = useMemo(() =>
    products.filter(p => p.track_stock && p.active && p.stock_quantity <= p.stock_min).length,
    [products]
  );

  const fetchCustomerInvoices = useCallback(async (customerId: string) => {
    const { data } = await supabase
      .from('invoices')
      .select('*')
      .eq('customer_id', customerId)
      .order('date', { ascending: false });
    return (data ?? []) as import('./types').Invoice[];
  }, []);

  function navigate(r: Route) {
    const safeRoute: Route =
      isAuditeurFne && r.page !== 'invoices' && r.page !== 'invoice-detail'
        ? { page: 'invoices' }
        : r;
    setRoute(safeRoute);
    setMobileOpen(false);
    window.scrollTo(0, 0);
  }

  async function handleAddMovement(payload: Parameters<typeof addMovement>[0]) {
    await addMovement(payload);
    refetchProducts();
  }

  async function handleValidateOrder(orderId: string, caisseOverride?: import('./types').Caisse) {
    const targetOrder = orders.find(o => o.id === orderId) ?? (await fetchOneOrder(orderId));
    const resolvedCaisse =
      caisseOverride ??
      (activeCaisse &&
      (!targetOrder?.location_id || !activeCaisse.location_id || activeCaisse.location_id === targetOrder.location_id)
        ? activeCaisse
        : null) ??
      openCaissesAll.find(
        c => !targetOrder?.location_id || !c.location_id || c.location_id === targetOrder.location_id,
      ) ??
      null;
    if (!resolvedCaisse) {
      throw new Error('Une caisse doit être ouverte avant de valider une commande.');
    }
    const resolvedLocId =
      targetOrder?.location_id ??
      resolvedCaisse.location_id ??
      effectivePosLocationId ??
      activeLocations[0]?.id ??
      null;
    const sale = await convertToCashReceipt(orderId, createSale, {
      caisse_id: resolvedCaisse.id,
      tenders: [],
      validateFirst: true,
      products,
      location_id: resolvedLocId,
    });
    if (sale) {
      await Promise.all([refetchProducts(), fetchSales()]);
    }
    return sale;
  }

  async function handleConvertOrderToReceipt(
    orderId: string,
    payload: { caisse_id: string; tenders: import('./hooks/usePosSales').TenderInput[]; notes?: string },
  ) {
    const selectedCaisse =
      (activeCaisse?.id === payload.caisse_id ? activeCaisse : null) ??
      openCaissesAll.find(c => c.id === payload.caisse_id) ??
      null;
    const targetOrder = orders.find(o => o.id === orderId) ?? (await fetchOneOrder(orderId));
    const resolvedLocId =
      targetOrder?.location_id ??
      selectedCaisse?.location_id ??
      effectivePosLocationId ??
      activeLocations[0]?.id ??
      null;
    const sale = await convertToCashReceipt(orderId, createSale, {
      caisse_id: payload.caisse_id,
      tenders: payload.tenders,
      notes: payload.notes,
      products,
      location_id: resolvedLocId,
    });
    if (sale) {
      await Promise.all([refetchProducts(), fetchSales()]);
    }
    return sale;
  }

  const isCaissier = profile.role === 'caissier';
  const isGerant   = profile.role === 'gerant';
  const isCommercial = profile.role === 'commercial';
  const isControleur = profile.role === 'controleur';

  const loading = invLoading || custLoading;

  function renderPage() {
    // Strict isolation for auditeur_fne: certified FNE invoices only (read-only)
    if (isAuditeurFne && route.page !== 'invoices' && route.page !== 'invoice-detail') {
      return (
        <InvoicesPage
          invoices={invoices}
          onNavigate={navigate}
          recordPayment={recordPayment}
          refetchInvoices={refetchInvoices}
          currency={currency}
          readOnly
          certifiedOnly
        />
      );
    }

    // Route guards by role — gérant has full boutique access (all except settings/admin-users)
    if (route.page === 'dashboard'    && !isAdmin && !isGerant && !isControleur)  return null;
    if (route.page === 'settings'     && !isAdmin)               return null;
    if (route.page === 'licenses'     && !isAdmin && !isGerant)  return null;
    if (route.page === 'admin-users'  && !isAdmin && !isSuperAdmin)   return null;
    if (route.page === 'pos'          && !isAdmin && !isCaissier && !isGerant && !isControleur) return null;
    if (route.page === 'accounting'   && !isAdmin && !isGerant)  return null;
    if (route.page === 'caisse-closing' && !isAdmin && !isCaissier && !isGerant && !isControleur) return null;
    if (route.page === 'cash-ops'     && !isAdmin && !isCaissier && !isGerant && !isControleur) return null;
    if (route.page === 'invoices'     && !isAdmin && !isCaissier && !isGerant && !isCommercial && !isControleur && !isAuditeurFne) return null;
    if (route.page === 'invoice-report' && !isAdmin && !isGerant && !isControleur) return null;
    if (route.page === 'payment-journal' && !isAdmin && !isCaissier && !isGerant && !isControleur) return null;
    if (route.page === 'invoice-form' && !isAdmin && !isCaissier && !isGerant && !isCommercial && !isControleur) return null;
    if (route.page === 'invoice-detail' && !isAdmin && !isCaissier && !isGerant && !isCommercial && !isControleur && !isAuditeurFne) return null;
    if (route.page === 'orders'      && !isAdmin && !isCaissier && !isGerant && !isCommercial) return null;
    if (route.page === 'order-form'  && !isAdmin && !isCaissier && !isGerant && !isCommercial) return null;
    if (route.page === 'order-detail' && !isAdmin && !isCaissier && !isGerant && !isCommercial) return null;
    if (route.page === 'customers'    && !isAdmin && !isCaissier && !isGerant && !isCommercial) return null;
    if (route.page === 'customer-detail' && !isAdmin && !isCaissier && !isGerant && !isCommercial) return null;
    if (route.page === 'client-portal' && !isAdmin && !isCaissier && !isGerant && !isCommercial) return null;
    if (route.page === 'stock'          && !isAdmin && !isGerant && !isCommercial && !isCaissier)  return null;
    if (route.page === 'inventory'     && !isAdmin && !isGerant)  return null;
    if (route.page === 'products'       && !isAdmin && !isGerant && !isCommercial)  return null;
    if (route.page === 'commerciaux'    && !isAdmin && !isGerant)  return null;
    if (route.page === 'price-types'    && !isAdmin && !isGerant)  return null;
    if (route.page === 'stock-transfers'&& !isAdmin && !isGerant)  return null;
    if (route.page === 'dotations'      && !isAdmin && !isGerant)  return null;
    if (route.page === 'approvisionnement' && !isAdmin && !isGerant && !isCommercial) return null;
    if (route.page === 'deconditionnement' && !isAdmin && !isGerant) return null;

    if (loading && (route.page === 'dashboard')) {
      return (
        <div className="space-y-4 animate-pulse">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[...Array(4)].map((_, i) => <div key={i} className="h-28 rounded-xl bg-gray-200/60" />)}
          </div>
          <div className="h-64 rounded-xl bg-gray-100" />
        </div>
      );
    }

    switch (route.page) {
      case 'dashboard':
        return (
          <Dashboard
            invoices={invoices}
            customers={customers}
            products={products}
            posSales={posSales}
            currency={currency}
            onNavigate={navigate}
            suppliers={appSuppliers}
            locations={isAdmin ? activeLocations : activeLocations.filter(l => l.id === effectivePosLocationId)}
            activeLocationId={effectivePosLocationId}
            existingNotesCount={appDeliveryNotes.length}
            companyName={settings?.name}
            canManageSupply={isAdmin || isGerant || isCommercial}
            onCreateSupplyRequest={createDeliveryNote}
            onSaveSupplier={saveAppSupplier}
          />
        );

      case 'pos':
        return (
          <PosPage
            posSales={posSales}
            products={products}
            customers={customers}
            settings={settings}
            families={families}
            commerciaux={commerciaux}
            heldCarts={heldCarts}
            priceTypes={priceTypes}
            locationId={effectivePosLocationId}
            locations={activeLocations}
            onLocationChange={isAdmin ? setActiveLocationId : undefined}
            activeCaisseId={activeCaisse?.id ?? null}
            caisseOpenedAt={activeCaisse?.opened_at ?? null}
            caisseOpeningAmount={activeCaisse?.opening_amount ?? null}
            openCaisses={myOpenCaisses}
            onOpenCaisse={async input => { await openCaisse(input); }}
            onCloseCaisse={async (caisseId, input) => { await closeCaisse(caisseId, input); }}
            onCreateSale={async input => {
              const sale = await createSale(input);
              if (isOnline) refetchProducts();
              return sale;
            }}
            onSettleSale={settleSale}
            onHoldCart={saveHeldCart}
            onDeleteHeldCart={removeHeldCart}
            isAdmin={isAdmin}
            onDeleteSale={isAdmin ? async saleId => {
              await deleteSale(saleId);
              if (isOnline) refetchProducts();
            } : undefined}
            manualOffline={manualOffline}
            isOnline={isOnline}
            pendingCount={totalPendingCount}
            onToggleManualOffline={() => { toggleManualOffline(); }}
            {...(isAdmin || isSuperAdmin || isGerant ? {
              onReturnSaleItems: async (saleId: string, returns: { item_id: string; product_id: string | null; quantity: number }[], reason: string) => {
                await returnSaleItems(saleId, returns, reason);
                refetchProducts();
              }
            } : {})}
          />
        );

      case 'stock':
        return (
          <StockPage
            products={products}
            families={families}
            priceTypes={priceTypes}
            currency={currency}
            companyName={settings?.name}
            onAddMovement={handleAddMovement}
            fetchMovements={fetchMovements}
            movements={movements}
            movementsLoading={movementsLoading}
            locations={locations}
            activeLocationId={activeLocationId}
            readOnly={isCaissier || isCommercial}
            showPurchasePrice={isAdmin || isSuperAdmin || isGerant || isCommercial}
          />
        );

      case 'inventory':
        return (
          <InventoryPage
            products={products}
            onValidate={async entries => {
              await validateInventory(entries);
              refetchProducts();
            }}
          />
        );

      case 'invoices':
        return (
          <InvoicesPage
            invoices={invoices}
            onNavigate={navigate}
            recordPayment={recordPayment}
            refetchInvoices={refetchInvoices}
            currency={currency}
            readOnly={isAuditeurFne}
            certifiedOnly={isAuditeurFne}
          />
        );

      case 'invoice-report':
        return <InvoiceReportPage invoices={invoices} currency={currency} />;

      case 'sales-summary':
        return (
          <SalesSummaryPage
            settings={settings}
            locationId={activeLocationId}
            computeProductSales={computeProductSales}
            families={families}
          />
        );

      case 'payment-journal':
        return (
          <PaymentJournalPage
            invoices={invoices}
            customers={customers}
            suppliers={appSuppliers}
            settings={settings}
            locationId={activeLocationId}
            currency={currency}
            onNavigate={navigate}
          />
        );

      case 'invoice-form':
        return (
          <InvoiceForm
            customers={customers}
            products={products}
            preselectedCustomerId={route.customerId}
            editId={route.editId}
            fetchOne={fetchOne}
            onSave={create}
            onUpdate={update}
            onNavigate={navigate}
            onCreateProduct={saveProduct}
            onSaveProductPrices={async (productId, prices) => {
              await saveProductPrices(productId, prices);
              await refetchProducts();
            }}
            onSaveLocationProductPrices={async (productId, entries, removedIds) => {
              await saveLocationProductPrices(productId, entries, removedIds);
              await refetchProducts();
            }}
            families={families}
            priceTypes={priceTypes}
            locationId={activeLocationId}
            locations={locations}
            fetchCustomerContacts={fetchContacts}
          />
        );

      case 'invoice-detail':
        return (
          <InvoiceDetail
            invoiceId={route.id}
            settings={settings}
            activeContract={activeContract}
            fetchOne={fetchOne}
            onUpdateStatus={update}
            onNavigate={navigate}
            recordPayment={recordPayment}
            readOnly={isAuditeurFne}
            {...(!isAuditeurFne ? {
              onCreateCreditNote: async id => {
                const avoir = await createCreditNote(id);
                if (avoir) navigate({ page: 'invoice-detail', id: avoir.id });
              }
            } : {})}
            {...(isAdmin || isSuperAdmin ? {
              onDelete: async id => {
                await removeInvoice(id);
                navigate({ page: 'invoices' });
              }
            } : {})}
            {...(isAdmin || isSuperAdmin || isGerant ? {
              onReturnInvoiceItems: async (invoiceId: string, returns: { item_id: string; product_id: string | null; quantity: number }[], reason: string) => {
                await returnInvoiceItems(invoiceId, returns, reason);
                refetchProducts();
              }
            } : {})}
            refetchInvoices={refetchInvoices}
          />
        );

      case 'orders':
        return (
          <OrdersPage
            orders={orders}
            products={products}
            families={families}
            settings={settings}
            onNavigate={navigate}
            canValidate={isAdmin || isGerant || isCaissier}
            onValidate={handleValidateOrder}
            onConvertToReceipt={handleConvertOrderToReceipt}
            onSettleSale={settleSale}
            onFindSaleForOrder={fetchSaleForOrder}
            onUpdateSalePaymentMethod={updateSalePaymentMethod}
            onMarkItemsPrinted={markItemsPrinted}
            activeCaisse={activeCaisse}
            openCaisses={openCaissesAll}
            onOpenCaisse={openCaisse}
            locations={isAdmin ? activeLocations : activeLocations.filter(l => l.id === effectivePosLocationId)}
            activeLocationId={effectivePosLocationId}
            posSales={posSales}
            {...(isAdmin || isSuperAdmin ? {
              onDelete: async id => { await removeOrder(id); }
            } : {})}
          />
        );

      case 'order-form':
        return (
          <OrderForm
            customers={customers}
            products={products}
            commerciaux={commerciaux}
            families={families}
            settings={settings}
            preselectedCustomerId={route.customerId}
            editId={route.editId}
            fetchOne={fetchOneOrder}
            onSave={createOrder}
            onUpdate={updateOrder}
            onMarkItemsPrinted={markItemsPrinted}
            onNavigate={navigate}
            defaultCommercialId={profile.commercial_id ?? null}
            fetchCustomerContacts={fetchContacts}
          />
        );

      case 'order-detail':
        return (
          <OrderDetail
            orderId={route.id}
            fetchOne={fetchOneOrder}
            onNavigate={navigate}
            canValidate={isAdmin || isGerant || isCaissier}
            onValidate={handleValidateOrder}
            onConvertToReceipt={handleConvertOrderToReceipt}
            onSettleSale={settleSale}
            onFindSaleForOrder={fetchSaleForOrder}
            onUpdateSalePaymentMethod={updateSalePaymentMethod}
            families={families}
            products={products}
            settings={settings}
            onMarkItemsPrinted={markItemsPrinted}
            onRemoveItem={removeOrderItem}
            activeCaisse={activeCaisse}
            openCaisses={openCaissesAll}
            onOpenCaisse={openCaisse}
            locations={isAdmin ? activeLocations : activeLocations.filter(l => l.id === effectivePosLocationId)}
            activeLocationId={effectivePosLocationId}
            posSales={posSales}
          />
        );

      case 'customers':
        return (
          <CustomersPage
            customers={customers}
            invoiceSummary={invoiceSummary}
            onSave={saveCustomer}
            onRemove={removeCustomer}
            onNavigate={navigate}
            canDelete={!isCommercial}
            locationId={activeLocationId}
            locations={isAdmin ? locations : locations.filter(l => l.id === activeLocationId)}
          />
        );

      case 'customer-detail': {
        const customer = customers.find(c => c.id === route.id);
        if (!customer) return <div className="py-20 text-center text-slate-500">Client introuvable.</div>;
        return (
          <CustomerDetail
            customer={customer}
            onNavigate={navigate}
            fetchInvoices={fetchCustomerInvoices}
            recordPayment={recordPayment}
            applyPaymentToInvoice={applyPayment}
            fetchPayments={fetchForCustomer}
            fetchContacts={fetchContacts}
            onSaveContact={saveContact}
            onRemoveContact={removeContact}
          />
        );
      }

      case 'client-portal':
        return (
          <CustomerPortalAdminPage
            customers={customers}
            orders={orders}
            invoiceSummary={invoiceSummary}
            currency={currency}
            tenantId={effectiveTenantId}
            tenantName={effectiveTenantName ?? settings?.name ?? null}
            initialCustomerId={route.customerId}
            canManageCredentials={isAdmin}
            onSaveCustomer={saveCustomer}
            onRefetchCustomers={refetchCustomers}
            onRefetchOrders={refetchOrders}
          />
        );

      case 'caisse-closing':
        return (
          <CaisseClosingPage
            settings={settings}
            isAdmin={isAdmin}
            computeExpected={computeExpected}
            computeProductSales={computeProductSales}
            computePosJournal={computePosJournal}
            computeInvoiceJournal={computeInvoiceJournal}
            computePaymentSummary={computePaymentSummary}
            computeCashSummary={computeCashSummary}
            saveClosing={saveClosing}
            closings={closings}
            loading={closingsLoading}
            fetchClosings={fetchClosings}
            caisses={caisses}
            caisseId={caisseClosingCaisseId}
            onCaisseChange={setCaisseClosingCaisseId}
            onCloseCaisse={async (caisseId, input) => { await closeCaisse(caisseId, input); }}
            activeCaisseId={activeCaisse?.id ?? null}
            onDeleteCaisse={isAdmin ? async caisseId => { await deleteCaisse(caisseId); } : undefined}
          />
        );

      case 'accounting':
        return <AccountingPage settings={settings} locationId={activeLocationId} />;

      case 'cash-ops':
        return <CashOpsPage settings={settings} locationId={effectivePosLocationId} activeCaisseId={activeCaisse?.id ?? null} caisseStatus={activeCaisse?.status ?? null} tenantId={effectiveTenantId} />;

      case 'products':
        return (
          <ProductsPage
            products={products}
            families={families}
            priceTypes={priceTypes}
            suppliers={appSuppliers}
            onSave={saveProduct}
            onRefreshProduct={refreshProduct}
            onSavePrices={saveProductPrices}
            onRemove={removeProduct}
            onSaveFamily={saveFamily}
            onRemoveFamily={removeFamily}
            onBulkImport={async (rows, locId, onProgress) => {
              const res = await bulkImport(rows, locId, onProgress);
              await refetchProducts();
              return res;
            }}
            onFetchProductLocations={fetchProductLocations}
            onSaveProductLocations={saveProductLocations}
            onFetchLocationProductPrices={fetchLocationProductPrices}
            onSaveLocationProductPrices={saveLocationProductPrices}
            onFetchProductSuppliers={fetchProductSuppliers}
            onSaveProductSuppliers={saveProductSuppliers}
            currency={currency}
            locationId={activeLocationId}
            locations={locations}
            tenantId={effectiveTenantId}
          />
        );

      case 'settings':
        return (
          <SettingsPage
            settings={settings}
            onSave={saveSettings}
            tenantId={effectiveTenantId}
            activeContract={activeContract}
            onOpenLicenses={!isSuperAdmin ? () => navigate({ page: 'licenses' }) : undefined}
          />
        );

      case 'licenses':
        return (
          <LicensesPage
            tenantId={effectiveTenantId}
            tenantName={effectiveTenantName}
            tenantLicense={tenantLicense}
            locations={locations}
            canRenew={isAdmin}
            onRefreshLicense={async () => {
              await Promise.all([onRefreshLicense(), refetchLocations()]);
            }}
          />
        );

      case 'price-types':
        return (
          <PriceTypesPage
            priceTypes={priceTypes}
            locations={locations}
            activeLocationId={activeLocationId}
            loading={ptLoading}
            onSave={async payload => {
              await savePriceType(payload);
              await refetchProducts();
            }}
            onRemove={async id => {
              await removePriceType(id);
              await refetchProducts();
            }}
          />
        );

      case 'stock-transfers':
        return (
          <StockTransferPage
            products={products}
            locations={locations}
            transfers={transfers}
            companyName={settings?.name}
            loading={transfersLoading}
            onCreate={async input => {
              await createTransfer(input);
              await refetchProducts();
            }}
            onValidate={async id => {
              await validateTransfer(id);
              await refetchProducts();
            }}
            onCancel={async id => {
              await cancelTransfer(id);
            }}
          />
        );

      case 'dotations':
        return (
          <DotationsPage
            products={products}
            locations={locations}
            services={dotationServices}
            dotations={dotations}
            loading={dotationsLoading}
            activeLocationId={activeLocationId}
            onSaveService={saveDotationService}
            onRemoveService={removeDotationService}
            onCreateDotation={createDotation}
            onAfterDotation={refetchProducts}
          />
        );

      case 'approvisionnement':
        return (
          <ApprovisionnementPage
            settings={settings}
            products={products}
            locationId={activeLocationId}
            locations={isAdmin ? locations : locations.filter(l => l.id === activeLocationId)}
            suppliers={appSuppliers}
            deliveryNotes={appDeliveryNotes}
            loading={appLoading}
            initialExpandedNoteId={route.highlightNoteId ?? null}
            onSaveSupplier={saveAppSupplier}
            onRemoveSupplier={removeAppSupplier}
            onCreateNote={createDeliveryNote}
            onValidateNote={validateDeliveryNote}
            onDeleteNote={deleteDeliveryNote}
            onRecordSupplierPayment={recordSupplierPayment}
            onRemoveSupplierPayment={removeSupplierPayment}
          />
        );

      case 'deconditionnement':
        return (
          <DeconditioningPage
            products={products}
            locations={locations}
            deconditionings={deconditionings}
            loading={decondLoading}
            onExecute={async input => {
              await executeDeconditioning(input);
              refetchProducts();
            }}
            activeLocationId={activeLocationId}
          />
        );

      case 'statement-client':
        return (
          <StatementPage
            mode="client"
            customers={customers}
            suppliers={appSuppliers}
            deliveryNotes={appDeliveryNotes}
            onNavigate={navigate}
            fetchInvoices={fetchCustomerInvoices}
            fetchPayments={fetchForCustomer}
            currency={currency}
          />
        );

      case 'statement-supplier':
        return (
          <StatementPage
            mode="supplier"
            customers={customers}
            suppliers={appSuppliers}
            deliveryNotes={appDeliveryNotes}
            onNavigate={navigate}
            fetchInvoices={fetchCustomerInvoices}
            fetchPayments={fetchForCustomer}
            fetchSupplierPayments={fetchSupplierPayments}
            currency={currency}
          />
        );

      case 'admin-users':
        return <AdminUsersPage currentUserId={profile.id} tenantId={effectiveTenantId} />;

      case 'tenants':
        return <TenantsPage />;

      case 'pending-sales':
        return (
          <PendingSalesPage
            queuedSales={queuedSales}
            queuedCustomers={queuedCustomers}
            queuedOps={queuedOps}
            isOnline={isOnline}
            pendingCount={totalPendingCount}
            errorCount={errorCount}
            lastSyncedAt={lastSyncedAt}
            syncing={syncing}
            onSync={syncNow}
            onCancelSale={async localId => {
              await cancelSale(localId);
              refetchProducts();
            }}
            onCancelCustomer={cancelCustomer}
            onCancelOp={cancelOp}
            onRetryItem={retryItem}
            currency={currency}
          />
        );

      case 'commerciaux':
        return (
          <CommerciauxPage
            commerciaux={commerciaux}
            loading={commLoading}
            onSave={saveCommercial}
            onRemove={removeCommercial}
            locations={locations}
            activeLocationId={activeLocationId}
          />
        );

      default:
        return null;
    }
  }

  // License enforcement with strict precedence:
  // Suspended company overrides everything; otherwise active company license overrides per-boutique licenses.
  const companyLicenseIsSuspended = isCompanyLicenseSuspended(tenantLicense);
  const companyLicenseIsActive = isCompanyLicenseActive(tenantLicense);
  const licensedLocations = useMemo(
    () => activeLocations.filter(loc => resolveLocationLicense(tenantLicense, loc).isLicensed),
    [activeLocations, tenantLicense],
  );
  const selectedLocationObj = useMemo(
    () => (activeLocationId ? locations.find(l => l.id === activeLocationId) ?? null : null),
    [locations, activeLocationId],
  );
  const assignedLocationObj = useMemo(
    () => (profile.location_id ? locations.find(l => l.id === profile.location_id) ?? profile.location ?? null : null),
    [locations, profile.location_id, profile.location],
  );

  const shouldCheckLicense = !isSuperAdmin && Boolean(profile.tenant_id) && tenantLicenseLoaded && !locationsLoading;

  if (shouldCheckLicense && companyLicenseIsSuspended) {
    return (
      <LicenseExpired
        tenantId={profile.tenant_id}
        tenantName={effectiveTenantName ?? undefined}
        expiresAt={tenantLicense?.license_expires_at ?? null}
        locations={locations}
        canRenew={false}
        isSuspended
        onRefresh={async () => { await Promise.all([onRefreshLicense(), refetchLocations()]); }}
        onSignOut={async () => { await signOut(); }}
      />
    );
  }

  if (shouldCheckLicense && !companyLicenseIsActive) {
    // Non-admin user assigned to a specific boutique: blocked if that boutique has no active license
    if (!isAdmin && assignedLocationObj) {
      const eff = resolveLocationLicense(tenantLicense, assignedLocationObj);
      if (!eff.isLicensed) {
        return (
          <LicenseExpired
            tenantId={profile.tenant_id}
            tenantName={effectiveTenantName ?? undefined}
            locationName={assignedLocationObj.name}
            expiresAt={eff.expiresAt}
            locations={locations}
            canRenew={false}
            isSuspended={eff.health === 'suspended'}
            onRefresh={async () => { await Promise.all([onRefreshLicense(), refetchLocations()]); }}
            onSignOut={async () => { await signOut(); }}
          />
        );
      }
    }

    // Company has no active company license and no licensed boutique at all
    if (licensedLocations.length === 0) {
      return (
        <LicenseExpired
          tenantId={profile.tenant_id}
          tenantName={effectiveTenantName ?? undefined}
          locationName={!isAdmin ? (assignedLocationObj?.name ?? null) : null}
          expiresAt={tenantLicense?.license_expires_at ?? null}
          locations={locations}
          canRenew={isAdmin}
          onRefresh={async () => { await Promise.all([onRefreshLicense(), refetchLocations()]); }}
          onSignOut={async () => { await signOut(); }}
        />
      );
    }
  }

  const isSelectedLocationExpiredForAdmin =
    shouldCheckLicense &&
    !companyLicenseIsActive &&
    isAdmin &&
    selectedLocationObj != null &&
    !resolveLocationLicense(tenantLicense, selectedLocationObj).isLicensed &&
    route.page !== 'licenses' &&
    route.page !== 'settings' &&
    route.page !== 'admin-users';

  const isPosPage = route.page === 'pos' || route.page === 'order-form';

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-slate-50">
      <Sidebar
        route={route}
        onNavigate={navigate}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        lowStockCount={lowStockCount}
        profile={profile}
        onSignOut={async () => { await signOut(); }}
        locations={locations}
        activeLocationId={activeLocationId}
        onLocationChange={isAdmin ? setActiveLocationId : undefined}
        tenantName={effectiveTenantName}
        pendingCount={totalPendingCount}
        errorCount={errorCount}
        manualOffline={manualOffline}
        onToggleManualOffline={() => { toggleManualOffline(); }}
      />

      <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
        <div className="flex min-h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 pt-safe lg:hidden no-print">
          <div className="flex items-center min-w-0">
            <button onClick={() => setMobileOpen(true)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0">
              <Menu className="h-5 w-5" />
            </button>
            <div className="ml-2.5 flex flex-col leading-tight min-w-0">
              <span className="text-sm font-extrabold text-slate-900">Stock<span className="text-blue-600">lite</span></span>
              {effectiveTenantName && (
                <span className="text-[10px] font-semibold text-slate-400 truncate max-w-[130px]">{effectiveTenantName}</span>
              )}
              {!isAdmin && profile.location && (
                <span className="text-[10px] font-semibold text-blue-600 truncate max-w-[130px]">{profile.location.name}</span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isSuperAdmin && tenantsList.length > 0 && (
              <select
                value={effectiveTenantId ?? ''}
                onChange={e => {
                  setSelectedTenantId(e.target.value || null);
                  setActiveLocationId(null);
                }}
                className="max-w-[130px] rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-700"
              >
                {tenantsList.map(t => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            )}
            <PWAInstallButton variant="mobile-header" />
          </div>
        </div>

        {isAdmin && (
          <div className="hidden lg:flex h-14 items-center justify-between border-b border-slate-200 bg-white px-6 no-print">
            <div className="flex flex-col leading-tight">
              <span className="text-sm font-extrabold text-slate-900">Stock<span className="text-blue-600">lite</span></span>
              {effectiveTenantName && (
                <span className="text-[10px] font-semibold text-slate-400">{effectiveTenantName}</span>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <PWAInstallButton variant="header" />
              {isSuperAdmin && tenantsList.length > 0 && (
                <div className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1">
                  <Building2 className="h-3.5 w-3.5 text-slate-500" />
                  <select
                    value={effectiveTenantId ?? ''}
                    onChange={e => {
                      setSelectedTenantId(e.target.value || null);
                      setActiveLocationId(null);
                    }}
                    className="bg-transparent text-xs font-bold text-slate-700 focus:outline-none"
                  >
                    {tenantsList.map(t => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1.5">
                <MapPin className="h-3.5 w-3.5 text-blue-600" />
                <span className="text-xs font-bold text-blue-700">
                  {activeLocationId
                    ? (locations.find(l => l.id === activeLocationId)?.name ?? 'Boutique')
                    : 'Toutes les boutiques'}
                </span>
              </div>
            </div>
          </div>
        )}

        <main className={`flex-1 min-h-0 bg-slate-50 ${isPosPage ? 'overflow-hidden' : 'overflow-y-auto p-5 lg:p-7'}`}>
          <div className={isPosPage ? 'flex h-full min-h-0 flex-col' : 'mx-auto max-w-6xl'}>
            {profile.role === 'admin' && !profile.tenant_id && (
              <div className="mb-4 flex items-center justify-between gap-3 flex-wrap rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 no-print">
                <div className="flex items-center gap-2.5">
                  <AlertCircle className="h-4.5 w-4.5 shrink-0 text-amber-600" />
                  <span>
                    <strong>Aucune entreprise rattachée à votre compte administrateur.</strong> Demandez au Super Administrateur de rattacher votre compte à votre entreprise dans <em>Entreprises</em> afin de pouvoir enregistrer vos données.
                  </span>
                </div>
                <button
                  onClick={() => { void onRefreshProfile(); }}
                  className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition"
                >
                  Actualiser mon profil
                </button>
              </div>
            )}
            {syncNotice && (
              <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900 no-print">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span className="font-semibold">{syncNotice}</span>
                </div>
                <button
                  onClick={() => setSyncNotice(null)}
                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-900"
                >
                  Fermer
                </button>
              </div>
            )}

            {(!isOnline || (!isAuditeurFne && totalPendingCount > 0)) && route.page !== 'pending-sales' && (
              <div className={`mb-4 flex items-center justify-between gap-3 flex-wrap rounded-xl border px-4 py-3 text-sm no-print ${
                !isOnline
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : errorCount > 0
                    ? 'border-red-200 bg-red-50 text-red-900'
                    : 'border-blue-200 bg-blue-50 text-blue-900'
              }`}>
                <div className="flex items-center gap-2 min-w-0">
                  {!isOnline ? (
                    <>
                      <WifiOff className="h-4.5 w-4.5 shrink-0 text-amber-600" />
                      <span className="font-bold">
                        {manualOffline ? 'Mode hors ligne activé' : 'Mode hors ligne'}
                      </span>
                      <span className="text-amber-800">
                        {isAuditeurFne
                          ? '— consultation des factures FNE certifiées en cache local'
                          : manualOffline
                            ? totalPendingCount > 0
                              ? `— impression rapide · ${totalPendingCount} élément(s) en attente de synchronisation`
                              : '— ventes enregistrées localement pour une impression instantanée'
                            : totalPendingCount > 0
                              ? `— ${totalPendingCount} élément(s) enregistré(s) localement, synchronisation automatique dès retour du réseau`
                              : '— vous pouvez continuer vos ventes et saisies normalement'}
                      </span>
                    </>
                  ) : errorCount > 0 ? (
                    <>
                      <AlertCircle className="h-4.5 w-4.5 shrink-0 text-red-600" />
                      <span className="font-bold">{errorCount} élément(s) non synchronisé(s)</span>
                      <span className="text-red-700">
                        — vérifiez le détail pour relancer l’envoi
                      </span>
                    </>
                  ) : (
                    <>
                      <Cloud className="h-4.5 w-4.5 shrink-0 text-blue-600" />
                      <span className="font-bold">Connexion rétablie</span>
                      <span className="text-blue-800">
                        — {totalPendingCount} élément(s) en file de synchronisation
                      </span>
                    </>
                  )}
                </div>

                {!isAuditeurFne && (
                  <div className="flex items-center gap-2">
                    {manualOffline && (
                      <button
                        type="button"
                        onClick={() => setManualOffline(false)}
                        className="flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-500 transition"
                      >
                        <Wifi className="h-3.5 w-3.5" />
                        Repasser en ligne
                      </button>
                    )}
                    {totalPendingCount > 0 && (
                      <button
                        onClick={() => navigate({ page: 'pending-sales' })}
                        className="rounded-lg border border-slate-300/80 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                      >
                        Voir la file ({totalPendingCount})
                      </button>
                    )}
                    {isOnline && totalPendingCount > 0 && (
                      <button
                        onClick={() => { void syncNow(); }}
                        disabled={syncing}
                        className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-50 transition"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                        {syncing ? 'Synchro…' : 'Synchroniser'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className={isPosPage ? 'flex flex-1 min-h-0 flex-col overflow-hidden' : ''}>
              {isSelectedLocationExpiredForAdmin && selectedLocationObj ? (
                <div className="mx-auto my-8 max-w-lg rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-sm space-y-4">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-600">
                    <ShieldAlert className="h-6 w-6" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-base font-bold text-slate-900">
                      Licence expirée pour « {selectedLocationObj.name} »
                    </h2>
                    <p className="text-sm text-slate-600">
                      Cette boutique ne dispose pas d’une licence d’exploitation active. Renouvelez-la via Global Monnaie (10 000 F / mois, 50 000 F / semestre ou 100 000 F / an) ou activez la licence globale de l’entreprise.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => navigate({ page: 'licenses' })}
                      className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 transition"
                    >
                      Renouveler via Global Monnaie
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveLocationId(licensedLocations[0]?.id ?? null)}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 transition"
                    >
                      Revenir à une boutique active
                    </button>
                  </div>
                </div>
              ) : (
                renderPage()
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

export default function App() {
  usePwaUpdate();
  const { session, profile, loading, signIn, signUp, signOut, refreshProfile } = useAuth();
  const [tenantInfo, setTenantInfo] = useState<{ name: string; active: boolean; license_expires_at: string | null } | null>(null);
  const [tenantLoaded, setTenantLoaded] = useState(false);

  const sessionUserId = session?.user?.id ?? null;
  useEffect(() => {
    if (!sessionUserId) return;
    void ensureLocalBridgeRunning();
  }, [sessionUserId]);

  const profileId = profile?.id ?? null;
  const profileRole = profile?.role ?? null;
  const profileTenantId = profile?.tenant_id ?? null;

  const fetchTenantInfo = useCallback(async () => {
    if (!profileId || profileRole === 'super_admin' || !profileTenantId) {
      setTenantInfo(prev => (prev === null ? prev : null));
      setTenantLoaded(true);
      return;
    }
    try {
      const { data } = await supabase
        .from('tenants')
        .select('name, active, license_expires_at')
        .eq('id', profileTenantId)
        .maybeSingle();
      const info = data as { name: string; active: boolean; license_expires_at: string | null } | null;
      setTenantInfo(prev =>
        prev?.name === info?.name &&
        prev?.active === info?.active &&
        prev?.license_expires_at === info?.license_expires_at
          ? prev
          : info,
      );
      if (info) await cacheMeta('tenant_info', info);
    } catch {
      const cached = await getCachedMeta<{ name: string; active?: boolean; license_expires_at: string | null }>('tenant_info');
      const next = cached ? { name: cached.name, active: cached.active ?? true, license_expires_at: cached.license_expires_at } : null;
      setTenantInfo(prev =>
        prev?.name === next?.name &&
        prev?.active === next?.active &&
        prev?.license_expires_at === next?.license_expires_at
          ? prev
          : next,
      );
    } finally {
      setTenantLoaded(true);
    }
  }, [profileId, profileRole, profileTenantId]);

  useEffect(() => {
    setTenantLoaded(false);
    void fetchTenantInfo();
  }, [fetchTenantInfo]);

  useEffect(() => {
    const onLicenseUpdated = () => { void fetchTenantInfo(); };
    window.addEventListener('stocklite:license-updated', onLicenseUpdated);
    return () => window.removeEventListener('stocklite:license-updated', onLicenseUpdated);
  }, [fetchTenantInfo]);

  let content: React.ReactNode;

  if (loading) {
    content = (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="w-10 h-10 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
      </div>
    );
  } else if (!session) {
    if (!isSupabaseConfigured) {
      content = (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-3 mb-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600 shrink-0">
                <AlertCircle className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-base font-bold text-slate-900">Configuration Supabase requise</h1>
                <p className="text-xs text-slate-500">StockLite · Connexion à la base de données</p>
              </div>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed mb-4">
              Les variables d’environnement Supabase ne sont pas définies dans cet environnement d’exécution (elles ont été réinitialisées après la mise en veille du conteneur car le fichier local <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-mono text-slate-800">.env</code> n’est pas persistant).
            </p>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700 space-y-2 mb-5">
              <p className="font-semibold text-slate-900">Pour les enregistrer de façon permanente dans AI Studio :</p>
              <ol className="list-decimal pl-4 space-y-1.5 leading-relaxed">
                <li>Ouvrez les <strong>Paramètres / Secrets</strong> de l’application dans AI Studio (icône d’engrenage ou de clé en haut à droite).</li>
                <li>Renseignez <code className="rounded bg-white border border-slate-200 px-1.5 py-0.5 font-mono">VITE_SUPABASE_URL</code> et <code className="rounded bg-white border border-slate-200 px-1.5 py-0.5 font-mono">VITE_SUPABASE_ANON_KEY</code>.</li>
                <li>Enregistrez puis cliquez sur le bouton ci-dessous pour relancer l’affichage.</li>
              </ol>
            </div>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 transition"
            >
              <RefreshCw className="h-4 w-4" />
              Actualiser l’application
            </button>
          </div>
        </div>
      );
    } else {
      content = <AuthPage onSignIn={signIn} onSignUp={signUp} />;
    }
  } else if (!profile || profile.status === 'pending') {
    content = (
      <PendingApproval
        profile={profile ?? { id: '', email: session.user.email ?? '', full_name: '', role: 'caissier', status: 'pending', location_id: null, commercial_id: null, tenant_id: null, created_at: '' }}
        onRefresh={refreshProfile}
        onSignOut={async () => { await signOut(); }}
      />
    );
  } else if (profile.status === 'suspended') {
    content = (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="text-center max-w-sm">
          <p className="text-red-600 font-bold mb-2">Compte suspendu</p>
          <p className="text-slate-500 text-sm mb-6">Votre accès a été suspendu. Contactez un administrateur.</p>
          <button onClick={() => signOut()} className="px-4 py-2 rounded-lg bg-slate-100 text-slate-700 text-sm hover:bg-slate-200 transition-colors">
            Se déconnecter
          </button>
        </div>
      </div>
    );
  } else if (profile.role === 'client') {
    content = (
      <CustomerPortalView
        mode="client"
        customerId={profile.customer_id ?? null}
        tenantId={profile.tenant_id}
        tenantName={tenantInfo?.name ?? null}
        userEmail={profile.email}
        onSignOut={async () => { await signOut(); }}
      />
    );
  } else {
    content = (
      <AppShell
        profile={profile}
        signOut={signOut}
        tenantName={tenantInfo?.name ?? null}
        tenantLicense={tenantInfo}
        tenantLicenseLoaded={tenantLoaded}
        onRefreshLicense={fetchTenantInfo}
        onRefreshProfile={refreshProfile}
      />
    );
  }

  return (
    <>
      {content}
      <PWAInstallHost />
    </>
  );
}
