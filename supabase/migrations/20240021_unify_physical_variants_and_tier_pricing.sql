-- ============================================================
-- TAZQOR Business Manager — Unify Physical Product Variants & Customer Tier Pricing
-- Migration: 20240021_unify_physical_variants_and_tier_pricing.sql
-- ============================================================
-- Principles:
--   1. One physical product_variants row per Product + Capacity + Packaging:
--      Canonical SKU: TQR-[PROD]-[SIZE]-[PCH|BTL]
--   2. Consolidates duplicate customer-split variants on TQR-LL (Laundry Liquid)
--      from 11 customer-bound rows down to 6 unified physical Pouch rows:
--      - TQR-LL-1L-PCH  (retains existing 6-unit batch on e62f8b91-72d6-4111-a77f-867918735774)
--      - TQR-LL-2L-PCH
--      - TQR-LL-5L-PCH
--      - TQR-LL-10L-PCH
--      - TQR-LL-25L-PCH
--      - TQR-LL-50L-PCH
--   3. Upgrades single-variant Bottle products cleanly to TQR-[PROD]-[SIZE]-BTL
--      without altering variant UUIDs (preserving batches, orders, invoices, combos):
--      - TQR-DW-250ML-BTL
--      - TQR-LS-250ML-BTL
--      - TQR-TC-500ML-BTL
--      - TQR-WP-1L-BTL
--   4. Stores per-customer-tier costs, selling prices, and packaging metadata cleanly
--      inside products.image_url (tier-pricing:v1) keyed by canonical physical SKU.
-- ============================================================

ALTER TABLE product_variants DISABLE TRIGGER trg_variant_sku_permanence;

DO $$
DECLARE
  v_dup RECORD;
  v_upd RECORD;
  prefix CONSTANT TEXT := 'tier-pricing:v1:';
