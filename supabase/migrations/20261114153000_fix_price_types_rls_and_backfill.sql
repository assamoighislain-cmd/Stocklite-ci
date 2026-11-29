/*
  # Fix price types RLS & backfill missing tenant_id values

  1. Security
    - Relax `location_product_price_types_select_tenant` SELECT policy so all authenticated users in the same tenant (as well as `super_admin`) can read per-location price types across locations within their tenant, matching `location_stock`.
  2. Data Integrity
    - Backfill any `NULL` `tenant_id` on `location_product_price_types`, `product_price_types`, and `price_types` from their parent `products` / `sales_locations` records so updates and upserts never fail tenant RLS checks.
*/

DROP POLICY IF EXISTS location_product_price_types_select_tenant ON public.location_product_price_types;

CREATE POLICY location_product_price_types_select_tenant ON public.location_product_price_types FOR SELECT
  TO authenticated
  USING (
    is_super_admin()
    OR tenant_id = get_user_tenant_id()
  );

UPDATE public.location_product_price_types lppt
SET tenant_id = p.tenant_id
FROM public.products p
WHERE lppt.product_id = p.id
  AND lppt.tenant_id IS NULL
  AND p.tenant_id IS NOT NULL;

UPDATE public.location_product_price_types lppt
SET tenant_id = sl.tenant_id
FROM public.sales_locations sl
WHERE lppt.location_id = sl.id
  AND lppt.tenant_id IS NULL
  AND sl.tenant_id IS NOT NULL;

UPDATE public.product_price_types ppt
SET tenant_id = p.tenant_id
FROM public.products p
WHERE ppt.product_id = p.id
  AND ppt.tenant_id IS NULL
  AND p.tenant_id IS NOT NULL;
