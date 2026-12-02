-- ============================================================
-- TAZQOR Business Manager — Section 1 Pre-Packed Pouch/Bottle Backfill
-- Migration: 20240019_pre_packed_packaging_types.sql
-- ============================================================
-- Assigns explicit physical packaging types ('pouch' | 'bottle') inside
-- products.image_url (tier-pricing:v1 metadata) for existing inventory items:
--   - Laundry Liquid (TQR-LL): 1L -> pouch
--   - White Phenyl (TQR-WP):   1L -> bottle
--   - Dish wash (TQR-DW):      250ml -> bottle
--   - Liquid soap (TQR-LS):    250ml -> bottle
--   - Toilet cleaner (TQR-TC): 500ml -> bottle
-- ============================================================

DO $$
DECLARE
  rec RECORD;
  prefix CONSTANT TEXT := 'tier-pricing:v1:';
  payload JSONB;
  meta_obj JSONB;
  tiers_obj JSONB;
  v_row RECORD;
BEGIN
  FOR rec IN
    SELECT id, sku, image_url
    FROM products
    WHERE sku IN ('TQR-LL', 'TQR-WP', 'TQR-DW', 'TQR-LS', 'TQR-TC')
      AND status <> 'archived'
  LOOP
    IF rec.image_url IS NOT NULL AND rec.image_url LIKE (prefix || '%') THEN
      payload := substring(rec.image_url FROM length(prefix) + 1)::jsonb;
    ELSE
      tiers_obj := '{}'::jsonb;
      FOR v_row IN
        SELECT sku, pack_size, selling_price
        FROM product_variants
        WHERE product_id = rec.id
      LOOP
        tiers_obj := tiers_obj || jsonb_build_object(
          v_row.sku, jsonb_build_object('retail_price', v_row.selling_price)
        );
        IF COALESCE(v_row.pack_size, '') <> '' THEN
          tiers_obj := tiers_obj || jsonb_build_object(
            v_row.pack_size, jsonb_build_object('retail_price', v_row.selling_price)
          );
        END IF;
      END LOOP;
      payload := jsonb_build_object('tiers', tiers_obj);
    END IF;

    meta_obj := COALESCE(payload -> 'pre_packed_meta', '{}'::jsonb);

    IF rec.sku = 'TQR-LL' THEN
      meta_obj := meta_obj || '{"TQR-LL-WS-1L":"pouch"}'::jsonb;
    ELSIF rec.sku = 'TQR-WP' THEN
      meta_obj := meta_obj || '{"TQR-WP-1L":"bottle"}'::jsonb;
    ELSIF rec.sku = 'TQR-DW' THEN
      meta_obj := meta_obj || '{"TQR-DW-250M":"bottle"}'::jsonb;
    ELSIF rec.sku = 'TQR-LS' THEN
      meta_obj := meta_obj || '{"TQR-LS-250M":"bottle"}'::jsonb;
    ELSIF rec.sku = 'TQR-TC' THEN
      meta_obj := meta_obj || '{"TQR-TC-500M":"bottle"}'::jsonb;
    END IF;

    payload := jsonb_set(payload, '{pre_packed_meta}', meta_obj, true);

    UPDATE products
    SET image_url = prefix || payload::text,
        updated_at = NOW()
    WHERE id = rec.id;
  END LOOP;
END $$;
