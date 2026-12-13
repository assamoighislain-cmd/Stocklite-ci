/*
# Boutique Operating Licenses & Global Monnaie (Mobile Money) Auto-Renewal

1. Pricing & Scope
   - Boutique operating licenses (`scope = 'location'`):
     - Mensuel:    10 000 FCFA / 30 jours
     - Semestriel: 50 000 FCFA / 180 jours
     - Annuel:    100 000 FCFA / 365 jours
   - Company operating license (`scope = 'tenant'`):
     - When active (`tenants.active = true AND tenants.license_expires_at > now()`),
       it takes precedence over per-boutique licenses and covers all boutiques.

2. Automatic License Creation on Payment Validation
   - Whenever a row in `license_payments` transitions to `status = 'paid'`
     (either via payment gateway webhook or super_admin validation),
     trigger `trg_auto_activate_license_on_payment_paid` atomically:
       a) Creates an active row in `subscriptions`
       b) Extends `sales_locations.license_expires_at` (for `scope = 'location'`)
          or `tenants.license_expires_at` (for `scope = 'tenant'`)
       c) Marks `license_payments.license_created = true` and links `subscription_id`

3. Security Hardening
   - Non-super-admin clients cannot tamper with `sales_locations.license_expires_at`.
   - Non-super-admin clients can only insert `status = 'pending'` rows in `license_payments`
     for their own tenant with canonical pricing enforced server-side.
   - Only `super_admin` (via `validate_license_payment` / `reject_license_payment`)
     or `service_role` (via verified payment webhook) can mark a payment as `paid`.
*/

-- 1. Add license_expires_at to sales_locations
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sales_locations' AND column_name = 'license_expires_at'
  ) THEN
    ALTER TABLE public.sales_locations ADD COLUMN license_expires_at timestamptz;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_sales_locations_license_expires_at
  ON public.sales_locations(tenant_id, license_expires_at);

-- 2. Extend license_plans with scope ('tenant' | 'location')
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'license_plans' AND column_name = 'scope'
  ) THEN
    ALTER TABLE public.license_plans ADD COLUMN scope text NOT NULL DEFAULT 'tenant';
  END IF;
END $$;

ALTER TABLE public.license_plans DROP CONSTRAINT IF EXISTS license_plans_scope_check;
ALTER TABLE public.license_plans
  ADD CONSTRAINT license_plans_scope_check CHECK (scope IN ('tenant', 'location'));

-- Ensure canonical boutique plans exist (idempotent)
INSERT INTO public.license_plans (name, duration_days, price, currency, active, sort_order, scope)
SELECT v.name, v.duration_days, v.price, v.currency, true, v.sort_order, 'location'
FROM (VALUES
  ('Boutique — Mensuel',    30,  10000, 'XOF', 10),
  ('Boutique — Semestriel', 180, 50000, 'XOF', 11),
  ('Boutique — Annuel',     365, 100000, 'XOF', 12)
) AS v(name, duration_days, price, currency, sort_order)
WHERE NOT EXISTS (
  SELECT 1 FROM public.license_plans lp
  WHERE lp.scope = 'location' AND lp.duration_days = v.duration_days
);

-- Keep canonical prices synced for boutique plans
UPDATE public.license_plans SET price = 10000,  name = 'Boutique — Mensuel',    active = true WHERE scope = 'location' AND duration_days = 30;
UPDATE public.license_plans SET price = 50000,  name = 'Boutique — Semestriel', active = true WHERE scope = 'location' AND duration_days = 180;
UPDATE public.license_plans SET price = 100000, name = 'Boutique — Annuel',     active = true WHERE scope = 'location' AND duration_days = 365;

