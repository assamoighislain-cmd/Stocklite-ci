/*
  # Configure Prix mini and Prix maxi as specific price types & ensure weight column on products

  1. Changes
    - Ensures `weight` numeric(12, 3) exists on `public.products`.
    - Updates legacy price types (`Détail`, `Gros`, `Demi-gros`) to `Prix mini` and `Prix maxi`.
*/

ALTER TABLE public.products
ADD COLUMN IF NOT EXISTS weight numeric(12, 3) DEFAULT NULL;

UPDATE public.price_types
SET name = 'Prix mini', color = '#f59e0b', sort_order = 0, active = true
WHERE lower(trim(name)) IN ('gros', 'demi-gros', 'demi gros');

UPDATE public.price_types
SET name = 'Prix maxi', color = '#10b981', sort_order = 1, active = true
WHERE lower(trim(name)) IN ('détail', 'detail');
