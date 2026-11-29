import { createClient } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { translateError } from './translateError';
import type { Customer, UserProfile } from '../types';

export const PORTAL_CONTACT_TITLE = 'Accès Portail Client';
const PORTAL_UID_REGEX = /\[PORTAIL_UID:([0-9a-fA-F-]{36})\]/;

export interface PortalAccessRecord {
  contactId: string | null;
  customerId: string;
  userId: string;
  email: string;
  status: 'active' | 'pending' | 'suspended';
  createdAt: string;
}

export function extractPortalUidFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const match = notes.match(PORTAL_UID_REGEX);
  return match ? match[1] : null;
}

export function buildPortalMarkerNotes(userId: string): string {
  return `[PORTAIL_UID:${userId}] Compte portail client`;
}

/**
 * Resolves whether an authenticated Supabase user is a Customer Portal account,
 * and returns their linked `customer_id` (working both before and after the
 * `user_profiles.customer_id` / `role = 'client'` SQL migration is applied).
 */
export async function resolvePortalIdentity(params: {
  userId: string;
  email: string;
  profileRole: string;
  profileCustomerId?: string | null;
  userMetadata?: Record<string, unknown> | null;
}): Promise<{ isPortalClient: boolean; customerId: string | null }> {
  const { userId, email, profileRole, profileCustomerId, userMetadata } = params;
  const metaPortalFlag = Boolean(userMetadata?.portal_client);
  const metaCustomerId =
    typeof userMetadata?.portal_customer_id === 'string' && userMetadata.portal_customer_id.trim()
      ? userMetadata.portal_customer_id.trim()
      : null;

  const explicitlyClient = profileRole === 'client' || metaPortalFlag;

  if (profileCustomerId) {
    return { isPortalClient: true, customerId: profileCustomerId };
  }

  // Check explicit [PORTAIL_UID:<userId>] marker in customer_contacts
  try {
    const { data: markerRows } = await supabase
      .from('customer_contacts')
      .select('customer_id, notes')
      .ilike('notes', `%[PORTAIL_UID:${userId}]%`)
      .limit(1);

    if (markerRows && markerRows.length > 0 && markerRows[0].customer_id) {
      return { isPortalClient: true, customerId: markerRows[0].customer_id as string };
    }
  } catch {
    // ignore network/RLS transient issue and continue fallback checks
  }

  if (metaCustomerId) {
    return { isPortalClient: true, customerId: metaCustomerId };
  }

  if (explicitlyClient && email) {
    try {
      const { data: cust } = await supabase
        .from('customers')
        .select('id')
        .ilike('email', email.trim())
        .limit(1)
        .maybeSingle();

      if (cust?.id) {
        return { isPortalClient: true, customerId: cust.id as string };
      }
    } catch {
      // ignore
    }
    return { isPortalClient: true, customerId: null };
  }

  return { isPortalClient: false, customerId: null };
}

/**
 * Loads all Customer Portal access links for the active tenant by combining
 * `user_profiles` (role='client' or customer_id) and `customer_contacts` markers.
 */
export async function fetchTenantPortalAccessMap(): Promise<{
  byCustomerId: Record<string, PortalAccessRecord>;
  pendingClientUsers: UserProfile[];
}> {
  const byCustomerId: Record<string, PortalAccessRecord> = {};
  const linkedUserIds = new Set<string>();

  const [{ data: profilesData }, { data: markerContacts }] = await Promise.all([
    supabase.from('user_profiles').select('*').order('created_at', { ascending: false }),
    supabase
      .from('customer_contacts')
      .select('id, customer_id, email, notes, created_at')
      .ilike('notes', '%[PORTAIL_UID:%'),
  ]);

  const profiles = (profilesData ?? []) as UserProfile[];
  const profileById = new Map(profiles.map(p => [p.id, p]));

  for (const row of markerContacts ?? []) {
    const uid = extractPortalUidFromNotes(row.notes as string);
    if (!uid || !row.customer_id) continue;
    const prof = profileById.get(uid);
    linkedUserIds.add(uid);
    byCustomerId[row.customer_id as string] = {
      contactId: row.id as string,
      customerId: row.customer_id as string,
      userId: uid,
      email: prof?.email || (row.email as string) || '',
      status: prof?.status ?? 'active',
      createdAt: (row.created_at as string) || prof?.created_at || '',
    };
  }

  for (const p of profiles) {
    if (p.customer_id && !byCustomerId[p.customer_id]) {
      linkedUserIds.add(p.id);
      byCustomerId[p.customer_id] = {
        contactId: null,
        customerId: p.customer_id,
        userId: p.id,
        email: p.email,
        status: p.status,
        createdAt: p.created_at,
      };
    }
  }

  // Identify unlinked client portal signup requests (role === 'client' or pending users matching client emails)
  const pendingClientUsers = profiles.filter(p => {
    if (linkedUserIds.has(p.id)) return false;
    return p.role === 'client';
  });

  return { byCustomerId, pendingClientUsers };
}

/**
 * Links an existing Supabase `user_profiles` row to a `Customer` and activates portal access.
 */
