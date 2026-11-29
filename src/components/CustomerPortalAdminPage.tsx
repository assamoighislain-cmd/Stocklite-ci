import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search, KeyRound, Eye, CheckCircle2, Copy, Check,
  Sparkles, ShieldOff, UserCheck, PlusCircle,
} from 'lucide-react';
import type { Customer, Order, UserProfile } from '../types';
import { Modal } from './Modal';
import { CustomerPortalView } from './CustomerPortalView';
import {
  createCustomerPortalAccount,
  fetchTenantPortalAccessMap,
  linkUserToCustomerPortal,
  revokeCustomerPortalAccess,
  type PortalAccessRecord,
} from '../lib/customerPortalAccess';
import { translateError } from '../lib/translateError';

interface CustomerPortalAdminPageProps {
  customers: Customer[];
  orders: Order[];
  invoiceSummary: Record<string, { total: number; paid: number; balance: number }>;
  currency: string;
  tenantId: string | null;
  tenantName: string | null;
  initialCustomerId?: string;
  canManageCredentials: boolean;
  onSaveCustomer: (payload: Omit<Customer, 'id' | 'created_at'>, id?: string) => Promise<Customer>;
  onRefetchCustomers: () => Promise<void>;
  onRefetchOrders: () => Promise<void>;
}

function fmtAmount(n: number): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(n));
}

function generateTempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 10; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function CustomerPortalAdminPage({
  customers,
  orders,
  invoiceSummary,
  currency,
  tenantId,
  tenantName,
  initialCustomerId,
  canManageCredentials,
  onSaveCustomer,
  onRefetchCustomers,
  onRefetchOrders,
}: CustomerPortalAdminPageProps) {
  const [previewCustomerId, setPreviewCustomerId] = useState<string | null>(initialCustomerId ?? null);
  const [accessMap, setAccessMap] = useState<Record<string, PortalAccessRecord>>({});
  const [pendingClientUsers, setPendingClientUsers] = useState<UserProfile[]>([]);
  const [loadingAccess, setLoadingAccess] = useState(true);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'none'>('all');

  // Credentials modal state
  const [credentialCustomer, setCredentialCustomer] = useState<Customer | null>(null);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [savingCredentials, setSavingCredentials] = useState(false);
  const [credError, setCredError] = useState('');
  const [createdCredentials, setCreatedCredentials] = useState<{
    customerName: string;
    email: string;
    password: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);
  const [confirmRevokeCustomerId, setConfirmRevokeCustomerId] = useState<string | null>(null);

  // Pending request linking state
  const [linkingUserId, setLinkingUserId] = useState<string | null>(null);
  const [selectedLinkCustomerId, setSelectedLinkCustomerId] = useState<Record<string, string>>({});

  useEffect(() => {
    if (initialCustomerId) {
      setPreviewCustomerId(initialCustomerId);
    }
  }, [initialCustomerId]);

  const loadAccess = useCallback(async () => {
    setLoadingAccess(true);
    try {
      const res = await fetchTenantPortalAccessMap();
      setAccessMap(res.byCustomerId);
      setPendingClientUsers(res.pendingClientUsers);
    } finally {
      setLoadingAccess(false);
    }
  }, []);

  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  const portalOrdersPendingCount = useMemo(() => {
    return orders.filter(
      o => o.status === 'brouillon' && (o.notes ?? '').includes('[Portail Client]'),
    ).length;
  }, [orders]);

  const activePortalCount = useMemo(() => {
    return Object.values(accessMap).filter(a => a.status === 'active').length;
  }, [accessMap]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter(c => {
      const access = accessMap[c.id];
      const hasActive = access && access.status === 'active';
      if (filter === 'active' && !hasActive) return false;
      if (filter === 'none' && hasActive) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.code ?? '').toLowerCase().includes(q) ||
        (c.phone ?? '').toLowerCase().includes(q) ||
        (c.email ?? '').toLowerCase().includes(q) ||
        (access?.email ?? '').toLowerCase().includes(q)
      );
    });
  }, [customers, accessMap, filter, search]);

  function openCredentialsModal(cust: Customer) {
    const existing = accessMap[cust.id];
    setCredentialCustomer(cust);
    setLoginEmail(existing?.email || cust.email || '');
    setLoginPassword(generateTempPassword());
    setCredError('');
    setCreatedCredentials(null);
    setCopiedCreds(false);
  }

  async function handleCreateAccess(e: React.FormEvent) {
    e.preventDefault();
    if (!credentialCustomer) return;
    setCredError('');
    if (!loginEmail.trim()) {
      setCredError('Veuillez renseigner une adresse e-mail de connexion.');
      return;
    }
    if (loginPassword.length < 6) {
      setCredError('Le mot de passe doit contenir au moins 6 caractères.');
      return;
    }

    setSavingCredentials(true);
    try {
      const res = await createCustomerPortalAccount({
        customer: credentialCustomer,
        email: loginEmail.trim(),
        password: loginPassword,
        tenantId,
        tenantName,
      });
      setCreatedCredentials({
        customerName: credentialCustomer.name,
        email: res.email,
        password: loginPassword,
      });
      await Promise.all([loadAccess(), onRefetchCustomers()]);
    } catch (err) {
      setCredError(err instanceof Error ? translateError(err.message) : 'Erreur lors de la création de l’accès.');
    } finally {
      setSavingCredentials(false);
    }
  }

  async function handleRevokeAccess(custId: string) {
    const rec = accessMap[custId];
    if (!rec) return;
    setSavingCredentials(true);
    try {
      await revokeCustomerPortalAccess(rec);
      setConfirmRevokeCustomerId(null);
      setCredentialCustomer(null);
      await loadAccess();
    } catch (err) {
      setCredError(err instanceof Error ? translateError(err.message) : 'Erreur lors de la révocation.');
    } finally {
      setSavingCredentials(false);
    }
  }

  async function handleApproveClientRequest(u: UserProfile) {
    setLinkingUserId(u.id);
    try {
      let targetCustomerId = selectedLinkCustomerId[u.id] || '';
      let targetCustomer = customers.find(c => c.id === targetCustomerId);

      if (!targetCustomer) {
        // Auto-create a Customer fiche from the signup request
        targetCustomer = await onSaveCustomer({
          code: null,
          name: u.full_name || u.email.split('@')[0],
          email: u.email,
          phone: '',
          address: '',
          city: '',
          notes: 'Fiche créée depuis une demande Portail Client',
          location_id: null,
          type: 'entreprise',
          ncc: null,
        });
        targetCustomerId = targetCustomer.id;
      }

      await linkUserToCustomerPortal({
        userId: u.id,
        email: u.email,
        customerName: targetCustomer.name,
        customerId: targetCustomerId,
        locationId: targetCustomer.location_id,
      });

      await Promise.all([loadAccess(), onRefetchCustomers()]);
    } finally {
      setLinkingUserId(null);
    }
  }

  function copyCredentialsToClipboard() {
    if (!createdCredentials) return;
    const portalUrl = window.location.origin;
    const text = [
      `Bonjour ${createdCredentials.customerName},`,
      `Voici vos accès à votre Portail Client (${tenantName || 'Stocklite'}) :`,
      `Lien : ${portalUrl}`,
      `E-mail : ${createdCredentials.email}`,
      `Mot de passe : ${createdCredentials.password}`,
    ].join('\n');
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedCreds(true);
      setTimeout(() => setCopiedCreds(false), 3000);
    });
  }

  // Render credentials modal (shared between hub and preview mode)
  const credentialsModal = credentialCustomer && (
    <Modal
      title={`Accès Portail Client — ${credentialCustomer.name}`}
      onClose={() => {
        setCredentialCustomer(null);
        setCreatedCredentials(null);
      }}
    >
      <div className="p-5 space-y-4">
        {createdCredentials ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
              <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 shrink-0" />
                Compte portail client activé
              </div>
              <p className="text-xs text-emerald-700">
                Transmettez ces identifiants à votre client pour qu’il puisse suivre son compte et commander en ligne :
              </p>
              <div className="rounded-lg border border-emerald-200 bg-white p-3 font-mono text-xs text-slate-800 space-y-1">
                <div><span className="text-slate-400">Rubrique :</span> Portail Client</div>
                <div><span className="text-slate-400">E-mail :</span> <strong>{createdCredentials.email}</strong></div>
                <div><span className="text-slate-400">Mot de passe :</span> <strong>{createdCredentials.password}</strong></div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={copyCredentialsToClipboard}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 py-2.5 text-xs font-semibold text-white hover:bg-blue-500"
              >
                {copiedCreds ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copiedCreds ? 'Identifiants copiés' : 'Copier le message d’invitation'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCredentialCustomer(null);
                  setCreatedCredentials(null);
                }}
                className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Fermer
              </button>
            </div>
          </div>
        ) : (
          <>
            {accessMap[credentialCustomer.id]?.status === 'active' ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1.5">
                  <p className="text-xs font-semibold text-emerald-700">Accès portail actif</p>
                  <p className="text-sm font-bold text-slate-900">
                    {accessMap[credentialCustomer.id].email}
                  </p>
                  <p className="text-xs text-slate-500">
                    Ce client peut se connecter depuis l’onglet « Portail Client » sur la page de connexion.
                  </p>
                </div>

                {confirmRevokeCustomerId === credentialCustomer.id ? (
                  <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 space-y-3">
                    <p className="text-xs font-medium text-red-800">
                      Confirmer la suspension de l’accès portail pour {credentialCustomer.name} ?
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={savingCredentials}
                        onClick={() => void handleRevokeAccess(credentialCustomer.id)}
                        className="flex-1 rounded-lg bg-red-600 py-2 text-xs font-semibold text-white hover:bg-red-500"
                      >
                        {savingCredentials ? 'Suspension…' : 'Confirmer la révocation'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRevokeCustomerId(null)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600"
                      >
                        Annuler
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setConfirmRevokeCustomerId(credentialCustomer.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3.5 py-2 text-xs font-semibold text-red-600 hover:bg-red-50"
                    >
                      <ShieldOff className="h-3.5 w-3.5" />
                      Suspendre l’accès
                    </button>
                    <button
                      type="button"
                      onClick={() => setCredentialCustomer(null)}
                      className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      Fermer
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={handleCreateAccess} className="space-y-4">
                <p className="text-xs text-slate-500 leading-relaxed">
                  Créez un identifiant dédié permettant à <strong>{credentialCustomer.name}</strong> de suivre ses factures, son relevé de compte et de passer ses commandes en ligne.
                </p>

                {credError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {credError}
                  </div>
                )}

                <div>
                  <label className="label">Adresse e-mail de connexion *</label>
                  <input
                    type="email"
                    required
                    className="input"
                    placeholder="client@exemple.com"
                    value={loginEmail}
                    onChange={e => setLoginEmail(e.target.value)}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="label !mb-0">Mot de passe initial *</label>
                    <button
                      type="button"
                      onClick={() => setLoginPassword(generateTempPassword())}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-500"
                    >
                      <Sparkles className="h-3 w-3" />
                      Générer
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    className="input font-mono"
                    value={loginPassword}
                    onChange={e => setLoginPassword(e.target.value)}
                  />
                </div>

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setCredentialCustomer(null)}
                    className="flex-1 rounded-lg border border-slate-200 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={savingCredentials}
                    className="flex-1 rounded-lg bg-blue-600 py-2.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                  >
                    {savingCredentials ? 'Création…' : 'Activer l’accès portail'}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </Modal>
  );

  // If previewing a specific customer's portal
  if (previewCustomerId) {
    const previewCust = customers.find(c => c.id === previewCustomerId) ?? null;
    return (
      <>
        <CustomerPortalView
          mode="preview"
          customerId={previewCustomerId}
          tenantId={tenantId}
          tenantName={tenantName}
          onExitPreview={() => {
            setPreviewCustomerId(null);
            void onRefetchOrders();
          }}
          onManageAccess={
            canManageCredentials && previewCust
              ? () => openCredentialsModal(previewCust)
              : undefined
          }
        />
        {credentialsModal}
      </>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Portail des clients</h1>
          <p className="text-sm text-slate-500">
            Gérez les accès en ligne de vos clients et consultez leur espace de suivi de compte et de prise de commande
          </p>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Clients enregistrés</p>
          <p className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">{customers.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Accès portail actifs</p>
          <p className="mt-1.5 text-xl font-bold text-emerald-600 tabular-nums">{activePortalCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Demandes d’accès à rattacher</p>
          <p className="mt-1.5 text-xl font-bold text-amber-600 tabular-nums">{pendingClientUsers.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Commandes portail en attente</p>
          <p className="mt-1.5 text-xl font-bold text-blue-600 tabular-nums">{portalOrdersPendingCount}</p>
        </div>
      </div>

      {/* Pending Client Signup Requests */}
      {canManageCredentials && pendingClientUsers.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-white overflow-hidden">
          <div className="border-b border-amber-100 bg-amber-50/60 px-5 py-3">
            <h2 className="text-sm font-bold text-amber-950">
              Demandes d’accès Portail Client en attente ({pendingClientUsers.length})
            </h2>
            <p className="text-xs text-amber-800">
              Rattachez chaque demande à une fiche client existante ou créez automatiquement la fiche correspondante.
            </p>
          </div>
          <div className="divide-y divide-slate-100">
            {pendingClientUsers.map(u => {
              const matchingCust = customers.find(
                c => c.email && c.email.trim().toLowerCase() === u.email.trim().toLowerCase(),
              );
              const selectedVal = selectedLinkCustomerId[u.id] ?? matchingCust?.id ?? '';

              return (
                <div key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">{u.full_name || u.email}</p>
                    <p className="text-xs text-slate-500">{u.email}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedVal}
                      onChange={e =>
                        setSelectedLinkCustomerId(prev => ({ ...prev, [u.id]: e.target.value }))
                      }
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700"
                    >
                      <option value="">+ Créer une nouvelle fiche client</option>
                      {customers.map(c => (
                        <option key={c.id} value={c.id}>
                          Rattacher à : {c.name} {c.code ? `(${c.code})` : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={linkingUserId === u.id}
                      onClick={() => void handleApproveClientRequest(u)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      {linkingUserId === u.id ? 'Activation…' : 'Activer l’accès'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Rechercher un client par nom, code, téléphone ou e-mail…"
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 self-start">
          {([
            { id: 'all', label: `Tous (${customers.length})` },
            { id: 'active', label: `Accès actif (${activePortalCount})` },
            { id: 'none', label: `Sans accès (${Math.max(0, customers.length - activePortalCount)})` },
          ] as const).map(f => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                filter === f.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Customer Portal Directory Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {loadingAccess ? (
          <div className="py-12 text-center text-sm text-slate-400">Chargement des accès portail…</div>
        ) : filteredCustomers.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">Aucun client correspondant.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3 text-left">Client</th>
                  <th className="px-4 py-3 text-left">Contact</th>
                  <th className="px-4 py-3 text-right">Facturé</th>
                  <th className="px-4 py-3 text-right">Solde dû</th>
                  <th className="px-4 py-3 text-left">Accès Portail</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCustomers.map(cust => {
                  const summary = invoiceSummary[cust.id] ?? { total: 0, paid: 0, balance: 0 };
                  const access = accessMap[cust.id];
                  const isActive = access?.status === 'active';

                  return (
                    <tr key={cust.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-slate-900">{cust.name}</p>
                        <p className="text-xs text-slate-400">
                          {[
                            cust.code || null,
                            cust.type === 'entreprise' ? 'Entreprise' : 'Particulier',
                            cust.city || null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600">
                        {cust.phone && <div>{cust.phone}</div>}
                        {cust.email && <div className="text-slate-400 truncate max-w-[180px]">{cust.email}</div>}
                        {!cust.phone && !cust.email && <span className="text-slate-300">—</span>}
                      </td>
                      <td className="px-4 py-3.5 text-right font-medium text-slate-700 tabular-nums whitespace-nowrap">
                        {fmtAmount(summary.total)} {currency}
                      </td>
                      <td className={`px-4 py-3.5 text-right font-semibold tabular-nums whitespace-nowrap ${
                        summary.balance > 0 ? 'text-rose-600' : 'text-slate-400'
                      }`}>
                        {fmtAmount(summary.balance)} {currency}
                      </td>
                      <td className="px-4 py-3.5">
                        {isActive ? (
                          <div>
                            <span className="text-xs font-semibold text-emerald-700">Actif</span>
                            <p className="text-[11px] text-slate-500 truncate max-w-[180px]">{access.email}</p>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Aucun accès</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center justify-end gap-2">
                          {canManageCredentials && (
                            <button
                              type="button"
                              onClick={() => openCredentialsModal(cust)}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                                isActive
                                  ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                  : 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                              }`}
                            >
                              {isActive ? (
                                <>
                                  <KeyRound className="h-3.5 w-3.5" />
                                  Accès
                                </>
                              ) : (
                                <>
                                  <PlusCircle className="h-3.5 w-3.5" />
                                  Créer accès
                                </>
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPreviewCustomerId(cust.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Ouvrir le portail
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {credentialsModal}
    </div>
  );
}
