-- ============================================================
-- TAZQOR Business Manager — Section 2 Pouch/Bottle & Canonical 4-Part Variant SKUs
-- Migration: 20240020_section2_packaging_and_variant_skus.sql
-- ============================================================
-- Upgrades existing product_variants SKUs to canonical 4-part format:
--   TQR-[PROD]-[SIZE]-[CUST]-[PKG]
--     * CUST: WS (Wholesaler) | RET (Retailer) | RSL (Reseller)
--     * PKG : PCH (Pouch)     | BTL (Bottle)
--
-- Mappings:
--   1. Existing single-variant Bottle products -> Retailer Bottle:
--      - TQR-WP-1L    -> TQR-WP-1L-RET-BTL     (1L (Retail WOP • Bottle))
--      - TQR-TC-500M  -> TQR-TC-500ML-RET-BTL  (500ml (Retail WOP • Bottle))
--      - TQR-DW-250M  -> TQR-DW-250ML-RET-BTL  (250ml (Retail WOP • Bottle))
--      - TQR-LS-250M  -> TQR-LS-250ML-RET-BTL  (250ml (Retail WOP • Bottle))
--   2. Existing Laundry Liquid category variants -> Pouch across all 3 categories:
--      - TQR-LL-WS-*  -> TQR-LL-<SIZE>-WS-PCH  (<Size> (Wholesale WP • Pouch))
--      - TQR-LL-RET-* -> TQR-LL-<SIZE>-RET-PCH (<Size> (Retail WOP • Pouch))
--      - TQR-LL-RSL-* -> TQR-LL-<SIZE>-RSL-PCH (<Size> (Reseller WOP • Pouch))
--   3. Syncs products.image_url (tier-pricing:v1 metadata) tiers & pre_packed_meta
--      keys without modifying variant UUIDs (preserving batches, orders, invoices, combos).
-- ============================================================

BEGIN;

ALTER TABLE product_variants DISABLE TRIGGER trg_variant_sku_permanence;

DO $$
DECLARE
  v_map RECORD;
  rec RECORD;
  prefix CONSTANT TEXT := 'tier-pricing:v1:';
  payload JSONB;
  tiers_obj JSONB;
  meta_obj JSONB;
  v_row RECORD;
  tier_entry JSONB;
  sku_upper TEXT;