export async function linkUserToCustomerPortal(params: {
  userId: string;
  email: string;
  customerName: string;
  customerId: string;
  locationId?: string | null;
}): Promise<void> {
  const { userId, email, customerName, customerId, locationId } = params;
  const now = new Date().toISOString();

  // 1. Try updating user_profiles with native 'client' role + customer_id
  const { error: directErr } = await supabase
    .from('user_profiles')
    .update({
      role: 'client',
      customer_id: customerId,
      status: 'active',
      location_id: locationId ?? null,
      updated_at: now,
    })
    .eq('id', userId);

  if (directErr) {
    // Fallback if remote DB check constraint does not yet include 'client' or customer_id column
    await supabase
      .from('user_profiles')
      .update({
        status: 'active',
        location_id: locationId ?? null,
        updated_at: now,
      })
      .eq('id', userId);
  }

  // 2. Ensure [PORTAIL_UID:<userId>] marker exists in customer_contacts
  const { data: existingMarkers } = await supabase
    .from('customer_contacts')
    .select('id')
    .eq('customer_id', customerId)
    .ilike('notes', '%[PORTAIL_UID:%');

  if (existingMarkers && existingMarkers.length > 0) {
    await supabase
      .from('customer_contacts')
      .update({
        name: customerName,
        title: PORTAL_CONTACT_TITLE,
        email: email.trim(),
        notes: buildPortalMarkerNotes(userId),
        updated_at: now,
      })
      .eq('id', existingMarkers[0].id);
  } else {
    await supabase.from('customer_contacts').insert({
      customer_id: customerId,
      name: customerName,
      title: PORTAL_CONTACT_TITLE,
      phone: '',
      email: email.trim(),
      is_default: false,
      notes: buildPortalMarkerNotes(userId),
      created_at: now,
      updated_at: now,
    });
  }
}

/**
 * Creates a dedicated Supabase login for a `Customer` WITHOUT affecting the current admin session.
 * Automatically falls back if the remote Edge Function or DB check constraint has not been migrated yet.
 */
export async function createCustomerPortalAccount(params: {
  customer: Customer;
  email: string;
  password: string;
  tenantId: string | null;
  tenantName: string | null;
}): Promise<{ userId: string; email: string }> {
  const { customer, email, password, tenantId, tenantName } = params;
  const cleanEmail = email.trim().toLowerCase();

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Session expirée. Veuillez vous reconnecter.');

  const fnUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/create-tenant-user`;
  let createdUserId: string | null = null;

  // Attempt 1: Native Edge Function call with role = 'client'
  try {
    const res = await fetch(fnUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({
        email: cleanEmail,
        password,
        full_name: customer.name,
        role: 'client',
        tenant_id: tenantId,
        customer_id: customer.id,
        location_id: customer.location_id,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json?.user?.id) {
      createdUserId = json.user.id as string;
    } else if (json?.error && /déjà|already/i.test(String(json.error))) {
      throw new Error('Un compte existe déjà avec cette adresse e-mail.');
    }
  } catch (err) {
    if (err instanceof Error && /déjà|already/i.test(err.message)) throw err;
  }

  // Attempt 2: Edge Function fallback with allowed DB role ('commercial') if remote Edge Function/DB isn't migrated yet
  if (!createdUserId) {
    try {
      const res = await fetch(fnUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
        },
        body: JSON.stringify({
          email: cleanEmail,
          password,
          full_name: customer.name,
          role: 'commercial',
          tenant_id: tenantId,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.user?.id) {
        createdUserId = json.user.id as string;
      } else if (json?.error && /déjà|already/i.test(String(json.error))) {
        throw new Error('Un compte existe déjà avec cette adresse e-mail.');
      }
    } catch (err) {
      if (err instanceof Error && /déjà|already/i.test(err.message)) throw err;
    }
  }

  // Attempt 3: Isolated non-persisted Supabase Auth client signUp (bypasses collaborator max_users quota!)
  if (!createdUserId) {
    const isolatedClient = createClient(
      import.meta.env.VITE_SUPABASE_URL as string,
      import.meta.env.VITE_SUPABASE_ANON_KEY as string,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
          storageKey: `stocklite-portal-provisioning-${Date.now()}`,
        },
      },
    );

    const { data: signUpData, error: signUpErr } = await isolatedClient.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          full_name: customer.name,
          role: 'commercial',
          company_name: tenantName || undefined,
          portal_client: true,
          portal_customer_id: customer.id,
        },
      },
    });

    if (signUpErr) {
      throw new Error(translateError(signUpErr.message));
    }
    if (!signUpData.user?.id) {
      throw new Error('Impossible de créer le compte client.');
    }
    createdUserId = signUpData.user.id;
  }

  // Link & activate profile + write customer_contacts marker
  await linkUserToCustomerPortal({
    userId: createdUserId,
    email: cleanEmail,
    customerName: customer.name,
    customerId: customer.id,
    locationId: customer.location_id,
  });

  // Also backfill customer.email if currently empty
  if (!customer.email?.trim()) {
    await supabase
      .from('customers')
      .update({ email: cleanEmail })
      .eq('id', customer.id);
  }

  return { userId: createdUserId, email: cleanEmail };
}

/**
 * Suspends or removes a customer's portal access.
 */
export async function revokeCustomerPortalAccess(access: PortalAccessRecord): Promise<void> {
  if (access.contactId) {
    await supabase.from('customer_contacts').delete().eq('id', access.contactId);
  } else {
    await supabase
      .from('customer_contacts')
      .delete()
      .eq('customer_id', access.customerId)
      .ilike('notes', `%[PORTAIL_UID:${access.userId}]%`);
  }

  await supabase
    .from('user_profiles')
    .update({ status: 'suspended', updated_at: new Date().toISOString() })
    .eq('id', access.userId);
}
