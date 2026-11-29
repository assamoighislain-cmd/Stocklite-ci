import { createClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const rawAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

export const isSupabaseConfigured = Boolean(rawUrl && rawAnonKey);

const memoryStore = new Map<string, string>();
const safeStorage = {
  getItem(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return memoryStore.get(key) ?? null;
    }
  },
  setItem(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      memoryStore.set(key, value);
    }
  },
  removeItem(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch {
      memoryStore.delete(key);
    }
  },
};

export const supabase = createClient(
  rawUrl || 'https://placeholder.supabase.co',
  rawAnonKey || 'placeholder-anon-key',
  {
    auth: {
      storage: typeof window !== 'undefined' ? safeStorage : undefined,
      persistSession: isSupabaseConfigured,
      autoRefreshToken: isSupabaseConfigured,
      detectSessionInUrl: isSupabaseConfigured,
    },
  },
);

export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('network')
  );
}

export async function ensureValidSession(): Promise<import('@supabase/supabase-js').Session | null> {
  if (!isSupabaseConfigured || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return null;
  }

  const { getMeta, setMeta, removeMeta } = await import('./offlineDb');

  try {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error && !isNetworkError(error)) {
      await removeMeta('cached_session').catch(() => {});
      await removeMeta('user_profile').catch(() => {});
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      return null;
    }

    if (session?.user) {
      const expiresAtMs = (session.expires_at ?? 0) * 1000;
      if (expiresAtMs > 0 && expiresAtMs - Date.now() < 60_000) {
        const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
        if (refreshed?.session) {
          void setMeta('cached_session', refreshed.session).catch(() => {});
          return refreshed.session;
        }
        if (refreshErr && !isNetworkError(refreshErr)) {
          await removeMeta('cached_session').catch(() => {});
          await removeMeta('user_profile').catch(() => {});
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          return null;
        }
      }
      return session;
    }

    // No session in localStorage while online: try recovering once from IndexedDB cached_session
    const cached = await getMeta<import('@supabase/supabase-js').Session>('cached_session').catch(() => undefined);
    if (cached?.access_token && cached?.refresh_token) {
      const { data: restored, error: restoreErr } = await supabase.auth.setSession({
        access_token: cached.access_token,
        refresh_token: cached.refresh_token,
      });
      if (restored?.session) {
        void setMeta('cached_session', restored.session).catch(() => {});
        return restored.session;
      }
      if (restoreErr && !isNetworkError(restoreErr)) {
        await removeMeta('cached_session').catch(() => {});
        await removeMeta('user_profile').catch(() => {});
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      }
    }
    return null;
  } catch (err) {
    if (!isNetworkError(err)) {
      await removeMeta('cached_session').catch(() => {});
      await removeMeta('user_profile').catch(() => {});
    }
    return null;
  }
}