BEGIN
  -- 1. Migrate legacy & intermediate SKUs cleanly inside triggers-disabled guard
  FOR v_map IN
    SELECT * FROM (VALUES
      -- 4 existing Retailer Bottle products
      ('TQR-DW-250M',   'TQR-DW-250ML-RET-BTL',  '250ml (Retail WOP • Bottle)'),
      ('TQR-LS-250M',   'TQR-LS-250ML-RET-BTL',  '250ml (Retail WOP • Bottle)'),
      ('TQR-TC-500M',   'TQR-TC-500ML-RET-BTL',  '500ml (Retail WOP • Bottle)'),
      ('TQR-WP-1L',     'TQR-WP-1L-RET-BTL',     '1L (Retail WOP • Bottle)'),
      -- Laundry Liquid Wholesaler Pouches
      ('TQR-LL-WS-1L',  'TQR-LL-1L-WS-PCH',      '1L (Wholesale WP • Pouch)'),
      ('TQR-LL-WS-2L',  'TQR-LL-2L-WS-PCH',      '2L (Wholesale WP • Pouch)'),
      ('TQR-LL-WS-5L',  'TQR-LL-5L-WS-PCH',      '5L (Wholesale WP • Pouch)'),
      -- Laundry Liquid Retailer Pouches
      ('TQR-LL-RET-1L', 'TQR-LL-1L-RET-PCH',     '1L (Retail WOP • Pouch)'),
      ('TQR-LL-RET-2L', 'TQR-LL-2L-RET-PCH',     '2L (Retail WOP • Pouch)'),
      ('TQR-LL-RET-5L', 'TQR-LL-5L-RET-PCH',     '5L (Retail WOP • Pouch)'),
      ('TQR-LL-RET-10L','TQR-LL-10L-RET-PCH',    '10L (Retail WOP • Pouch)'),
      -- Laundry Liquid Reseller Pouches
      ('TQR-LL-RSL-1L', 'TQR-LL-1L-RSL-PCH',     '1L (Reseller WOP • Pouch)'),
      ('TQR-LL-RSL-5L', 'TQR-LL-5L-RSL-PCH',     '5L (Reseller WOP • Pouch)'),
      ('TQR-LL-RSL-25L','TQR-LL-25L-RSL-PCH',    '25L (Reseller WOP • Pouch)'),
      ('TQR-LL-RSL-50L','TQR-LL-50L-RSL-PCH',    '50L (Reseller WOP • Pouch)')
    ) AS m(old_sku, new_sku, new_name)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM product_variants WHERE UPPER(sku) = UPPER(v_map.new_sku)
    ) THEN
      UPDATE product_variants
      SET sku = v_map.new_sku,
          name = v_map.new_name,
          updated_at = NOW()
      WHERE UPPER(sku) = UPPER(v_map.old_sku);
    END IF;
  END LOOP;

  -- 2. Rebuild tier-pricing:v1 metadata cleanly on affected active single products
  FOR rec IN
    SELECT id, name, sku, image_url
    FROM products
    WHERE sku IN ('TQR-LL', 'TQR-WP', 'TQR-DW', 'TQR-LS', 'TQR-TC')
      AND status <> 'archived'
  LOOP
    IF rec.image_url IS NOT NULL AND rec.image_url LIKE (prefix || '%') THEN
      payload := substring(rec.image_url FROM length(prefix) + 1)::jsonb;
    ELSE
      payload := '{}'::jsonb;
    END IF;

    tiers_obj := '{}'::jsonb;
    meta_obj := '{}'::jsonb;

    FOR v_row IN
      SELECT sku, name, pack_size, selling_price
      FROM product_variants
      WHERE product_id = rec.id
      ORDER BY sku ASC
    LOOP
      sku_upper := UPPER(COALESCE(v_row.sku, ''));
      IF sku_upper = '' THEN
        CONTINUE;
      END IF;

      -- Categorized tier price entry
      IF sku_upper ~ '(^|-)WS($|-)' THEN
        tier_entry := jsonb_build_object('wholesale_price', v_row.selling_price);
      ELSIF sku_upper ~ '(^|-)RSL($|-)' THEN
        tier_entry := jsonb_build_object('reseller_price', v_row.selling_price);
      ELSIF sku_upper ~ '(^|-)RET($|-)' THEN
        tier_entry := jsonb_build_object('retail_price', v_row.selling_price);
      ELSIF sku_upper LIKE '%-BULK-LOOSE' THEN
        tier_entry := jsonb_build_object('retail_price', v_row.selling_price, 'wholesale_price', v_row.selling_price);
      ELSE
        tier_entry := jsonb_build_object('retail_price', v_row.selling_price);
      END IF;

      tiers_obj := tiers_obj || jsonb_build_object(sku_upper, tier_entry);
      IF COALESCE(v_row.pack_size, '') <> '' THEN
        tiers_obj := jsonb_set(
          tiers_obj,
          ARRAY[v_row.pack_size],
          COALESCE(tiers_obj -> v_row.pack_size, '{}'::jsonb) || tier_entry,
          true
        );
      END IF;

      -- Explicit packaging map entry (exclude bulk loose tank)
      IF NOT (sku_upper LIKE '%-BULK-LOOSE') THEN
        IF sku_upper ~ '(^|-)PCH($|-)' OR LOWER(COALESCE(v_row.name, '')) LIKE '%pouch%' THEN
          meta_obj := meta_obj || jsonb_build_object(sku_upper, 'pouch');
        ELSIF sku_upper ~ '(^|-)BTL($|-)' OR LOWER(COALESCE(v_row.name, '')) LIKE '%bottle%' THEN
          meta_obj := meta_obj || jsonb_build_object(sku_upper, 'bottle');
        END IF;
      END IF;
    END LOOP;

    payload := jsonb_set(payload, '{tiers}', tiers_obj, true);
    IF meta_obj <> '{}'::jsonb THEN
      payload := jsonb_set(payload, '{pre_packed_meta}', meta_obj, true);
    END IF;

    UPDATE products
    SET image_url = prefix || payload::text,
        updated_at = NOW()
    WHERE id = rec.id;
  END LOOP;
END $$;

ALTER TABLE product_variants ENABLE TRIGGER trg_variant_sku_permanence;

COMMIT;
