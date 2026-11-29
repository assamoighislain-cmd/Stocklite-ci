/*
  # Ajout de la colonne Poids (weight) à la table products

  1. Modifications
    - `products` : ajout de la colonne `weight` (numeric, nullable) pour stocker le poids unitaire de l'article (en kg).
*/

ALTER TABLE IF EXISTS public.products
  ADD COLUMN IF NOT EXISTS weight numeric(12, 3) DEFAULT NULL;
