import { useState, useEffect, useCallback, useRef } from 'react';
import { isAppOnline, isManualOffline, subscribeManualOffline } from '../lib/offlineMode';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

async function probeSupabaseReachability(): Promise<boolean> {
  if (!isAppOnline()) return false;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return isAppOnline();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/`, {
      method: 'HEAD',
      headers: { apikey: SUPABASE_ANON_KEY },
      cache: 'no-store',
      signal: controller.signal,
    });
    // Any HTTP response from Supabase (200, 401, 404) proves internet + backend reachability
    return res.status > 0;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export function useManualOffline(): boolean {
  const [manualOffline, setManualOfflineState] = useState<boolean>(() => isManualOffline());

  useEffect(() => {
    return subscribeManualOffline(enabled => {
      setManualOfflineState(enabled);
    });
  }, []);

  return manualOffline;
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() => isAppOnline());
  const checkingRef = useRef(false);

  const verifyConnection = useCallback(async () => {
    if (checkingRef.current) return;
    if (!isAppOnline()) {
      setOnline(false);
      return;
    }
    checkingRef.current = true;
    try {
      const reachable = await probeSupabaseReachability();
      // Re-check manual offline in case user toggled it during the probe
      setOnline(isAppOnline() && reachable);
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const goOnline = () => {
      if (!isAppOnline()) {
        setOnline(false);
        return;
      }
      setOnline(true);
      void verifyConnection();
    };
    const goOffline = () => {
      setOnline(false);
    };
    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void verifyConnection();
      }
    };

    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    const unsubscribeManual = subscribeManualOffline(enabled => {
      if (enabled) {
        setOnline(false);
      } else {
        void verifyConnection();
      }
    });

    // Initial verification on mount
    void verifyConnection();

    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      unsubscribeManual();
    };
  }, [verifyConnection]);

  return online;
}
