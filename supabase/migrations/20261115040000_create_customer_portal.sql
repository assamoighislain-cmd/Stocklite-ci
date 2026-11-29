/*
# Create Customer Portal (Portail des clients)

1. Schema Updates
- Add `customer_id` (uuid FK -> public.customers(id) ON DELETE SET NULL) to `public.user_profiles`.
- Expand `user_profiles_role_check` constraint to allow `'client'`.
- Update `handle_new_user()` trigger so `'client'` role and `portal_customer_id` metadata are preserved upon signup, and auto-link matching `customers` by email within the resolved tenant when applicable.

2. Security & Multi-Tenant Isolation
- Existing tenant RLS (`tenant_id = get_user_tenant_id()`) continues to isolate tenants strictly.
- Client users linked to a `customer_id` are routed exclusively to the Customer Portal interface.
*/

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_user_profiles_customer_id
  ON public.user_profiles(customer_id);

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.user_profiles'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.user_profiles DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.user_profiles
  ADD CONSTRAINT user_profiles_role_check
  CHECK (role IN ('super_admin', 'admin', 'caissier', 'gerant', 'commercial', 'controleur', 'client'));

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role          text;
  v_status        text;
  v_name          text;
  v_company_name  text;
  v_tenant_id     uuid;
  v_customer_id   uuid;
  v_admin_id      uuid;
  v_notif_title   text;
  v_notif_body    text;
  v_slug          text;
  v_portal_client boolean;
BEGIN
  v_portal_client := COALESCE((NEW.raw_user_meta_data->>'portal_client')::boolean, false);
  v_role := COALESCE(NEW.raw_user_meta_data->>'role', CASE WHEN v_portal_client THEN 'client' ELSE 'caissier' END);
  v_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');
  v_company_name := NULLIF(trim(NEW.raw_user_meta_data->>'company_name'), '');

  IF v_portal_client THEN
    v_role := 'client';
  END IF;

  IF v_role NOT IN ('admin', 'caissier', 'gerant', 'commercial', 'controleur', 'client') THEN
    v_role := 'caissier';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM user_profiles LIMIT 1) AND v_company_name IS NULL AND v_role <> 'client' THEN
    v_role := 'admin';
    v_status := 'active';
  ELSE
    v_status := 'pending';
  END IF;

  IF v_company_name IS NOT NULL THEN
    SELECT id INTO v_tenant_id
    FROM tenants
    WHERE lower(trim(name)) = lower(v_company_name)
    LIMIT 1;

    IF v_tenant_id IS NULL AND v_role <> 'client' THEN
      v_slug := lower(trim(v_company_name));
      v_slug := regexp_replace(v_slug, '[^a-z0-9]+', '-', 'g');
      v_slug := regexp_replace(v_slug, '^-+|-+$', '', 'g');
      IF v_slug = '' THEN
        v_slug := 'tenant-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
      END IF;

      INSERT INTO tenants (name, slug, active)
      VALUES (v_company_name, v_slug, true)
      RETURNING id INTO v_tenant_id;
    END IF;
  END IF;

  IF NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'portal_customer_id', '')), '') IS NOT NULL THEN
    BEGIN
      v_customer_id := (NEW.raw_user_meta_data->>'portal_customer_id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      v_customer_id := NULL;
    END;
  END IF;

  IF v_role = 'client' AND v_customer_id IS NULL AND v_tenant_id IS NOT NULL AND NEW.email IS NOT NULL THEN
    SELECT id INTO v_customer_id
    FROM customers
    WHERE tenant_id = v_tenant_id
      AND lower(trim(email)) = lower(trim(NEW.email))
    LIMIT 1;
  END IF;

  INSERT INTO user_profiles (id, email, full_name, role, status, tenant_id, customer_id)
  VALUES (NEW.id, NEW.email, v_name, v_role, v_status, v_tenant_id, v_customer_id)
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    role = EXCLUDED.role,
    status = EXCLUDED.status,
    tenant_id = EXCLUDED.tenant_id,
    customer_id = COALESCE(EXCLUDED.customer_id, user_profiles.customer_id),
    updated_at = now();

  IF v_status = 'pending' THEN
    IF v_tenant_id IS NOT NULL THEN
      SELECT id INTO v_admin_id
      FROM user_profiles
      WHERE tenant_id = v_tenant_id
        AND role = 'admin'
        AND status = 'active'
      ORDER BY created_at ASC
      LIMIT 1;

      IF v_role = 'client' THEN
        v_notif_title := 'Demande d''accès Portail Client';
        v_notif_body := format('Le client %s (%s) demande un accès au portail client (%s).', COALESCE(v_name, ''), COALESCE(NEW.email, ''), COALESCE(v_company_name, ''));
      ELSE
        v_notif_title := 'Nouvelle demande d''accès';
        v_notif_body := format('%s (%s) demande à rejoindre votre entreprise %s.', COALESCE(v_name, ''), COALESCE(NEW.email, ''), v_company_name);
      END IF;

      IF v_admin_id IS NOT NULL THEN
        INSERT INTO admin_notifications (type, title, body, tenant_id, recipient_user_id)
        VALUES ('signup_request', v_notif_title, v_notif_body, v_tenant_id, v_admin_id);
      END IF;
    ELSE
      v_notif_title := 'Nouvelle inscription à valider';
      v_notif_body := format('%s (%s) demande un compte pour l''entreprise %s.', COALESCE(v_name, ''), COALESCE(NEW.email, ''), COALESCE(v_company_name, 'non renseignée'));

      INSERT INTO admin_notifications (type, title, body)
      SELECT 'signup_request', v_notif_title, v_notif_body
      FROM user_profiles
      WHERE role = 'super_admin'
        AND status = 'active';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
