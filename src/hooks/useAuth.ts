import { useState, useEffect, useCallback, useRef } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured, ensureValidSession, isNetworkError } from '../lib/supabase';
import type { UserProfile, UserRole } from '../types';
import { translateError } from '../lib/translateError';
import { setMeta, getMeta, removeMeta } from '../lib/offlineDb';
import { resolvePortalIdentity } from '../lib/customerPortalAccess';

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const syncingMetaRef = useRef(false);
  const profileRef = useRef<UserProfile | null>(null);

  const applyProfileIfChanged = useCallback((next: UserProfile | null) => {
    setProfile(prev => {
      if (prev === next) return prev;
      if (prev && next && JSON.stringify(prev) === JSON.stringify(next)) {
        return prev;
      }
      profileRef.current = next;
      return next;
    });
  }, []);

  const applySessionIfChanged = useCallback((next: Session | null) => {
    setSession(prev => {
      if (prev === next) return prev;
      if (prev && next && prev.access_token === next.access_token && prev.user?.id === next.user?.id) {
        return prev;
      }
      return next;
    });
  }, []);

  const syncUserMetadataIfNeeded = useCallback(async (p: UserProfile, dbRole?: string) => {
    if (!isSupabaseConfigured || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
    if (syncingMetaRef.current) return;
    try {
      const { data: { session: cur } } = await supabase.auth.getSession();
      const user = cur?.user;
      if (!user) return;
      const metaRole = (user.user_metadata?.role as string | undefined) ?? null;
      const metaTenant = (user.user_metadata?.tenant_id as string | null | undefined) ?? null;
      const expectedTenant = p.tenant_id ?? null;
      const effectiveMetaRole = p.role === 'client' ? (dbRole ?? p.role) : p.role;

      if (metaRole !== effectiveMetaRole || metaTenant !== expectedTenant) {
        syncingMetaRef.current = true;
        try {
          const { error: updateErr } = await supabase.auth.updateUser({
            data: {
              ...user.user_metadata,
              role: effectiveMetaRole,
              tenant_id: expectedTenant,
              full_name: p.full_name,
              ...(p.role === 'client' ? { portal_client: true, portal_customer_id: p.customer_id ?? null } : {}),
            },
          });
          if (!updateErr) {
            const { data: refreshed } = await supabase.auth.refreshSession();
            if (refreshed?.session) {
              setSession(refreshed.session);
              void setMeta('cached_session', refreshed.session).catch(() => {});
            }
          }
        } finally {
          syncingMetaRef.current = false;
        }
      }
    } catch {
      syncingMetaRef.current = false;
    }
  }, []);

  const fetchProfile = useCallback(async (userId: string, background = false) => {
    if (!isSupabaseConfigured || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      const cached = await getMeta<UserProfile>('user_profile').catch(() => undefined);
      if (cached && cached.id === userId) {
        applyProfileIfChanged(cached);
      }
      return;
    }
    try {
      let { data, error } = await supabase
        .from('user_profiles')
        .select('*, location:sales_locations(*), commercial:commerciaux(*)')
        .eq('id', userId)
        .maybeSingle();

      if (error) {
        if (isNetworkError(error)) {
          const cached = await getMeta<UserProfile>('user_profile').catch(() => undefined);
          if (cached && cached.id === userId) applyProfileIfChanged(cached);
          return;
        }

        // Attempt a one-time session recovery/refresh before giving up
        const recovered = await ensureValidSession();
        if (recovered?.user?.id === userId) {
          const retry = await supabase
            .from('user_profiles')
            .select('*, location:sales_locations(*), commercial:commerciaux(*)')
            .eq('id', userId)
            .maybeSingle();
          data = retry.data;
          error = retry.error;
        }

        if (error) {
          if (background && profileRef.current?.id === userId) {
            return;
          }
          await removeMeta('cached_session').catch(() => {});
          await removeMeta('user_profile').catch(() => {});
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          applySessionIfChanged(null);
          applyProfileIfChanged(null);
          return;
        }
      }

      const rawProfile = data as UserProfile | null;
      if (!rawProfile) {
        if (!background || profileRef.current?.id !== userId) {
          applyProfileIfChanged(null);
        }
        return;
      }

      const { data: { session: liveSess } } = await supabase.auth.getSession();
      const portalCheck = await resolvePortalIdentity({
        userId,
        email: rawProfile.email || liveSess?.user?.email || '',
        profileRole: rawProfile.role,
        profileCustomerId: rawProfile.customer_id,
        userMetadata: (liveSess?.user?.user_metadata as Record<string, unknown> | undefined) ?? null,
      });

      const resolvedProfile: UserProfile = portalCheck.isPortalClient
        ? {
            ...rawProfile,
            role: 'client',
            customer_id: portalCheck.customerId,
          }
        : rawProfile;

      applyProfileIfChanged(resolvedProfile);
      void setMeta('user_profile', resolvedProfile).catch(() => {});
      await syncUserMetadataIfNeeded(resolvedProfile, rawProfile.role);
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await getMeta<UserProfile>('user_profile').catch(() => undefined);
        if (cached && cached.id === userId) applyProfileIfChanged(cached);
      } else if (!background || profileRef.current?.id !== userId) {
        await removeMeta('cached_session').catch(() => {});
        await removeMeta('user_profile').catch(() => {});
        applySessionIfChanged(null);
        applyProfileIfChanged(null);
      }
    }
  }, [syncUserMetadataIfNeeded, applyProfileIfChanged, applySessionIfChanged]);

  useEffect(() => {
    let mounted = true;
    const bootTimeout = setTimeout(() => {
      if (mounted) setLoading(false);
    }, 4000);

    if (!isSupabaseConfigured) {
      Promise.all([
        getMeta<Session>('cached_session').catch(() => undefined),
        getMeta<UserProfile>('user_profile').catch(() => undefined),
      ]).then(([cachedSession, cachedProfile]) => {
        if (!mounted) return;
        if (cachedSession && cachedProfile) {
          setSession(cachedSession);
          setProfile(cachedProfile);
        }
        clearTimeout(bootTimeout);
        setLoading(false);
      });
      return () => {
        mounted = false;
        clearTimeout(bootTimeout);
      };
    }

    (async () => {
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          const [cachedSession, cachedProfile] = await Promise.all([
            getMeta<Session>('cached_session').catch(() => undefined),
            getMeta<UserProfile>('user_profile').catch(() => undefined),
          ]);
          if (mounted && cachedSession && cachedProfile) {
            setSession(cachedSession);
            setProfile(cachedProfile);
          }
          return;
        }

        const liveSession = await ensureValidSession();
        if (!mounted) return;
        if (liveSession?.user) {
          setSession(liveSession);
          void setMeta('cached_session', liveSession).catch(() => {});
          await fetchProfile(liveSession.user.id);
        } else {
          await removeMeta('cached_session').catch(() => {});
          await removeMeta('user_profile').catch(() => {});
          if (mounted) {
            setSession(null);
            setProfile(null);
          }
        }
      } catch (err) {
        if (isNetworkError(err)) {
          const [cachedSession, cachedProfile] = await Promise.all([
            getMeta<Session>('cached_session').catch(() => undefined),
            getMeta<UserProfile>('user_profile').catch(() => undefined),
          ]);
          if (mounted && cachedSession && cachedProfile) {
            setSession(cachedSession);
            setProfile(cachedProfile);
          }
        } else if (mounted) {
          setSession(null);
          setProfile(null);
        }
      } finally {
        if (mounted) {
          clearTimeout(bootTimeout);
          setLoading(false);
        }
      }
    })();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, s) => {
      if (s?.user) {
        applySessionIfChanged(s);
        void setMeta('cached_session', s).catch(() => {});
        if (!syncingMetaRef.current && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'USER_UPDATED')) {
          const isBackgroundRefresh = profileRef.current?.id === s.user.id;
          void fetchProfile(s.user.id, isBackgroundRefresh);
        }
      } else if (event === 'SIGNED_OUT') {
        applySessionIfChanged(null);
        applyProfileIfChanged(null);
      }
    });

    return () => {
      mounted = false;
      clearTimeout(bootTimeout);
      subscription.unsubscribe();
    };
  }, [fetchProfile, applySessionIfChanged, applyProfileIfChanged]);

  async function signIn(email: string, password: string) {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new Error(translateError(error.message));
  }

  async function signUp(email: string, password: string, fullName: string, role: UserRole, companyName?: string, portalClient?: boolean) {
    const effectiveMetaRole = portalClient ? 'commercial' : role;
    const trimmedCompany = companyName?.trim() || null;

    let { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          role: effectiveMetaRole,
          company_name: trimmedCompany,
          ...(portalClient ? { portal_client: true } : {}),
        },
      },
    });

    // Fallback if remote handle_new_user() trigger fails on auto-creating the tenant (slug collision or forced RLS)
    if (error && trimmedCompany && /database error saving new user/i.test(error.message)) {
      const retry = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
            role: effectiveMetaRole,
            company_name: null,
            requested_company_name: trimmedCompany,
            ...(portalClient ? { portal_client: true } : {}),
          },
        },
      });
      if (!retry.error) {
        data = retry.data;
        error = null;
      }
    }

    if (error) throw new Error(translateError(error.message));

    if (data.session) {
      supabase.functions.invoke('whatsapp-notify', {
        body: { full_name: fullName, email, company_name: trimmedCompany },
      }).catch(() => {});

      supabase.functions.invoke('send-push', {
        body: {
          title: portalClient ? 'Demande d\'accès Portail Client' : 'Nouvelle demande de compte',
          body: `${fullName} (${email}) demande l'accès${portalClient ? ' client' : ''}${trimmedCompany ? ` pour "${trimmedCompany}"` : ''}`,
          company_name: trimmedCompany,
          url: '/',
        },
      }).catch(() => {});
    }
  }

  async function signOut(): Promise<{ hadPendingData: boolean }> {
    try {
      await supabase.auth.signOut();
    } catch (e) {
      console.warn('signOut error', e);
    }
    setSession(null);
    setProfile(null);
    await removeMeta('user_profile').catch(() => {});
    await removeMeta('cached_session').catch(() => {});
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    return { hadPendingData: false };
  }

  async function refreshProfile() {
    const live = await ensureValidSession();
    const uid = live?.user?.id ?? session?.user?.id;
    if (uid) await fetchProfile(uid);
  }

  return { session, profile, loading, signIn, signUp, signOut, refreshProfile };
}
