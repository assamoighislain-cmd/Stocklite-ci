-- Harden is_admin() and is_super_admin() with user_profiles fallback
-- (matching get_user_tenant_id()), sync auth.users metadata on INSERT OR UPDATE,
-- and backfill existing users so admin saves never fail RLS due to stale raw_user_meta_data.

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role text;
BEGIN
  SELECT raw_user_meta_data ->> 'role'
  INTO v_role
  FROM auth.users
  WHERE id = auth.uid();

  IF v_role IN ('admin', 'super_admin') THEN
    RETURN true;
  END IF;

  SELECT role::text
  INTO v_role
  FROM public.user_profiles
  WHERE id = auth.uid();

  RETURN COALESCE(v_role IN ('admin', 'super_admin'), false);
END;
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_role text;
BEGIN
  SELECT raw_user_meta_data ->> 'role'
  INTO v_role
  FROM auth.users
  WHERE id = auth.uid();

  IF v_role = 'super_admin' THEN
    RETURN true;
  END IF;

  SELECT role::text
  INTO v_role
  FROM public.user_profiles
  WHERE id = auth.uid();

  RETURN COALESCE(v_role = 'super_admin', false);
END;
$$;

-- Ensure trg_sync_auth_metadata fires on BOTH INSERT and UPDATE of user_profiles
DROP TRIGGER IF EXISTS trg_sync_auth_metadata ON public.user_profiles;
CREATE TRIGGER trg_sync_auth_metadata
  AFTER INSERT OR UPDATE OF role, tenant_id ON public.user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_auth_metadata();

-- Backfill any out-of-sync auth.users.raw_user_meta_data from user_profiles
UPDATE auth.users u
SET raw_user_meta_data = COALESCE(u.raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
  'role', p.role,
  'tenant_id', p.tenant_id
)
FROM public.user_profiles p
WHERE u.id = p.id;
