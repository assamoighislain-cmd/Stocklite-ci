import { useEffect, useState } from 'react';
import {
  X, Download, Monitor, Smartphone, Share, PlusSquare,
  MoreVertical, CheckCircle2, Copy, Check, WifiOff, Zap, RefreshCw, AlertTriangle, ExternalLink,
} from 'lucide-react';
import { usePWAInstall, type InstallPlatform } from '../hooks/usePWAInstall';

export function PWAInstallModal() {
  const {
    guideOpen,
    guideTab,
    closeGuide,
    setGuideTab,
    canNativePrompt,
    installing,
    install,
    platform,
    browser,
    isIPad,
    isMac,
  } = usePWAInstall();

  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!guideOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeGuide();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [guideOpen, closeGuide]);

  if (!guideOpen) return null;

  async function handleCopyUrl() {
    const url = window.location.origin + '/';
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = url;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      } finally {
        document.body.removeChild(textarea);
      }
    }
  }

  const tabs: Array<{ id: InstallPlatform; label: string; icon: React.ElementType }> = [
    { id: 'desktop', label: 'Ordinateur', icon: Monitor },
    { id: 'android', label: 'Android', icon: Smartphone },
    { id: 'ios', label: 'iPhone / iPad', icon: Smartphone },
  ];

  const isInApp = browser === 'in-app';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src="/icons/icon-192x192.png"
              alt="StockLite"
              className="h-12 w-12 shrink-0 rounded-xl shadow-sm ring-1 ring-slate-200/80"
            />
            <div className="min-w-0">
              <h2 id="pwa-install-modal-title" className="text-base font-bold text-slate-900 leading-tight">
                Installer StockLite
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 leading-snug">
                Lancez l’application depuis votre bureau ou votre écran d’accueil, même hors ligne.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeGuide}
            aria-label="Fermer"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 transition-colors shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Platform Switcher */}
        <div className="border-b border-slate-100 bg-white px-5 pt-3.5 pb-3">
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1">
            {tabs.map(t => {
              const Icon = t.icon;
              const active = guideTab === t.id;
              const detected = platform === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setGuideTab(t.id)}
                  className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-all ${
                    active
                      ? 'bg-white text-blue-700 shadow-sm ring-1 ring-slate-200/70'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{t.label}</span>
                  {detected && (
                    <span className="hidden sm:inline-block h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" title="Votre appareil" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* In-app browser warning */}
          {isInApp && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-4.5 w-4.5 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-900 space-y-1">
                  <p className="font-semibold">Navigateur intégré détecté</p>
                  <p className="leading-relaxed">
                    Pour installer StockLite, ouvrez cette page dans{' '}
                    <strong>{platform === 'ios' ? 'Safari' : 'Google Chrome'}</strong> (appuyez sur le menu{' '}
                    <span className="font-semibold">⋯</span> ou <span className="font-semibold">⋮</span> puis « Ouvrir dans le navigateur »).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition-colors"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Lien copié !' : 'Copier le lien de l’application'}
              </button>
            </div>
          )}

          {/* 1-click native install CTA when available for the active platform */}
          {canNativePrompt && guideTab === platform && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 space-y-3">
              <div className="flex items-center gap-2 text-blue-900">
                <CheckCircle2 className="h-4.5 w-4.5 text-blue-600 shrink-0" />
                <p className="text-sm font-semibold">
                  Installation directe prête sur cet appareil
                </p>
              </div>
              <p className="text-xs text-blue-800/90 leading-relaxed">
                Cliquez sur le bouton ci-dessous pour ajouter StockLite immédiatement {platform === 'android' ? 'sur votre écran d’accueil' : 'sur votre bureau et dans vos applications'}.
              </p>
              <button
                type="button"
                onClick={() => { void install(); }}
                disabled={installing}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60 transition-colors"
              >
                <Download className="h-4 w-4" />
                {installing
                  ? 'Ouverture de la fenêtre d’installation…'
                  : platform === 'android'
                    ? 'Installer sur Android'
                    : 'Installer sur cet ordinateur'}
              </button>
            </div>
          )}

          {/* DESKTOP INSTRUCTIONS */}
          {guideTab === 'desktop' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5">
                <p className="text-xs font-bold text-slate-900 flex items-center gap-2">
                  <Monitor className="h-4 w-4 text-blue-600 shrink-0" />
                  Google Chrome, Microsoft Edge ou Brave (Windows / Mac / Linux)
                </p>
                <ol className="space-y-2 text-xs text-slate-600">
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">1</span>
                    <span className="pt-0.5 leading-relaxed">
                      Dans la barre d’adresse en haut à droite, cliquez sur l’icône d’installation{' '}
                      <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-semibold text-slate-800">
                        <Download className="h-3 w-3 text-blue-600" /> Installer
                      </span>
                      , ou ouvrez le menu <strong className="text-slate-800">⋮</strong> (Chrome) / <strong className="text-slate-800">⋯</strong> (Edge).
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">2</span>
                    <span className="pt-0.5 leading-relaxed">
                      Sélectionnez <strong className="text-slate-800">« Installer StockLite »</strong> (ou <em>Applications → Installer ce site en tant qu’application</em>).
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">3</span>
                    <span className="pt-0.5 leading-relaxed">
                      Confirmez sur <strong className="text-slate-800">« Installer »</strong> : StockLite apparaîtra sur votre bureau et dans votre barre des tâches.
                    </span>
                  </li>
                </ol>
              </div>

              <div className={`rounded-xl border p-3.5 space-y-2 ${isMac && browser === 'safari' ? 'border-blue-200 bg-blue-50/50' : 'border-slate-200 bg-white'}`}>
                <p className="text-xs font-bold text-slate-900 flex items-center gap-2">
                  <ExternalLink className="h-4 w-4 text-slate-700 shrink-0" />
                  Safari sur Mac (macOS Sonoma ou plus récent)
                </p>
                <ol className="space-y-1.5 text-xs text-slate-600">
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[11px] font-bold text-white">1</span>
                    <span className="pt-0.5 leading-relaxed">
                      Dans la barre de menus en haut de l’écran, cliquez sur <strong className="text-slate-800">Fichier</strong> → <strong className="text-slate-800">« Ajouter au Dock… »</strong> (ou cliquez sur le bouton <Share className="inline h-3.5 w-3.5 text-blue-600 mx-0.5" /> Partager → <em>Ajouter au Dock</em>).
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[11px] font-bold text-white">2</span>
                    <span className="pt-0.5 leading-relaxed">
                      Cliquez sur <strong className="text-slate-800">« Ajouter »</strong> pour épingler StockLite dans votre Dock.
                    </span>
                  </li>
                </ol>
              </div>

              {browser === 'firefox' && platform === 'desktop' && (
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 leading-relaxed">
                  Astuce : sur ordinateur, <strong>Google Chrome</strong> et <strong>Microsoft Edge</strong> offrent la meilleure installation en mode fenêtre dédiée.
                </p>
              )}
            </div>
          )}

          {/* ANDROID INSTRUCTIONS */}
          {guideTab === 'android' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5">
                <p className="text-xs font-bold text-slate-900 flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-emerald-600 shrink-0" />
                  Chrome, Edge ou Samsung Internet sur Android
                </p>
                <ol className="space-y-2.5 text-xs text-slate-600">
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">1</span>
                    <span className="pt-0.5 leading-relaxed">
                      Appuyez sur le menu{' '}
                      <span className="inline-flex items-center justify-center rounded border border-slate-300 bg-white px-1 py-0.5 text-slate-800 align-middle">
                        <MoreVertical className="h-3.5 w-3.5" />
                      </span>{' '}
                      en haut à droite de votre navigateur (ou en bas sur Samsung Internet).
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">2</span>
                    <span className="pt-0.5 leading-relaxed">
                      Appuyez sur <strong className="text-slate-800">« Installer l’application »</strong> ou <strong className="text-slate-800">« Ajouter à l’écran d’accueil »</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">3</span>
                    <span className="pt-0.5 leading-relaxed">
                      Validez sur <strong className="text-slate-800">« Installer »</strong>. L’icône <strong className="text-slate-800">StockLite</strong> s’ajoute automatiquement à vos applications Android.
                    </span>
                  </li>
                </ol>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed px-1">
                Astuce : un appui long sur l’icône StockLite vous donnera un accès direct à la <strong>Caisse</strong>, aux <strong>Commandes</strong>, aux <strong>Factures</strong> et au <strong>Stock</strong>.
              </p>
            </div>
          )}

          {/* IOS / IPADOS INSTRUCTIONS */}
          {guideTab === 'ios' && (
            <div className="space-y-3">
              {platform === 'ios' && browser !== 'safari' && !isInApp && (
                <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 space-y-2">
                  <p className="text-xs text-blue-900 leading-relaxed">
                    Sur iPhone / iPad, <strong>Safari</strong> offre l’installation la plus fiable. Vous pouvez aussi utiliser le bouton Partager en haut à droite de Chrome / Edge.
                  </p>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 transition-colors"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Lien copié pour Safari !' : 'Copier le lien pour ouvrir dans Safari'}
                  </button>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5">
                <p className="text-xs font-bold text-slate-900 flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-blue-600 shrink-0" />
                  Sur iPhone / iPad (Safari)
                </p>
                <ol className="space-y-2.5 text-xs text-slate-600">
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">1</span>
                    <span className="pt-0.5 leading-relaxed">
                      Appuyez sur le bouton <strong className="text-slate-800">Partager</strong>{' '}
                      <span className="inline-flex items-center justify-center rounded border border-blue-200 bg-white px-1.5 py-0.5 text-blue-600 align-middle">
                        <Share className="h-3.5 w-3.5" />
                      </span>{' '}
                      situé {isIPad ? 'en haut à droite de la barre Safari' : 'dans la barre en bas de l’écran'} (ou en haut à droite sur Chrome iOS).
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">2</span>
                    <span className="pt-0.5 leading-relaxed">
                      Faites défiler le menu vers le bas puis appuyez sur{' '}
                      <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-semibold text-slate-800 align-middle">
                        <PlusSquare className="h-3.5 w-3.5 text-slate-700" /> Sur l’écran d’accueil
                      </span>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-[11px] font-bold text-white">3</span>
                    <span className="pt-0.5 leading-relaxed">
                      Vérifiez le nom <strong className="text-slate-800">StockLite</strong> puis appuyez sur <strong className="text-blue-700">« Ajouter »</strong> en haut à droite.
                    </span>
                  </li>
                </ol>
              </div>
            </div>
          )}

          {/* Key Benefits */}
          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2 text-center">
              <Zap className="mx-auto h-4 w-4 text-blue-600 mb-1" />
              <p className="text-[11px] font-semibold text-slate-700 leading-tight">Plein écran rapide</p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2 text-center">
              <WifiOff className="mx-auto h-4 w-4 text-emerald-600 mb-1" />
              <p className="text-[11px] font-semibold text-slate-700 leading-tight">Mode hors ligne</p>
            </div>
            <div className="rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-2 text-center">
              <RefreshCw className="mx-auto h-4 w-4 text-slate-600 mb-1" />
              <p className="text-[11px] font-semibold text-slate-700 leading-tight">Mises à jour auto</p>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-100 bg-slate-50/70 px-5 py-3">
          <button
            type="button"
            onClick={closeGuide}
            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}
