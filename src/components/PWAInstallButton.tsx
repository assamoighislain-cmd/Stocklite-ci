import { Download, Smartphone, Monitor } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'header' | 'mobile-header' | 'auth' | 'portal';
  className?: string;
}

export function PWAInstallButton({ variant = 'header', className = '' }: PWAInstallButtonProps) {
  const {
    isInstalled,
    canNativePrompt,
    installing,
    platform,
    handleInstallAction,
  } = usePWAInstall();

  // Always hide when already running as an installed PWA
  if (isInstalled) return null;

  if (variant === 'sidebar') {
    return (
      <button
        type="button"
        onClick={() => { void handleInstallAction(); }}
        disabled={installing}
        className={`flex w-full items-center gap-2.5 rounded-lg bg-blue-600/20 px-3 py-2 text-xs font-semibold text-blue-300 ring-1 ring-blue-500/30 transition hover:bg-blue-600/30 hover:text-blue-200 disabled:opacity-50 lg:gap-3 lg:py-2.5 lg:text-sm ${className}`}
      >
        <Download className="h-4 w-4 shrink-0 lg:h-4.5 lg:w-4.5" />
        <span className="flex-1 text-left truncate">
          {installing ? 'Installation…' : 'Installer l’application'}
        </span>
        {canNativePrompt && (
          <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" title="Installation directe disponible" />
        )}
      </button>
    );
  }

  if (variant === 'mobile-header') {
    return (
      <button
        type="button"
        onClick={() => { void handleInstallAction(); }}
        disabled={installing}
        className={`inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 active:scale-95 disabled:opacity-50 transition whitespace-nowrap shrink-0 ${className}`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{installing ? '…' : 'Installer'}</span>
      </button>
    );
  }

  if (variant === 'portal') {
    return (
      <button
        type="button"
        onClick={() => { void handleInstallAction(); }}
        disabled={installing}
        title="Installer l’application sur cet appareil"
        className={`inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors ${className}`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">{installing ? 'Installation…' : 'Installer'}</span>
      </button>
    );
  }

  if (variant === 'auth') {
    const PlatformIcon = platform === 'desktop' ? Monitor : Smartphone;
    const label =
      platform === 'ios'
        ? 'Installer sur iPhone / iPad'
        : platform === 'android'
          ? 'Installer l’application Android'
          : 'Installer sur cet ordinateur';

    return (
      <button
        type="button"
        onClick={() => { void handleInstallAction(); }}
        disabled={installing}
        className={`flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left shadow-sm hover:border-blue-300 hover:bg-blue-50/40 disabled:opacity-50 transition-colors ${className}`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
            <PlatformIcon className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-900 truncate">
              {installing ? 'Installation en cours…' : label}
            </p>
            <p className="text-[11px] text-slate-500 truncate">
              Accès rapide en plein écran et mode hors ligne
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white shrink-0">
          <Download className="h-3.5 w-3.5" />
          Installer
        </span>
      </button>
    );
  }

  // Default desktop header variant
  return (
    <button
      type="button"
      onClick={() => { void handleInstallAction(); }}
      disabled={installing}
      title="Installer StockLite sur cet appareil"
      className={`inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors ${className}`}
    >
      <Download className="h-3.5 w-3.5 shrink-0" />
      <span>{installing ? 'Installation…' : 'Installer l’app'}</span>
    </button>
  );
}
