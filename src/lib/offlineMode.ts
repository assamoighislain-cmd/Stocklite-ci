const STORAGE_KEY = 'stocklite_manual_offline';
const CHANNEL_NAME = 'stocklite_offline_mode';
export const OFFLINE_MODE_EVENT = 'stocklite:offline-mode-changed';

export function isManualOffline(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setManualOffline(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (enabled) {
      window.localStorage.setItem(STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors (e.g. private browsing restrictions)
  }

  window.dispatchEvent(new CustomEvent(OFFLINE_MODE_EVENT, { detail: { enabled } }));

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const bc = new BroadcastChannel(CHANNEL_NAME);
      bc.postMessage({ enabled });
      bc.close();
    } catch {
      // Ignore BroadcastChannel errors
    }
  }
}

export function toggleManualOffline(): boolean {
  const next = !isManualOffline();
  setManualOffline(next);
  return next;
}

export function isAppOnline(): boolean {
  if (isManualOffline()) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  return true;
}

export function subscribeManualOffline(listener: (enabled: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const onCustom = (ev: Event) => {
    const custom = ev as CustomEvent<{ enabled?: boolean }>;
    listener(typeof custom.detail?.enabled === 'boolean' ? custom.detail.enabled : isManualOffline());
  };

  const onStorage = (ev: StorageEvent) => {
    if (ev.key === STORAGE_KEY) {
      listener(ev.newValue === '1');
    }
  };

  window.addEventListener(OFFLINE_MODE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);

  let bc: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(CHANNEL_NAME);
      bc.onmessage = (ev: MessageEvent<{ enabled?: boolean }>) => {
        if (typeof ev.data?.enabled === 'boolean') {
          listener(ev.data.enabled);
        }
      };
    } catch {
      bc = null;
    }
  }

  return () => {
    window.removeEventListener(OFFLINE_MODE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
    bc?.close();
  };
}