-- 3. Extend subscriptions with scope & location_id
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'subscriptions' AND column_name = 'scope'
  ) THEN
    ALTER TABLE public.subscriptions ADD COLUMN scope text NOT NULL DEFAULT 'tenant';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'subscriptions' AND column_name = 'location_id'
  ) THEN
    ALTER TABLE public.subscriptions ADD COLUMN location_id uuid REFERENCES public.sales_locations(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'subscriptions' AND column_name = 'plan_id'
  ) THEN
    ALTER TABLE public.subscriptions ADD COLUMN plan_id uuid REFERENCES public.license_plans(id) ON DELETE SET NULL;
  END IF;
END $$;

ALTER TABLE public.subscriptions DROP CONSTRAINT IF EXISTS subscriptions_scope_check;
ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_scope_check CHECK (scope IN ('tenant', 'location'));

CREATE INDEX IF NOT EXISTS idx_subscriptions_location_id ON public.subscriptions(location_id);

-- 4. Extend license_payments for boutique + Global Monnaie self-renewal
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'license_payments' AND column_name = 'scope'
  ) THEN
    ALTER TABLE public.license_payments ADD COLUMN scope text NOT NULL DEFAULT 'tenant';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'license_payments' AND column_name = 'location_id'
  ) THEN
    ALTER TABLE public.license_payments ADD COLUMN location_id uuid REFERENCES public.sales_locations(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'license_payments' AND column_name = 'plan_id'
  ) THEN
    ALTER TABLE public.license_payments ADD COLUMN plan_id uuid REFERENCES public.license_plans(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'license_payments' AND column_name = 'payer_phone'
  ) THEN
    ALTER TABLE public.license_payments ADD COLUMN payer_phone text;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'license_payments' AND column_name = 'provider'
  ) THEN
    ALTER TABLE public.license_payments ADD COLUMN provider text;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'license_payments' AND column_name = 'subscription_id'
  ) THEN
    ALTER TABLE public.license_payments ADD COLUMN subscription_id uuid REFERENCES public.subscriptions(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'license_payments' AND column_name = 'license_created'
  ) THEN
    ALTER TABLE public.license_payments ADD COLUMN license_created boolean NOT NULL DEFAULT false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'license_payments' AND column_name = 'validated_by'
  ) THEN
    ALTER TABLE public.license_payments ADD COLUMN validated_by uuid;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'license_payments' AND column_name = 'rejection_reason'
  ) THEN
    ALTER TABLE public.license_payments ADD COLUMN rejection_reason text;
  END IF;
END $$;

ALTER TABLE public.license_payments DROP CONSTRAINT IF EXISTS license_payments_scope_check;
ALTER TABLE public.license_payments
  ADD CONSTRAINT license_payments_scope_check CHECK (scope IN ('tenant', 'location'));

CREATE INDEX IF NOT EXISTS idx_license_payments_location_id ON public.license_payments(location_id);

-- Ensure NO FORCE ROW LEVEL SECURITY on license tables so SECURITY DEFINER triggers/RPCs always work reliably
ALTER TABLE public.license_payments NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.license_plans NO FORCE ROW LEVEL SECURITY;

-- 5. Protect sales_locations.license_expires_at from non-super-admin tampering
CREATE OR REPLACE FUNCTION public.protect_sales_location_license()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.license_expires_at IS DISTINCT FROM OLD.license_expires_at THEN
    IF current_setting('app.license_bypass', true) = 'on'
       OR current_user IN ('postgres', 'service_role', 'supabase_admin')
       OR public.is_super_admin()
    THEN
      RETURN NEW;
    END IF;
    -- Silently preserve existing license_expires_at when a regular tenant admin updates shop details
    NEW.license_expires_at := OLD.license_expires_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_sales_location_license ON public.sales_locations;
CREATE TRIGGER trg_protect_sales_location_license
  BEFORE UPDATE ON public.sales_locations
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_sales_location_license();

-- 6. Enforce pricing & integrity on client-submitted license_payments
CREATE OR REPLACE FUNCTION public.enforce_license_payment_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan_price integer;
  v_plan_days integer;
  v_loc_tenant uuid;
  v_is_privileged boolean;
