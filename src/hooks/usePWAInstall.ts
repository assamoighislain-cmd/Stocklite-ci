import { useCallback, useEffect, useSyncExternalStore } from 'react';

export type InstallPlatform = 'ios' | 'android' | 'desktop';
export type InstallBrowser = 'safari' | 'chrome' | 'edge' | 'firefox' | 'samsung' | 'opera' | 'in-app' | 'other';
export type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable';

const BANNER_DISMISSED_KEY = 'stocklite_pwa_banner_dismissed_at';
const BANNER_DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

interface PWAInstallSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstalled: boolean;
  installing: boolean;
  justInstalled: boolean;
  guideOpen: boolean;
  guideTab: InstallPlatform | null;
  bannerDismissed: boolean;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__pwaInstalled) return true;
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
  if (window.matchMedia?.('(display-mode: window-controls-overlay)').matches) return true;
  if ((window.navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
  if (typeof document !== 'undefined' && document.referrer.startsWith('android-app://')) return true;
  return false;
}

export function detectDeviceInfo(): {
  platform: InstallPlatform;
  browser: InstallBrowser;
  isIPad: boolean;
  isMac: boolean;
} {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { platform: 'desktop', browser: 'other', isIPad: false, isMac: false };
  }

  const ua = navigator.userAgent || '';
  const platformStr = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;

  const isIPad = /iPad/i.test(ua) || (platformStr === 'MacIntel' && maxTouchPoints > 1);
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || isIPad;
  const isAndroid = /Android/i.test(ua);
  const platform: InstallPlatform = isIOS ? 'ios' : isAndroid ? 'android' : 'desktop';
  const isMac = platform === 'desktop' && /Mac/i.test(platformStr || ua);

  let browser: InstallBrowser = 'other';
  if (/FBAN|FBAV|Instagram|WhatsApp|Line\/|MicroMessenger|TikTok|Snapchat|LinkedInApp|wv\)/i.test(ua)) {
    browser = 'in-app';
  } else if (/EdgA|EdgiOS|Edg\//i.test(ua)) {
    browser = 'edge';
  } else if (/SamsungBrowser/i.test(ua)) {
    browser = 'samsung';
  } else if (/OPR\/|OPiOS/i.test(ua)) {
    browser = 'opera';
  } else if (/Firefox|FxiOS/i.test(ua)) {
    browser = 'firefox';
  } else if (/Chrome|CriOS/i.test(ua)) {
    browser = 'chrome';
  } else if (/Safari/i.test(ua)) {
    browser = 'safari';
  }

  return { platform, browser, isIPad, isMac };
}

function readBannerDismissed(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = localStorage.getItem(BANNER_DISMISSED_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts)) return false;
    return Date.now() - ts < BANNER_DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

let state: PWAInstallSnapshot = {
  deferredPrompt: typeof window !== 'undefined' ? (window.__deferredPwaInstallPrompt ?? null) : null,
  isInstalled: detectStandalone(),
  installing: false,
  justInstalled: false,
  guideOpen: false,
  guideTab: null,
  bannerDismissed: readBannerDismissed(),
};

const listeners = new Set<() => void>();
let initialized = false;
let justInstalledTimer: number | null = null;

function emit() {
  listeners.forEach(listener => listener());
}

function updateState(patch: Partial<PWAInstallSnapshot>) {
  state = { ...state, ...patch };
  emit();
}

function initGlobalListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const syncPromptFromWindow = () => {
    const prompt = window.__deferredPwaInstallPrompt ?? null;
    if (prompt !== state.deferredPrompt) {
      updateState({ deferredPrompt: prompt });
    }
  };

  const onBeforeInstallPrompt = (e: Event) => {
    e.preventDefault();
    const bip = e as BeforeInstallPromptEvent;
    window.__deferredPwaInstallPrompt = bip;
    updateState({ deferredPrompt: bip });
  };

  const onInstalled = () => {
    window.__deferredPwaInstallPrompt = null;
    window.__pwaInstalled = true;
    updateState({
      deferredPrompt: null,
      isInstalled: true,
      installing: false,
      guideOpen: false,
      justInstalled: true,
    });
    if (justInstalledTimer !== null) window.clearTimeout(justInstalledTimer);
    justInstalledTimer = window.setTimeout(() => {
      updateState({ justInstalled: false });
      justInstalledTimer = null;
    }, 6000);
  };

  const standaloneMq = window.matchMedia?.('(display-mode: standalone)');
  const onDisplayModeChange = () => {
    if (detectStandalone() && !state.isInstalled) {
      updateState({ isInstalled: true, deferredPrompt: null, guideOpen: false });
    }
  };

  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.addEventListener('stocklite:pwa-prompt-ready', syncPromptFromWindow);
  window.addEventListener('appinstalled', onInstalled);
  window.addEventListener('stocklite:pwa-installed', onInstalled);
  standaloneMq?.addEventListener?.('change', onDisplayModeChange);

  syncPromptFromWindow();
}

function subscribe(listener: () => void) {
  initGlobalListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): PWAInstallSnapshot {
  return state;
}

export async function triggerPWAInstall(): Promise<InstallOutcome> {
  const prompt = state.deferredPrompt ?? (typeof window !== 'undefined' ? window.__deferredPwaInstallPrompt ?? null : null);
  if (!prompt) {
    return 'unavailable';
  }
  updateState({ installing: true });
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    window.__deferredPwaInstallPrompt = null;
    if (choice.outcome === 'accepted') {
      updateState({
        deferredPrompt: null,
        installing: false,
        isInstalled: true,
        guideOpen: false,
        justInstalled: true,
      });
      if (justInstalledTimer !== null) window.clearTimeout(justInstalledTimer);
      justInstalledTimer = window.setTimeout(() => {
        updateState({ justInstalled: false });
        justInstalledTimer = null;
      }, 6000);
      return 'accepted';
    }
    updateState({ deferredPrompt: null, installing: false });
    return 'dismissed';
  } catch {
    updateState({ installing: false });
    return 'unavailable';
  }
}

export function openPWAInstallGuide(tab?: InstallPlatform) {
  const { platform } = detectDeviceInfo();
  updateState({ guideOpen: true, guideTab: tab ?? platform });
}

export function closePWAInstallGuide() {
  updateState({ guideOpen: false });
}

export function setPWAInstallGuideTab(tab: InstallPlatform) {
  updateState({ guideTab: tab });
}

export function dismissPWAInstallBanner() {
  try {
    localStorage.setItem(BANNER_DISMISSED_KEY, String(Date.now()));
  } catch {
    // ignore storage errors
  }
  updateState({ bannerDismissed: true });
}

export function dismissJustInstalledToast() {
  updateState({ justInstalled: false });
}

export function usePWAInstall() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const device = detectDeviceInfo();

  useEffect(() => {
    initGlobalListeners();
  }, []);

  const handleInstallAction = useCallback(async () => {
    if (snap.deferredPrompt) {
      const outcome = await triggerPWAInstall();
      if (outcome === 'unavailable') {
        openPWAInstallGuide(device.platform);
      }
      return outcome;
    }
    openPWAInstallGuide(device.platform);
    return 'unavailable' as InstallOutcome;
  }, [snap.deferredPrompt, device.platform]);

  return {
    canNativePrompt: !!snap.deferredPrompt,
    isInstallable: !!snap.deferredPrompt,
    isInstalled: snap.isInstalled,
    installing: snap.installing,
    justInstalled: snap.justInstalled,
    guideOpen: snap.guideOpen,
    guideTab: snap.guideTab ?? device.platform,
    bannerDismissed: snap.bannerDismissed,
    platform: device.platform,
    browser: device.browser,
    isIOS: device.platform === 'ios',
    isAndroid: device.platform === 'android',
    isDesktop: device.platform === 'desktop',
    isIPad: device.isIPad,
    isMac: device.isMac,
    install: triggerPWAInstall,
    handleInstallAction,
    openGuide: openPWAInstallGuide,
    closeGuide: closePWAInstallGuide,
    setGuideTab: setPWAInstallGuideTab,
    dismissBanner: dismissPWAInstallBanner,
    dismissJustInstalledToast,
  };
}
