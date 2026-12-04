import { Download, X, CheckCircle2, Share } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { PWAInstallModal } from './PWAInstallModal';

/**
 * Global PWA install host:
 * - Renders the single shared PWAInstallModal anywhere in the app
 * - Shows a success toast right after installation completes
 * - Shows a compact, dismissible install banner on mobile (Android & iOS) when not yet installed
 */
export function PWAInstallHost() {
  const {
    isInstalled,
    canNativePrompt,
    installing,
    justInstalled,
    bannerDismissed,
    isIOS,
    isAndroid,
    handleInstallAction,
    dismissBanner,
    dismissJustInstalledToast,
  } = usePWAInstall();

  const showMobileBanner = !isInstalled && !bannerDismissed && (isAndroid || isIOS);

  return (
    <>
      <PWAInstallModal />

      {/* Post-install confirmation toast */}
      {justInstalled && (
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-600 px-4 py-3 text-xs font-semibold text-white shadow-xl no-print pb-safe">
          <CheckCircle2 className="h-4.5 w-4.5 shrink-0" />
          <span>StockLite a été installé avec succès sur cet appareil.</span>
          <button
            type="button"
            onClick={dismissJustInstalledToast}
            aria-label="Fermer"
            className="ml-1 rounded p-0.5 text-emerald-100 hover:bg-emerald-700 hover:text-white transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Compact dismissible mobile install banner (Android & iOS) */}
      {showMobileBanner && (
        <div className="fixed inset-x-3 bottom-3 z-40 lg:hidden no-print pb-safe">
          <div className="mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-xl backdrop-blur-md">
            <img
              src="/icons/icon-192x192.png"
              alt="StockLite"
              className="h-10 w-10 shrink-0 rounded-xl shadow-sm ring-1 ring-slate-200/80"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900 truncate">Installer StockLite</p>
              <p className="text-[11px] text-slate-500 leading-snug truncate">
                {isIOS
                  ? 'Ajoutez sur votre écran d’accueil'
                  : canNativePrompt
                    ? 'Installation directe en 1 clic'
                    : 'Accès rapide & mode hors ligne'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => { void handleInstallAction(); }}
              disabled={installing}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 active:scale-95 disabled:opacity-50 whitespace-nowrap shrink-0 transition"
            >
              {isIOS ? <Share className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
              <span>{installing ? '…' : isIOS ? 'Installer' : 'Installer'}</span>
            </button>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label="Masquer"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