BEGIN
  -- 1. Re-point any references & remove duplicate customer-split variants on TQR-LL
  FOR v_dup IN
    SELECT * FROM (VALUES
      ('1802a89d-5296-4319-bc71-92d26fb2192e'::uuid, 'e62f8b91-72d6-4111-a77f-867918735774'::uuid),
      ('b78fb8f4-7cf7-415b-bf93-613e3ce7f793'::uuid, 'e62f8b91-72d6-4111-a77f-867918735774'::uuid),
      ('cc1cecf5-0ff5-4993-9937-81907558dca1'::uuid, 'a6131c5e-6c74-4bd3-94fc-fb3fc0c7db9a'::uuid),
      ('bf78f02c-cec9-4f84-8205-d4dcd28af9fd'::uuid, '35f305ed-2e74-41c9-9485-0e99b29e6798'::uuid),
      ('cd5165b5-1852-4c47-a29f-f39e4677f744'::uuid, '35f305ed-2e74-41c9-9485-0e99b29e6798'::uuid)
    ) AS m(old_id, keep_id)
  LOOP
    IF EXISTS (SELECT 1 FROM product_variants WHERE id = v_dup.old_id)
       AND EXISTS (SELECT 1 FROM product_variants WHERE id = v_dup.keep_id) THEN
      UPDATE batches SET product_variant_id = v_dup.keep_id WHERE product_variant_id = v_dup.old_id;
      UPDATE stock_movements SET product_variant_id = v_dup.keep_id WHERE product_variant_id = v_dup.old_id;
      UPDATE order_items SET product_variant_id = v_dup.keep_id WHERE product_variant_id = v_dup.old_id;
      UPDATE invoice_items SET product_variant_id = v_dup.keep_id WHERE product_variant_id = v_dup.old_id;
      UPDATE combo_pack_items SET component_variant_id = v_dup.keep_id WHERE component_variant_id = v_dup.old_id;
      DELETE FROM product_variants WHERE id = v_dup.old_id;
    END IF;
  END LOOP;

  -- 2. Rename surviving physical variants to canonical TQR-[PROD]-[SIZE]-[PCH|BTL]
  FOR v_upd IN
    SELECT * FROM (VALUES
      -- Laundry Liquid unified Pouch packs (cost_price = base product cost; selling_price = Retailer/Reseller reference)
      ('e62f8b91-72d6-4111-a77f-867918735774'::uuid, 'TQR-LL-1L-PCH',  '1L (Pouch)',     46.80::numeric,   62.00::numeric),
      ('a6131c5e-6c74-4bd3-94fc-fb3fc0c7db9a'::uuid, 'TQR-LL-2L-PCH',  '2L (Pouch)',     93.60::numeric,  112.00::numeric),
      ('35f305ed-2e74-41c9-9485-0e99b29e6798'::uuid, 'TQR-LL-5L-PCH',  '5L (Pouch)',    234.00::numeric,  287.00::numeric),
      ('a65adb54-a1ae-4b57-8741-1c34685b5afa'::uuid, 'TQR-LL-10L-PCH', '10L (Pouch)',   468.00::numeric,  538.00::numeric),
      ('6c39e8df-428f-4b90-817a-c87d432c8e12'::uuid, 'TQR-LL-25L-PCH', '25L (Pouch)',  1170.00::numeric, 1300.00::numeric),
      ('0f96fb2f-6a5b-40b5-8072-f3e4bc4f0b39'::uuid, 'TQR-LL-50L-PCH', '50L (Pouch)',  2340.00::numeric, 2500.00::numeric),
      -- Single-variant Bottle products (preserving variant UUIDs & all batch/order/invoice/combo refs)
      ('67a4d821-150a-4447-baee-d455dfd37353'::uuid, 'TQR-DW-250ML-BTL', '250ml (Bottle)', 26.78::numeric, 45.00::numeric),
      ('d48b815a-b00f-49fa-a863-7213e99fcce4'::uuid, 'TQR-LS-250ML-BTL', '250ml (Bottle)', 32.70::numeric, 45.00::numeric),
      ('92e70ea6-d8a2-4c1b-a207-26358879775b'::uuid, 'TQR-TC-500ML-BTL', '500ml (Bottle)', 34.50::numeric, 60.00::numeric),
      ('5de44c13-7037-455f-8377-2a19b99dce5f'::uuid, 'TQR-WP-1L-BTL',    '1L (Bottle)',    30.95::numeric, 60.00::numeric)
    ) AS u(vid, new_sku, new_name, new_cost, new_sell)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM product_variants WHERE UPPER(sku) = UPPER(v_upd.new_sku) AND id <> v_upd.vid
    ) THEN
      UPDATE product_variants
      SET sku = v_upd.new_sku,
          name = v_upd.new_name,
          cost_price = v_upd.new_cost,
          selling_price = v_upd.new_sell,
          updated_at = NOW()
      WHERE id = v_upd.vid;
    END IF;
  END LOOP;

  -- 3. Remove customer tier code from existing Laundry Liquid 1L batch number
  IF NOT EXISTS (SELECT 1 FROM batches WHERE batch_number = 'STK-LL-1L-PCH-2611-01') THEN
    UPDATE batches
    SET batch_number = 'STK-LL-1L-PCH-2611-01',
        updated_at = NOW()
    WHERE batch_number = 'STK-LL-WS-1L-2611-01';
  END IF;

  -- 4. Update Laundry Liquid tier-pricing:v1 JSON cleanly with unified physical SKU keys
  UPDATE products
  SET image_url = prefix || jsonb_build_object(
    'tiers', jsonb_build_object(
      'TQR-LL-1L-PCH', jsonb_build_object(
        'packaging_type', 'pouch',
        'wholesale_cost', 50.30, 'wholesale_price', 58.00,
        'retail_cost', 46.80,    'retail_price', 62.00,
        'reseller_cost', 46.80,  'reseller_price', 62.00
      ),
      'TQR-LL-2L-PCH', jsonb_build_object(
        'packaging_type', 'pouch',
        'wholesale_cost', 97.10, 'wholesale_price', 106.00,
        'retail_cost', 93.60,    'retail_price', 112.00
      ),
      'TQR-LL-5L-PCH', jsonb_build_object(
        'packaging_type', 'pouch',
        'wholesale_cost', 237.50, 'wholesale_price', 285.00,
        'retail_cost', 234.00,    'retail_price', 287.00,
        'reseller_cost', 234.00,  'reseller_price', 287.00
      ),
      'TQR-LL-10L-PCH', jsonb_build_object(
        'packaging_type', 'pouch',
        'retail_cost', 468.00, 'retail_price', 538.00
      ),
      'TQR-LL-25L-PCH', jsonb_build_object(
        'packaging_type', 'pouch',
        'reseller_cost', 1170.00, 'reseller_price', 1300.00
      ),
      'TQR-LL-50L-PCH', jsonb_build_object(
        'packaging_type', 'pouch',
        'reseller_cost', 2340.00, 'reseller_price', 2500.00
      ),
      '1L', jsonb_build_object(
        'packaging_type', 'pouch',
        'wholesale_cost', 50.30, 'wholesale_price', 58.00,
        'retail_cost', 46.80,    'retail_price', 62.00,
        'reseller_cost', 46.80,  'reseller_price', 62.00
      ),
      '2L', jsonb_build_object(
        'packaging_type', 'pouch',
        'wholesale_cost', 97.10, 'wholesale_price', 106.00,
        'retail_cost', 93.60,    'retail_price', 112.00
      ),
      '5L', jsonb_build_object(
        'packaging_type', 'pouch',
        'wholesale_cost', 237.50, 'wholesale_price', 285.00,
        'retail_cost', 234.00,    'retail_price', 287.00,
        'reseller_cost', 234.00,  'reseller_price', 287.00
      ),
      '10L', jsonb_build_object(
        'packaging_type', 'pouch',
        'retail_cost', 468.00, 'retail_price', 538.00
      ),
      '25L', jsonb_build_object(
        'packaging_type', 'pouch',
        'reseller_cost', 1170.00, 'reseller_price', 1300.00
      ),
      '50L', jsonb_build_object(
        'packaging_type', 'pouch',
        'reseller_cost', 2340.00, 'reseller_price', 2500.00
      )
    ),
    'pre_packed_meta', jsonb_build_object(
      'TQR-LL-1L-PCH', 'pouch',
      'TQR-LL-2L-PCH', 'pouch',
      'TQR-LL-5L-PCH', 'pouch',
      'TQR-LL-10L-PCH', 'pouch',
      'TQR-LL-25L-PCH', 'pouch',
      'TQR-LL-50L-PCH', 'pouch'
    ),
    'bulk_liquid', COALESCE(
      CASE
        WHEN image_url LIKE (prefix || '%') THEN substring(image_url FROM length(prefix) + 1)::jsonb -> 'bulk_liquid'
        ELSE NULL
      END,
      jsonb_build_object('cost_per_liter', 46.8, 'quantity_liters', 6)
    )
  )::text,
  updated_at = NOW()
  WHERE id = '12f659ae-ec61-41ba-9ecc-68afba15a9e7'::uuid;

  -- 5. Update single-variant Bottle products tier-pricing:v1 JSON cleanly
  UPDATE products
  SET image_url = prefix || jsonb_build_object(
    'tiers', jsonb_build_object(
      'TQR-DW-250ML-BTL', jsonb_build_object('packaging_type', 'bottle', 'retail_cost', 26.78, 'retail_price', 45.00),
      '250ml',            jsonb_build_object('packaging_type', 'bottle', 'retail_cost', 26.78, 'retail_price', 45.00)
    ),
    'pre_packed_meta', jsonb_build_object('TQR-DW-250ML-BTL', 'bottle')
  )::text,
  updated_at = NOW()
  WHERE id = 'a892882b-cd87-40d0-bd34-695925852f87'::uuid;

  UPDATE products
  SET image_url = prefix || jsonb_build_object(
    'tiers', jsonb_build_object(
      'TQR-LS-250ML-BTL', jsonb_build_object('packaging_type', 'bottle', 'retail_cost', 32.70, 'retail_price', 45.00),
      '250ml',            jsonb_build_object('packaging_type', 'bottle', 'retail_cost', 32.70, 'retail_price', 45.00)
    ),
    'pre_packed_meta', jsonb_build_object('TQR-LS-250ML-BTL', 'bottle')
  )::text,
  updated_at = NOW()
  WHERE id = '2ac0baf5-1af6-4f37-8012-eb9bf49ad72d'::uuid;

  UPDATE products
  SET image_url = prefix || jsonb_build_object(
    'tiers', jsonb_build_object(
      'TQR-TC-500ML-BTL', jsonb_build_object('packaging_type', 'bottle', 'retail_cost', 34.50, 'retail_price', 60.00),
      '500ml',            jsonb_build_object('packaging_type', 'bottle', 'retail_cost', 34.50, 'retail_price', 60.00)
    ),
    'pre_packed_meta', jsonb_build_object('TQR-TC-500ML-BTL', 'bottle')
  )::text,
  updated_at = NOW()
  WHERE id = '40a937d4-b96c-435f-9bed-28ac1932d823'::uuid;

  UPDATE products
  SET image_url = prefix || jsonb_build_object(
    'tiers', jsonb_build_object(
      'TQR-WP-1L-BTL', jsonb_build_object('packaging_type', 'bottle', 'retail_cost', 30.95, 'retail_price', 60.00),
      '1L',            jsonb_build_object('packaging_type', 'bottle', 'retail_cost', 30.95, 'retail_price', 60.00)
    ),
    'pre_packed_meta', jsonb_build_object('TQR-WP-1L-BTL', 'bottle')
  )::text,
  updated_at = NOW()
  WHERE id = 'c2bb90bc-fca7-485d-9d1d-effa865441ce'::uuid;
END $$;

ALTER TABLE product_variants ENABLE TRIGGER trg_variant_sku_permanence;
