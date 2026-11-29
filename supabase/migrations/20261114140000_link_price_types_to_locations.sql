/*
  # Link specific price types to sales locations (points de vente)

  1. Changes
    - Adds `location_id` column to `public.price_types` referencing `public.sales_locations(id)` with `ON DELETE SET NULL`.
    - Adds index `idx_price_types_location` on `public.price_types(location_id)`.
*/

ALTER TABLE public.price_types
ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES public.sales_locations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_price_types_location ON public.price_types(location_id);