BEGIN
  v_is_privileged := (
    current_setting('app.license_bypass', true) = 'on'
    OR current_user IN ('postgres', 'service_role', 'supabase_admin')
    OR public.is_super_admin()
  );

  IF NEW.scope NOT IN ('tenant', 'location') THEN
    RAISE EXCEPTION 'Portée de licence invalide';
  END IF;

  -- Validate location ownership for boutique scope
  IF NEW.scope = 'location' THEN
    IF NEW.location_id IS NULL THEN
      RAISE EXCEPTION 'Une boutique doit être sélectionnée pour une licence boutique.';
    END IF;
    SELECT tenant_id INTO v_loc_tenant FROM public.sales_locations WHERE id = NEW.location_id;
    IF v_loc_tenant IS NULL OR v_loc_tenant IS DISTINCT FROM NEW.tenant_id THEN
      RAISE EXCEPTION 'Boutique introuvable ou non associée à votre entreprise.';
    END IF;

    -- Enforce canonical boutique pricing server-side
    IF NEW.plan = 'monthly' OR NEW.duration_days = 30 THEN
      NEW.plan := 'monthly';
      NEW.duration_days := 30;
      NEW.amount := 10000;
    ELSIF NEW.plan = 'semiannual' OR NEW.duration_days = 180 THEN
      NEW.plan := 'semiannual';
      NEW.duration_days := 180;
      NEW.amount := 50000;
    ELSIF NEW.plan = 'annual' OR NEW.duration_days = 365 THEN
      NEW.plan := 'annual';
      NEW.duration_days := 365;
      NEW.amount := 100000;
    ELSIF NOT v_is_privileged THEN
      RAISE EXCEPTION 'Formule boutique invalide (Mensuel 10 000 F, Semestriel 50 000 F ou Annuel 100 000 F).';
    END IF;
  ELSE
    -- Tenant scope: if a plan_id is given, enforce its price and duration for non-privileged callers
    IF NEW.plan_id IS NOT NULL AND NOT v_is_privileged THEN
      SELECT price, duration_days INTO v_plan_price, v_plan_days
      FROM public.license_plans
      WHERE id = NEW.plan_id AND active = true AND scope = 'tenant';
      IF v_plan_price IS NULL THEN
        RAISE EXCEPTION 'Plan entreprise introuvable ou inactif.';
      END IF;
      NEW.amount := v_plan_price;
      NEW.duration_days := v_plan_days;
    END IF;
    NEW.location_id := NULL;
  END IF;

  -- Non-privileged callers can only create pending payments
  IF NOT v_is_privileged THEN
    NEW.status := 'pending';
    NEW.paid_at := NULL;
    NEW.license_created := false;
    NEW.subscription_id := NULL;
    NEW.validated_by := NULL;
    NEW.created_by := COALESCE(auth.uid(), NEW.created_by);
  END IF;

  IF NEW.currency IS NULL OR NEW.currency = '' THEN
    NEW.currency := 'XOF';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_license_payment_integrity ON public.license_payments;
CREATE TRIGGER trg_enforce_license_payment_integrity
  BEFORE INSERT ON public.license_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_license_payment_integrity();

