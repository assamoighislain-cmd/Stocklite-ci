import { useState } from 'react';
import { Store, Eye, EyeOff, ShoppingBag, Building2 } from 'lucide-react';
import type { UserRole } from '../types';
import { translateError } from '../lib/translateError';
import { PWAInstallButton } from './PWAInstallButton';

interface Props {
  onSignIn: (email: string, password: string) => Promise<void>;
  onSignUp: (
    email: string,
    password: string,
    fullName: string,
    role: UserRole,
    companyName?: string,
    portalClient?: boolean,
  ) => Promise<void>;
}

export default function AuthPage({ onSignIn, onSignUp }: Props) {
  const [audience, setAudience] = useState<'staff' | 'client'>('staff');
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const isClientMode = audience === 'client';

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await onSignIn(email, password);
    } catch (err: unknown) {
      setError(err instanceof Error ? translateError(err.message) : 'Erreur de connexion');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (password.length < 6) {
      setError('Le mot de passe doit contenir au moins 6 caractères.');
      return;
    }
    setBusy(true);
    try {
      await onSignUp(
        email,
        password,
        fullName,
        isClientMode ? 'client' : 'caissier',
        companyName.trim() || undefined,
        isClientMode,
      );
      setSuccess(
        isClientMode
          ? 'Demande envoyée. Votre fournisseur activera votre accès client dès validation de votre dossier.'
          : 'Compte créé. Votre accès sera activé après validation par un administrateur.',
      );
      setEmail('');
      setPassword('');
      setFullName('');
      setCompanyName('');
    } catch (err: unknown) {
      setError(err instanceof Error ? translateError(err.message) : 'Erreur lors de la création du compte');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Brand Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-blue-600 mb-3.5 shadow-sm">
            {isClientMode ? (
              <ShoppingBag className="w-7 h-7 text-white" />
            ) : (
              <Store className="w-7 h-7 text-white" />
            )}
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            {isClientMode ? 'Portail Client' : 'Stocklite'}
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            {isClientMode
              ? 'Suivez votre compte, vos factures et passez vos commandes en ligne'
              : 'Gestion commerciale & point de vente'}
          </p>
        </div>

        {/* Audience Switcher */}
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-white p-1 mb-4">
          <button
            type="button"
            onClick={() => {
              setAudience('staff');
              setError('');
              setSuccess('');
            }}
            className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
              !isClientMode
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Building2 className="h-3.5 w-3.5 shrink-0" />
            Espace Entreprise
          </button>
          <button
            type="button"
            onClick={() => {
              setAudience('client');
              setError('');
              setSuccess('');
            }}
            className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
              isClientMode
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
            Portail Client
          </button>
        </div>

        {/* Main Auth Card */}
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="flex border-b border-slate-200">
            <button
              type="button"
              onClick={() => { setTab('login'); setError(''); setSuccess(''); }}
              className={`flex-1 py-3.5 text-sm font-semibold whitespace-nowrap transition-colors ${
                tab === 'login'
                  ? 'text-blue-600 border-b-2 border-blue-600 bg-slate-50/60'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Connexion
            </button>
            <button
              type="button"
              onClick={() => { setTab('register'); setError(''); setSuccess(''); }}
              className={`flex-1 py-3.5 text-sm font-semibold whitespace-nowrap transition-colors ${
                tab === 'register'
                  ? 'text-blue-600 border-b-2 border-blue-600 bg-slate-50/60'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {isClientMode ? 'Demander un accès' : 'Créer un compte'}
            </button>
          </div>

          <div className="p-6">
            {error && (
              <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
                {error}
              </div>
            )}
            {success && (
              <div className="mb-4 px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-700 text-sm">
                {success}
              </div>
            )}

            {tab === 'login' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="label">Adresse e-mail</label>
                  <input
                    type="email"
                    className="input"
                    placeholder={isClientMode ? 'client@entreprise.com' : 'vous@exemple.com'}
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="label">Mot de passe</label>
                  <div className="relative">
                    <input
                      type={showPw ? 'text' : 'password'}
                      className="input pr-10"
                      placeholder="••••••••"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw(p => !p)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 transition-colors"
                    >
                      {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors mt-2"
                >
                  {busy
                    ? 'Connexion…'
                    : isClientMode
                      ? 'Accéder à mon espace client'
                      : 'Se connecter'}
                </button>
                {isClientMode && (
                  <p className="text-xs text-slate-400 text-center leading-relaxed">
                    Utilisez les identifiants transmis par votre fournisseur ou cliquez sur « Demander un accès ».
                  </p>
                )}
              </form>
            ) : (
              <form onSubmit={handleRegister} className="space-y-4">
                <div>
                  <label className="label">
                    {isClientMode ? 'Nom ou raison sociale du client' : 'Nom complet'}
                  </label>
                  <input
                    type="text"
                    className="input"
                    placeholder={isClientMode ? 'Ex. Établissements Kouassi' : 'Prénom Nom'}
                    value={fullName}
                    onChange={e => setFullName(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="label">
                    {isClientMode ? 'Entreprise / Fournisseur chez qui vous êtes client' : "Nom de l'entreprise"}
                  </label>
                  <input
                    type="text"
                    className="input"
                    placeholder={isClientMode ? 'Ex. ENTREPRISE AGASOFT' : 'Ex. Société ABC'}
                    value={companyName}
                    onChange={e => setCompanyName(e.target.value)}
                    required
                  />
                  <p className="text-xs text-slate-400 mt-1">
                    {isClientMode
                      ? 'Saisissez le nom exact de votre fournisseur afin qu’il rattache votre fiche client.'
                      : "L'administrateur de l'entreprise validera votre compte si elle existe déjà. Sinon, le super administrateur s'en chargera."}
                  </p>
                </div>
                <div>
                  <label className="label">Adresse e-mail</label>
                  <input
                    type="email"
                    className="input"
                    placeholder="vous@exemple.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="label">Mot de passe</label>
                  <div className="relative">
                    <input
                      type={showPw ? 'text' : 'password'}
                      className="input pr-10"
                      placeholder="6 caractères minimum"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw(p => !p)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 transition-colors"
                    >
                      {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors mt-2"
                >
                  {busy
                    ? 'Envoi…'
                    : isClientMode
                      ? 'Envoyer ma demande d’accès'
                      : 'Créer le compte'}
                </button>
              </form>
            )}
          </div>
        </div>

        <div className="mt-4">
          <PWAInstallButton variant="auth" />
        </div>

        <p className="text-center text-xs text-slate-400 mt-5">
          Droits réservés — AGASOFT · Contact : 225 0102202062
        </p>
      </div>
    </div>
  );
}
