/*
# Fix "Database error saving new user" when creating a company or signing up

## Root Causes Addressed
1. `tenants.slug` UNIQUE collision inside `handle_new_user()`:
   When signing up with a `company_name` whose normalized slug matches an existing
   tenant (e.g. different accents/spaces/punctuation), `INSERT INTO tenants` failed
   with `unique_violation`, causing Supabase Auth to return
   "Database error saving new user".
2. `FORCE ROW LEVEL SECURITY` on `tenants`, `user_profiles`, and `sales_locations`:
   During signup (`auth.uid() IS NULL`), `SECURITY DEFINER` triggers inserting into
   these tables could be rejected by RLS policies checking `is_super_admin()` or
   `is_admin()`. Keeping `ENABLE ROW LEVEL SECURITY` with `NO FORCE ROW LEVEL SECURITY`
   preserves full RLS tenant isolation for all `anon` and `authenticated` API roles
   while allowing `postgres`-owned `SECURITY DEFINER` triggers to operate reliably.
3. `trg_sync_auth_metadata` firing on `AFTER INSERT` of `user_profiles`:
   Accessing `OLD.*` during `INSERT` (or updating `auth.users` inside its own
   `AFTER INSERT` trigger) caused user creation to fail.
4. Missing `user_profiles.customer_id` column or non-isolated `admin_notifications`
   / default `sales_locations` side effects aborting the entire signup transaction.
*/

-- 1. Ensure user_profiles schema & role check are up to date
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL;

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
  CHECK (role IN ('super_admin', 'admin', 'caissier', 'gerant', 'commercial', 'controleur', 'auditeur_fne', 'client'));

-- 2. Keep RLS enabled for all client roles, but allow table-owner SECURITY DEFINER triggers
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants NO FORCE ROW LEVEL SECURITY;

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles NO FORCE ROW LEVEL SECURITY;

ALTER TABLE public.sales_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_locations NO FORCE ROW LEVEL SECURITY;

-- 3. Fix auth metadata sync trigger so INSERT into user_profiles never crashes
CREATE OR REPLACE FUNCTION public.sync_user_metadata_to_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.full_name IS DISTINCT FROM OLD.full_name
  THEN
    BEGIN
      UPDATE auth.users
      SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb)
        || jsonb_build_object(
          'role', NEW.role,
          'tenant_id', NEW.tenant_id::text,
          'full_name', NEW.full_name
        )
      WHERE id = NEW.id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_auth_metadata()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.full_name IS DISTINCT FROM OLD.full_name
  THEN
    BEGIN
      UPDATE auth.users
      SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb)
        || jsonb_build_object(
          'role', NEW.role,
          'tenant_id', NEW.tenant_id::text,
          'full_name', NEW.full_name
        )
      WHERE id = NEW.id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_auth_metadata ON public.user_profiles;
CREATE TRIGGER trg_sync_auth_metadata
  AFTER UPDATE OF role, tenant_id, full_name ON public.user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_user_metadata_to_auth();

-- 4. Make default sales location trigger non-blocking on error
CREATE OR REPLACE FUNCTION public.auto_create_default_sales_location()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM public.sales_locations WHERE tenant_id = NEW.id
    ) THEN
      INSERT INTO public.sales_locations (name, active, sort_order, tenant_id)
      VALUES ('PV 1', true, 0, NEW.id);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'auto_create_default_sales_location failed for tenant %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_tenant_created_default_location ON public.tenants;
CREATE TRIGGER on_tenant_created_default_location
  AFTER INSERT ON public.tenants
  FOR EACH ROW
  EXECUTE FUNCTION public.auto_create_default_sales_location();

-- 5. Harden handle_new_user() against slug collisions & notification errors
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
  v_base_slug     text;
  v_portal_client boolean;
BEGIN
  BEGIN
    v_portal_client := COALESCE((NEW.raw_user_meta_data->>'portal_client')::boolean, false);
  EXCEPTION WHEN OTHERS THEN
    v_portal_client := false;
  END;

  v_role := COALESCE(NEW.raw_user_meta_data->>'role', CASE WHEN v_portal_client THEN 'client' ELSE 'caissier' END);
  v_name := COALESCE(NEW.raw_user_meta_data->>'full_name', '');
  v_company_name := NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'company_name', '')), '');

  IF v_portal_client THEN
    v_role := 'client';
  END IF;

  IF v_role NOT IN ('admin', 'caissier', 'gerant', 'commercial', 'controleur', 'auditeur_fne', 'client') THEN
    v_role := 'caissier';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.user_profiles LIMIT 1) AND v_company_name IS NULL AND v_role <> 'client' THEN
    v_role := 'admin';
    v_status := 'active';
  ELSE
    v_status := 'pending';
  END IF;

  IF v_company_name IS NOT NULL THEN
    SELECT id INTO v_tenant_id
    FROM public.tenants
    WHERE lower(trim(name)) = lower(v_company_name)
    LIMIT 1;

    IF v_tenant_id IS NULL AND v_role <> 'client' THEN
      v_base_slug := lower(trim(v_company_name));
      v_base_slug := regexp_replace(v_base_slug, '[^a-z0-9]+', '-', 'g');
      v_base_slug := regexp_replace(v_base_slug, '^-+|-+$', '', 'g');
      IF v_base_slug = '' THEN
        v_base_slug := 'tenant-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
      END IF;

      v_slug := v_base_slug;
      IF EXISTS (SELECT 1 FROM public.tenants WHERE slug = v_slug) THEN
        v_slug := v_base_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
      END IF;

      BEGIN
        INSERT INTO public.tenants (name, slug, active)
        VALUES (v_company_name, v_slug, true)
        RETURNING id INTO v_tenant_id;
      EXCEPTION WHEN unique_violation THEN
        v_slug := v_base_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
        INSERT INTO public.tenants (name, slug, active)
        VALUES (v_company_name, v_slug, true)
        RETURNING id INTO v_tenant_id;
      END;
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
    FROM public.customers
    WHERE tenant_id = v_tenant_id
      AND lower(trim(email)) = lower(trim(NEW.email))
    LIMIT 1;
  END IF;

  INSERT INTO public.user_profiles (id, email, full_name, role, status, tenant_id, customer_id)
  VALUES (NEW.id, NEW.email, v_name, v_role, v_status, v_tenant_id, v_customer_id)
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    role = EXCLUDED.role,
    status = EXCLUDED.status,
    tenant_id = COALESCE(EXCLUDED.tenant_id, user_profiles.tenant_id),
    customer_id = COALESCE(EXCLUDED.customer_id, user_profiles.customer_id),
    updated_at = now();

  IF v_status = 'pending' THEN
    BEGIN
      IF v_tenant_id IS NOT NULL THEN
        SELECT id INTO v_admin_id
        FROM public.user_profiles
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
          INSERT INTO public.admin_notifications (type, title, body, tenant_id, recipient_user_id)
          VALUES ('signup_request', v_notif_title, v_notif_body, v_tenant_id, v_admin_id);
        END IF;
      ELSE
        v_notif_title := 'Nouvelle inscription à valider';
        v_notif_body := format('%s (%s) demande un compte pour l''entreprise %s.', COALESCE(v_name, ''), COALESCE(NEW.email, ''), COALESCE(v_company_name, 'non renseignée'));

        INSERT INTO public.admin_notifications (type, title, body)
        SELECT 'signup_request', v_notif_title, v_notif_body
        FROM public.user_profiles
        WHERE role = 'super_admin'
          AND status = 'active';
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'handle_new_user notification failed for user %: %', NEW.id, SQLERRM;
    END;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