-- 7. Automatic license creation when payment is validated (status = 'paid')
CREATE OR REPLACE FUNCTION public.activate_license_from_payment(p_payment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pay public.license_payments%ROWTYPE;
  v_current_expiry timestamptz;
  v_starts_at timestamptz;
  v_ends_at timestamptz;
  v_sub_id uuid;
  v_loc_name text;
  v_tenant_name text;
BEGIN
  -- Lock row to prevent duplicate activation on concurrent webhook / click
  SELECT * INTO v_pay
  FROM public.license_payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Règlement introuvable.';
  END IF;

  IF v_pay.license_created AND v_pay.subscription_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'already_activated', true,
      'subscription_id', v_pay.subscription_id,
      'payment_id', v_pay.id
    );
  END IF;

  IF v_pay.status <> 'paid' THEN
    RAISE EXCEPTION 'Le règlement doit être validé (paid) avant activation.';
  END IF;

  PERFORM set_config('app.license_bypass', 'on', true);

  SELECT name INTO v_tenant_name FROM public.tenants WHERE id = v_pay.tenant_id;

  IF v_pay.scope = 'location' AND v_pay.location_id IS NOT NULL THEN
    SELECT license_expires_at, name INTO v_current_expiry, v_loc_name
    FROM public.sales_locations
    WHERE id = v_pay.location_id AND tenant_id = v_pay.tenant_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Boutique introuvable pour ce règlement.';
    END IF;

    v_starts_at := GREATEST(now(), COALESCE(v_current_expiry, now()));
    v_ends_at := v_starts_at + make_interval(days => GREATEST(1, COALESCE(v_pay.duration_days, 30)));

    UPDATE public.sales_locations
    SET license_expires_at = v_ends_at,
        active = true
    WHERE id = v_pay.location_id;
  ELSE
    SELECT license_expires_at INTO v_current_expiry
    FROM public.tenants
    WHERE id = v_pay.tenant_id
    FOR UPDATE;

    v_starts_at := GREATEST(now(), COALESCE(v_current_expiry, now()));
    v_ends_at := v_starts_at + make_interval(days => GREATEST(1, COALESCE(v_pay.duration_days, 30)));

    UPDATE public.tenants
    SET license_expires_at = v_ends_at,
        active = true,
        updated_at = now()
    WHERE id = v_pay.tenant_id;
  END IF;

  INSERT INTO public.subscriptions (
    tenant_id,
    location_id,
    scope,
    amount,
    currency,
    payment_method,
    payment_reference,
    starts_at,
    ends_at,
    status,
    plan_id
  ) VALUES (
    v_pay.tenant_id,
    CASE WHEN v_pay.scope = 'location' THEN v_pay.location_id ELSE NULL END,
    v_pay.scope,
    v_pay.amount,
    COALESCE(v_pay.currency, 'XOF'),
    COALESCE(v_pay.payment_method, v_pay.provider, 'mobile_money'),
    v_pay.geniuspay_reference,
    v_starts_at,
    v_ends_at,
    'active',
    v_pay.plan_id
  )
  RETURNING id INTO v_sub_id;

  UPDATE public.license_payments
  SET license_created = true,
      subscription_id = v_sub_id,
      paid_at = COALESCE(paid_at, now()),
      updated_at = now()
  WHERE id = v_pay.id;

  -- Log admin notification (best effort)
  BEGIN
    INSERT INTO public.admin_notifications (type, title, body, tenant_id, payment_id, read)
    VALUES (
      'license_payment',
      CASE WHEN v_pay.scope = 'location'
        THEN 'Licence boutique activée automatiquement'
        ELSE 'Licence entreprise activée automatiquement'
      END,
      COALESCE(v_tenant_name, 'Entreprise')
        || CASE WHEN v_loc_name IS NOT NULL THEN ' — ' || v_loc_name ELSE '' END
        || ' · ' || v_pay.amount || ' FCFA · Valide jusqu''au ' || to_char(v_ends_at, 'DD/MM/YYYY'),
      v_pay.tenant_id,
      v_pay.id,
      false
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'already_activated', false,
    'subscription_id', v_sub_id,
    'payment_id', v_pay.id,
    'scope', v_pay.scope,
    'location_id', v_pay.location_id,
    'starts_at', v_starts_at,
    'ends_at', v_ends_at
  );
END;
$$;

-- Trigger firing automatically when a payment becomes 'paid'
CREATE OR REPLACE FUNCTION public.handle_license_payment_paid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'paid' AND NOT COALESCE(NEW.license_created, false) THEN
    PERFORM public.activate_license_from_payment(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_activate_license_on_payment_paid ON public.license_payments;
CREATE TRIGGER trg_auto_activate_license_on_payment_paid
  AFTER INSERT OR UPDATE OF status ON public.license_payments
  FOR EACH ROW
  WHEN (NEW.status = 'paid' AND NEW.license_created = false)
  EXECUTE FUNCTION public.handle_license_payment_paid();

-- Notify super_admin when a company submits a pending Global Monnaie payment
CREATE OR REPLACE FUNCTION public.notify_super_admin_on_pending_license_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant_name text;
  v_loc_name text;
BEGIN
  IF NEW.status = 'pending' THEN
    BEGIN
      SELECT name INTO v_tenant_name FROM public.tenants WHERE id = NEW.tenant_id;
      IF NEW.location_id IS NOT NULL THEN
        SELECT name INTO v_loc_name FROM public.sales_locations WHERE id = NEW.location_id;
      END IF;
      INSERT INTO public.admin_notifications (type, title, body, tenant_id, payment_id, read)
      VALUES (
        'license_payment_pending',
        'Nouveau règlement licence à valider',
        COALESCE(v_tenant_name, 'Entreprise')
          || CASE WHEN v_loc_name IS NOT NULL THEN ' (' || v_loc_name || ')' ELSE ' (Entreprise)' END
          || ' — ' || NEW.amount || ' FCFA via ' || COALESCE(NEW.payment_method, NEW.provider, 'Mobile Money')
          || CASE WHEN NEW.geniuspay_reference IS NOT NULL THEN ' · Réf: ' || NEW.geniuspay_reference ELSE '' END,
        NEW.tenant_id,
        NEW.id,
        false
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_pending_license_payment ON public.license_payments;
CREATE TRIGGER trg_notify_pending_license_payment
  AFTER INSERT ON public.license_payments
  FOR EACH ROW
  WHEN (NEW.status = 'pending')
  EXECUTE FUNCTION public.notify_super_admin_on_pending_license_payment();

-- 8. Super Admin RPCs to validate or reject a Global Monnaie payment
CREATE OR REPLACE FUNCTION public.validate_license_payment(p_payment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Accès refusé : rôle Super Administrateur requis.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.license_payments
  SET status = 'paid',
      paid_at = COALESCE(paid_at, now()),
      validated_by = auth.uid(),
      rejection_reason = NULL,
      updated_at = now()
  WHERE id = p_payment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Règlement introuvable.';
  END IF;

  -- Trigger already activates it, calling activate_license_from_payment returns idempotent result
  v_result := public.activate_license_from_payment(p_payment_id);
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_license_payment(p_payment_id uuid, p_reason text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Accès refusé : rôle Super Administrateur requis.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.license_payments
  SET status = 'failed',
      rejection_reason = NULLIF(TRIM(COALESCE(p_reason, '')), ''),
      validated_by = auth.uid(),
      updated_at = now()
  WHERE id = p_payment_id AND status = 'pending';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Règlement introuvable ou déjà traité.';
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.validate_license_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_license_payment(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.activate_license_from_payment(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_license_from_payment(uuid) TO service_role;

-- 9. RLS Policies for license_payments (allow tenant admins to submit pending payments)
DROP POLICY IF EXISTS "tenant_admin_insert_license_payments" ON public.license_payments;
CREATE POLICY "tenant_admin_insert_license_payments"
  ON public.license_payments FOR INSERT
  TO authenticated
  WITH CHECK (
    status = 'pending'
    AND license_created = false
    AND paid_at IS NULL
    AND tenant_id = public.get_user_tenant_id()
    AND EXISTS (
      SELECT 1 FROM public.user_profiles
      WHERE user_profiles.id = auth.uid()
        AND user_profiles.role IN ('admin', 'super_admin')
        AND user_profiles.status = 'active'
    )
  );

DROP POLICY IF EXISTS "super_admin_update_license_payments" ON public.license_payments;
CREATE POLICY "super_admin_update_license_payments"
  ON public.license_payments FOR UPDATE
  TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS "super_admin_delete_license_payments" ON public.license_payments;
CREATE POLICY "super_admin_delete_license_payments"
  ON public.license_payments FOR DELETE
  TO authenticated
  USING (public.is_super_admin());
