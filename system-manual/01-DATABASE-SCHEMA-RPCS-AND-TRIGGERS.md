# Volume 01 — PostgreSQL Database Schema, Views, Triggers, RPCs & RLS

> Authoritative database reference reconstructed directly from `supabase/migrations/20240001` through `20240024`.

---

## 1. Migration Timeline

| Migration File | Summary of Database Changes |
| :--- | :--- |
| `20240001_initial_schema.sql` | 7 core PostgreSQL enums + 27 foundational multi-tenant business tables + GST tax seeding (`0%`, `5%`, `12%`, `18%`, `28%`) |
| `20240002_indexes.sql` | B-tree and partial indexes across business, customer, SKU/batch, FEFO expiry, invoice/order dates, payments, expenses, visits, and audit logs |
| `20240003_rls.sql` | `current_business_id()` helper + Row-Level Security (`SELECT`/`INSERT`/`UPDATE`/`DELETE`) across all initial tables |
| `20240004_views.sql` | 6 `SECURITY INVOKER` analytical views (`v_stock_on_hand`, `v_stock_summary`, `v_invoice_outstanding`, `v_customer_balances`, `v_overdue_invoices`, `v_batch_stock`) |
| `20240005_functions.sql` | Core `SECURITY DEFINER` RPCs: `next_invoice_number`, `finalize_invoice`, `cancel_invoice`, `record_payment`, `receive_stock`, `adjust_stock` |
| `20240006_triggers.sql` | `update_timestamp()` triggers + finalized invoice immutability & delete protection + generic `trg_write_audit_log` across 7 core tables |
| `20240007_demo_access.sql` | Anonymous read/demo access adjustments where enabled |
| `20240008_variant_delete_policy.sql` | Allows deleting unreferenced `product_variants` via `business_id = current_business_id()` RLS policy |
| `20240009_expenses_enhancements.sql` | Adds `expense_name`, `paid_by` (`'Aryan'`, `'Yug'`, `'Other'`) to `expenses` + creates `expense-bills` Storage bucket (10 MB, MIME allowlist) & folder RLS policies |
| `20240010_combo_pack_items.sql` | Adds `combo_pack_items` relational table linking combo pack variants to physical component variants + RLS & `updated_at` trigger |
| `20240011_allow_order_invoice_delete.sql` | Adds `orders_delete_business`, `invoices_delete_business`, session flag `app.allow_invoice_delete='on'` on immutability triggers, plus `delete_invoice_permanently()` and `delete_order_permanently()` atomic RPCs |
| `20240012_sku_batch_order_sequences.sql` | Adds `trg_enforce_variant_sku_permanence`, global `batches_batch_number_unique`, `order_number_counters`, `batch_number_counters`, `next_order_number()`, `next_batch_number()`, and `preview_next_batch_number()` |
| `20240013_backfill_legacy_skus_batches.sql` | Safely migrates unreferenced starter SKUs (`TQR-001`..`005`) and opening batches (`STK-TQR-...`) to standardized format and syncs `batch_number_counters` |
| `20240014_invoice_item_batches_rls.sql` | Adds INSERT/UPDATE/DELETE RLS policies on `invoice_item_batches`, DELETE RLS on `stock_movements`, and `business_settings.invoice_terms JSONB` |
| `20240015_make_expense_bills_bucket_public.sql` | Updates `expense-bills` Storage bucket to `public = true` + public SELECT policy; backfills `expenses.paid_by` and `expenses.expense_name` from legacy tag strings |
| `20240016_clean_database_and_order_sync.sql` | Adds `business_settings.monthly_target NUMERIC`, `orders.delivery_stock_deducted BOOLEAN`, cleans bracketed strings from `expenses.description`, and **drops unused `customer_addresses` & `customer_notes` tables** |
| `20240017_push_subscriptions.sql` | Creates `push_subscriptions` table (`UNIQUE(business_id, endpoint)`) + RLS for Web Push notification endpoints |
| `20240018_customer_categories.sql` | Extends `customer_type` enum with `'wholesaler'`, `'retailer'`, and `'reseller'` |
| `20240019_pre_packed_packaging_types.sql` | Backfills `pre_packed_meta` (`pouch`/`bottle`) inside `products.image_url` `tier-pricing:v1:` metadata |
| `20240020_section2_packaging_and_variant_skus.sql` | Migrates starter variant SKUs cleanly toward 4-part packaging codes and rebuilds `tier-pricing:v1` keys |
| `20240021_unify_physical_variants_and_tier_pricing.sql` | Consolidates duplicate customer-bound variants on `TQR-LL` into 6 canonical shared physical Pouch variants (`TQR-LL-*-PCH`), upgrades bottles to `TQR-*-BTL`, preserves UUIDs, and stores Wholesaler/Retailer/Reseller costs & prices in `tier-pricing:v1` |
| `20240022_sync_finalized_order_invoice_dates.sql` | Updates `trg_enforce_invoice_immutability` with `app.allow_order_date_sync='on'` and creates `sync_order_document_dates()` RPC |
| `20240023_payment_collector_tracking.sql` | Adds nullable `payments.collected_by` (`'Aryan'`, `'Yug'`, `'Other'`), backfills from notes, and upgrades `record_payment` to 10 arguments (`p_collected_by`) |
| `20240024_business_bank_and_fund_transfers.sql` | Expands `expenses.paid_by` & `payments.collected_by` CHECK constraints to allow `'Business Bank'`, updates `record_payment`, and creates `fund_transfers` table + RLS + triggers |

---

## 2. Enum Types

| Enum Name | Values |
| :--- | :--- |
| `customer_type` | `'grocery'`, `'supermarket'`, `'hotel'`, `'restaurant'`, `'pg_hostel'`, `'distributor'`, `'wholesaler'`, `'retailer'`, `'reseller'`, `'other'` (`wholesaler`/`retailer`/`reseller` added in `20240018`) |
| `movement_type` | `'opening_stock'`, `'purchase_in'`, `'sale_out'`, `'sales_return_in'`, `'damage_out'`, `'expiry_out'`, `'adjustment_in'`, `'adjustment_out'` |
| `order_status` | `'draft'`, `'confirmed'`, `'processing'`, `'dispatched'`, `'delivered'`, `'cancelled'` |
| `invoice_mode` | `'gst'`, `'non_gst'` |
| `invoice_status` | `'draft'`, `'finalized'`, `'cancelled'`, `'credited'` |
| `payment_method` | `'cash'`, `'upi'`, `'bank_transfer'`, `'cheque'`, `'card'`, `'other'` |
| `follow_up_status` | `'pending'`, `'completed'`, `'cancelled'` |

---

## 3. Core Tables & Constraints

> Note: Every operational table scopes records via `business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE`.

### 3.1 Multi-Tenant Identity & Settings
- **`businesses`**: `id (PK)`, `name`, `slug (UNIQUE)`, `created_at`, `updated_at`.
- **`profiles`**: `id (PK -> auth.users ON DELETE CASCADE)`, `business_id`, `full_name`, `phone`, `role (DEFAULT 'owner')`, `avatar_url`, `created_at`, `updated_at`.
- **`business_settings`**: `id (PK)`, `business_id (UNIQUE)`, `legal_name`, `trade_name`, `gstin`, `gst_enabled (DEFAULT false)`, `gst_confirmed (DEFAULT false)`, `address_line1`, `address_line2`, `city`, `state`, `state_code`, `pin`, `phone`, `email`, `logo_url`, `bank_name`, `bank_account_number`, `bank_ifsc`, `bank_branch`, `upi_id`, `invoice_prefix (DEFAULT 'INV')`, `bill_prefix (DEFAULT 'BILL')`, `credit_note_prefix (DEFAULT 'CN')`, `default_payment_terms_days (DEFAULT 15)`, `round_off_enabled (DEFAULT true)`, `financial_year_start_month (DEFAULT 4)`, `invoice_terms (JSONB, added 20240014)`, `monthly_target (NUMERIC, DEFAULT 0, added 20240016)`.

### 3.2 Customers & Field CRM
- **`customers`**: `id`, `business_id`, `name`, `shop_name`, `contact_person`, `phone`, `whatsapp`, `email`, `type (customer_type DEFAULT 'grocery')`, `gstin`, `billing_address`, `delivery_address`, `city`, `district`, `state`, `pin`, `lat (NUMERIC(10,7))`, `lng (NUMERIC(10,7))`, `credit_limit (DEFAULT 0)`, `payment_terms_days (DEFAULT 15)`, `notes`, `status (DEFAULT 'active', CHECK IN ('active','archived'))`, `customer_code`, `created_at`, `updated_at`.
  > Note: Legacy tables `customer_addresses` and `customer_notes` were explicitly dropped in migration `20240016`.
- **`customer_visits`**: `id`, `business_id`, `customer_id (ON DELETE CASCADE)`, `visited_by (-> profiles)`, `visit_date (TIMESTAMPTZ DEFAULT NOW())`, `outcome`, `notes`, `gps_lat`, `gps_lng`, `created_at`.
- **`follow_ups`**: `id`, `business_id`, `customer_id (ON DELETE CASCADE)`, `visit_id (-> customer_visits ON DELETE SET NULL)`, `assigned_to (-> profiles)`, `scheduled_for`, `notes`, `status (follow_up_status DEFAULT 'pending')`, `completed_at`, `created_at`, `updated_at`.

### 3.3 Catalog, Variants, Tax Rates & Combo Recipes
- **`categories`**: `id`, `business_id`, `name`, `description`, `sort_order (DEFAULT 0)`, `created_at`, `updated_at`.
- **`products`**: `id`, `business_id`, `category_id (ON DELETE SET NULL)`, `name`, `sku`, `hsn`, `description`, `image_url (stores tier-pricing:v1:{...} OR combo-recipe:v1:[...])`, `is_active (DEFAULT true)`, `status (DEFAULT 'active', CHECK IN ('active','archived'))`, `created_at`, `updated_at`.
- **`tax_rates`**: `id`, `business_id`, `name`, `rate (NUMERIC(5,2))`, `cgst_rate`, `sgst_rate`, `igst_rate`, `is_default`, `created_at`. Seeded with 5%, 12%, 18%, 28%, and 0%.
- **`product_variants`**: `id`, `business_id`, `product_id (ON DELETE CASCADE)`, `name`, `sku`, `barcode`, `pack_size`, `unit (DEFAULT 'unit')`, `cost_price (DEFAULT 0, >=0)`, `selling_price (DEFAULT 0, >=0)`, `mrp`, `tax_rate_id (-> tax_rates ON DELETE SET NULL)`, `reorder_level (NUMERIC(12,2) DEFAULT 10)`, `is_active (DEFAULT true)`, `created_at`, `updated_at`.
  - Protected by trigger `trg_variant_sku_permanence` (`20240012`): SKU cannot be updated once assigned.
- **`combo_pack_items`** (`20240010`): `id`, `business_id`, `combo_product_id (ON DELETE CASCADE)`, `combo_variant_id (ON DELETE CASCADE)`, `component_variant_id (ON DELETE RESTRICT)`, `quantity (> 0)`, `created_at`, `updated_at`, `CONSTRAINT combo_pack_items_unique UNIQUE (combo_variant_id, component_variant_id)`.

### 3.4 Suppliers, Batches & Append-Only Stock Ledger
- **`suppliers`**: `id`, `business_id`, `name`, `contact_person`, `phone`, `email`, `gstin`, `address`, `notes`, `created_at`, `updated_at`.
- **`batches`**: `id`, `business_id`, `product_variant_id (ON DELETE CASCADE)`, `batch_number` (`CONSTRAINT batches_batch_number_unique UNIQUE (batch_number)` per `20240012`), `supplier_id (ON DELETE SET NULL)`, `manufacturing_date`, `expiry_date`, `quantity_received (>= 0)`, `cost_per_unit (>= 0)`, `notes`, `created_at`, `updated_at`.
- **`stock_movements`** (Append-only stock ledger): `id`, `business_id`, `product_variant_id (ON DELETE RESTRICT)`, `batch_id (ON DELETE SET NULL)`, `movement_type`, `quantity (CHECK quantity <> 0)`, `reference_type`, `reference_id`, `reference_line_id`, `reason`, `notes`, `created_by (-> profiles)`, `created_at`.
  > Note on sign convention in `stock_movements`: **`quantity` is always stored as a positive number for outbound rows**, while the sign is applied by `v_stock_on_hand` based on `movement_type` (`opening_stock`, `purchase_in`, `sales_return_in`, `adjustment_in` add; `sale_out`, `damage_out`, `expiry_out`, `adjustment_out` subtract).
- **`batch_number_counters`** (`20240012`): `id`, `business_id`, `product_variant_id (ON DELETE CASCADE)`, `year_month`, `sequence`, `UNIQUE (business_id, product_variant_id, year_month)`.

### 3.5 Orders & Invoicing
- **`orders`**: `id`, `business_id`, `order_number`, `customer_id (ON DELETE RESTRICT)`, `status (DEFAULT 'draft')`, `expected_delivery_date`, `delivery_address`, `notes`, `delivery_stock_deducted (BOOLEAN DEFAULT false, added 20240016)`, `created_by`, `created_at`, `updated_at`, `UNIQUE (business_id, order_number)`.
- **`order_number_counters`** (`20240012`): `id`, `business_id`, `year_month`, `sequence`, `UNIQUE (business_id, year_month)`.
- **`order_items`**: `id`, `business_id`, `order_id (ON DELETE CASCADE)`, `product_variant_id (ON DELETE RESTRICT)`, `quantity (> 0)`, `unit_price (>= 0)`, `discount_percent (0..100)`, `tax_rate (0)`, `notes`, `created_at`.
- **`invoice_number_counters`**: `id`, `business_id`, `mode (invoice_mode)`, `financial_year (TEXT)`, `last_number (INTEGER)`, `UNIQUE (business_id, mode, financial_year)`.
- **`invoices`**: `id`, `business_id`, `invoice_number`, `mode`, `status (DEFAULT 'draft')`, `order_id (-> orders ON DELETE SET NULL)`, `customer_id (ON DELETE RESTRICT)`, `place_of_supply`, `invoice_date (DEFAULT CURRENT_DATE)`, `due_date`, `subtotal`, `discount_total`, `tax_total`, `round_off`, `grand_total`, `notes`, `snapshot_business (JSONB)`, `snapshot_customer (JSONB)`, `finalized_at`, `cancelled_at`, `cancel_reason`, `idempotency_key (UNIQUE)`, `created_by`, `created_at`, `updated_at`, `UNIQUE (business_id, invoice_number)`.
- **`invoice_items`**: `id`, `business_id`, `invoice_id (ON DELETE CASCADE)`, `product_variant_id (ON DELETE RESTRICT)`, `description`, `sku_snapshot`, `hsn_snapshot`, `quantity (> 0)`, `unit_price (>= 0)`, `discount_percent (0..100)`, `tax_rate`, `cgst_rate`, `sgst_rate`, `igst_rate`, `line_subtotal`, `line_tax`, `line_total`, `created_at`.
- **`invoice_item_batches`**: `id`, `invoice_item_id (ON DELETE CASCADE)`, `batch_id (ON DELETE RESTRICT)`, `quantity_allocated (> 0)`, `cost_per_unit`, `created_at`.
- **`credit_notes`**: `id`, `business_id`, `credit_note_number`, `invoice_id (ON DELETE RESTRICT)`, `customer_id (ON DELETE RESTRICT)`, `issue_date`, `reason`, `amount`, `tax_amount`, `total_amount`, `notes`, `created_by`, `created_at`, `UNIQUE (business_id, credit_note_number)`.

### 3.6 Payments, Expenses, Dynamic Fund Ledger & System Logs
- **`payments`**: `id`, `business_id`, `customer_id (ON DELETE RESTRICT)`, `amount (> 0)`, `payment_date`, `method (payment_method DEFAULT 'upi')`, `reference`, `notes`, `idempotency_key (UNIQUE)`, `collected_by (TEXT CHECK IN ('Aryan','Yug','Business Bank','Other'), added 20240023 & widened 20240024)`, `created_by`, `created_at`, `updated_at`.
- **`payment_allocations`**: `id`, `business_id`, `payment_id (ON DELETE CASCADE)`, `invoice_id (ON DELETE RESTRICT)`, `amount_allocated (> 0)`, `created_at`, `UNIQUE (payment_id, invoice_id)`.
- **`expense_categories`**: `id`, `business_id`, `name`, `is_default (DEFAULT false)`, `created_at`. Seeded with 10 system default categories (`business_id IS NULL`).
- **`expenses`**: `id`, `business_id`, `category_id (ON DELETE RESTRICT)`, `amount (> 0)`, `expense_date`, `payment_method`, `vendor`, `description`, `receipt_url`, `expense_name (TEXT, 20240009)`, `paid_by (TEXT NOT NULL DEFAULT 'Other' CHECK IN ('Aryan','Yug','Business Bank','Other'), 20240009 + 20240024)`, `created_by`, `created_at`, `updated_at`.
- **`fund_transfers`** (`20240024`): `id`, `business_id`, `transfer_date (DATE DEFAULT CURRENT_DATE)`, `transfer_type (CHECK IN ('deposit_to_bank','fetch_from_bank','partner_transfer','capital_to_bank'))`, `from_party (CHECK IN ('Aryan','Yug','Business Bank','Capital'))`, `to_party (CHECK IN ('Aryan','Yug','Business Bank'))`, `amount (> 0)`, `reference`, `notes`, `created_at`, `updated_at`.
- **`push_subscriptions`** (`20240017`): `id`, `business_id`, `endpoint`, `p256dh`, `auth`, `device_label`, `created_at`, `last_used_at`, `UNIQUE (business_id, endpoint)`.
- **`audit_logs`**: `id`, `business_id`, `actor_id`, `table_name`, `operation`, `row_id`, `old_values (JSONB)`, `new_values (JSONB)`, `ip_address`, `created_at`. Also used by `cooldown.ts` to store deterministic SHA-256 notification alert keys (`table_name = 'notifications'`).

---

## 4. Analytical Database Views (`20240004_views.sql`)

All views run with `WITH (security_invoker = true)` so RLS applies to callers:

1. **`v_stock_on_hand`**: Aggregates `stock_movements` by `(business_id, product_variant_id, batch_id)` adding `'opening_stock'`, `'purchase_in'`, `'sales_return_in'`, `'adjustment_in'` and subtracting `'sale_out'`, `'damage_out'`, `'expiry_out'`, `'adjustment_out'`.
2. **`v_stock_summary`**: Joins `product_variants` with `v_stock_on_hand`, computing `total_quantity_on_hand` (`GREATEST(COALESCE(SUM(...), 0), 0)`) and derived `stock_status`:
   - `<= 0` -> `'out_of_stock'`
   - `<= reorder_level` -> `'low_stock'`
   - otherwise -> `'in_stock'`
3. **`v_invoice_outstanding`**: For every non-cancelled invoice (`status != 'cancelled'`), sums `payment_allocations.amount_allocated` + `credit_notes.total_amount`, calculates `outstanding = GREATEST(grand_total - amount_paid - amount_credited, 0)`, `is_overdue` (`status = 'finalized' AND due_date < CURRENT_DATE AND outstanding > 0`), and `days_overdue`.
4. **`v_customer_balances`**: Summarizes per customer: `total_invoiced` (`status = 'finalized'`), `total_payments`, `total_credited`, `outstanding`, and unallocated credit `advance = GREATEST(total_payments - total_allocated_payments, 0)`.
5. **`v_overdue_invoices`**: Filters `v_invoice_outstanding` where `is_overdue = TRUE`, joined with `customers`, ordered by `due_date ASC`.
6. **`v_batch_stock`**: Joins `batches` + `product_variants` + `v_stock_on_hand`, exposing `quantity_on_hand`, `days_to_expiry`, and `is_near_expiry` (`expiry_date <= CURRENT_DATE + 30 AND qty > 0`).

---

## 5. Triggers & Immutability Safeguards

| Trigger | Table(s) | Behavior |
| :--- | :--- | :--- |
| `update_timestamp()` | 16 tables + `combo_pack_items` + `fund_transfers` | Automatically sets `NEW.updated_at = NOW()` on `BEFORE UPDATE` |
| `trg_enforce_invoice_immutability` (`20240006`, `20240011`, `20240022`) | `invoices` (`BEFORE UPDATE`) | Blocks modification of `finalized` invoices except: (a) transition to `cancelled` / `credited` when core fields unchanged, or (b) `app.allow_order_date_sync = 'on'` (dates only), or (c) `app.allow_invoice_delete = 'on'`. Cancelled invoices cannot be modified. |
| `trg_prevent_finalized_invoice_delete` (`20240006`, `20240011`) | `invoices` (`BEFORE DELETE`) | Prevents deletion of non-draft invoices unless `app.allow_invoice_delete = 'on'` is active inside an authorized RPC. |
| `trg_enforce_invoice_items_immutability` (`20240006`, `20240011`) | `invoice_items` (`BEFORE UPDATE/DELETE`) | Blocks editing or deleting line items belonging to `finalized` or `cancelled` invoices unless `app.allow_invoice_delete = 'on'`. |
| `trg_enforce_variant_sku_permanence` (`20240012`) | `product_variants` (`BEFORE UPDATE`) | Prevents changing non-empty `sku` (`OLD.sku <> NEW.sku`) once created; only disabled during backfill migrations. |
| `trg_write_audit_log` (`20240006`) | `customers`, `products`, `product_variants`, `invoices`, `payments`, `expenses`, `business_settings` | Inserts `INSERT`/`UPDATE`/`DELETE` JSONB snapshots into `audit_logs` on `AFTER` trigger (`SECURITY DEFINER`). |

---

## 6. Stored Procedures / PL/pgSQL RPC Functions

| Function | Signature / Args | Purpose & Guarantees |
| :--- | :--- | :--- |
| `next_invoice_number` | `(p_business_id, p_mode, p_date DEFAULT CURRENT_DATE)` | Reads prefix (`invoice_prefix` or `bill_prefix`) & `financial_year_start_month`, calculates Indian/Calendar FY string (`YY-ZZ`), row-locks `invoice_number_counters`, increments `last_number`, and returns `PREFIX/YYYY-ZZ/0001`. |
| `finalize_invoice` | `(p_invoice_id, p_idempotency_key DEFAULT NULL, p_actor_id DEFAULT NULL)` | Idempotent finalization: locks invoice, checks GST configuration (`gst_enabled AND gst_confirmed AND gstin`), snapshots business & customer JSONB, allocates active batches in strict **FEFO** order (`expiry_date ASC NULLS LAST, created_at ASC`), inserts `invoice_item_batches` & negative-direction `'sale_out'` `stock_movements`, assigns sequential `invoice_number`, sets `status = 'finalized'`. |
| `cancel_invoice` | `(p_invoice_id, p_reason DEFAULT 'Cancelled', p_actor_id DEFAULT NULL)` | Reverses non-combo batch allocations via `'sales_return_in'` `stock_movements` and marks invoice `status = 'cancelled'`. *(Note: combo or multi-batch allocations are reversed directly in `POST /api/invoices/[id]/cancel` route).* |
| `record_payment` | `(p_business_id, p_customer_id, p_amount, p_payment_date, p_method, p_reference, p_notes, p_idempotency_key, p_allocations, p_collected_by)` | Checks idempotency key, validates collector (`'Aryan'`, `'Yug'`, `'Business Bank'`, `'Other'`), inserts `payments` row, validates every allocation `<= v_invoice_outstanding`, inserts `payment_allocations`, and returns `{ status, payment_id, amount, allocated, advance }`. |
| `receive_stock` | `(p_business_id, p_product_variant_id, p_batch_number, p_supplier_id, p_mfg_date, p_expiry_date, p_quantity, p_cost_per_unit, p_notes, p_actor_id)` | Inserts `batches` row + matching `'purchase_in'` row in `stock_movements`. |
| `adjust_stock` | `(p_business_id, p_product_variant_id, p_batch_id, p_movement_type, p_quantity, p_reason, p_actor_id)` | Validates positive qty, restricts to `'adjustment_in'`, `'adjustment_out'`, `'damage_out'`, `'expiry_out'`, checks sufficient batch balance on negative adjustments, and inserts `stock_movements`. |
| `next_order_number` | `(p_business_id, p_order_date DEFAULT NOW())` | Generates monthly sequence `ORD-YYMM-XXXX` in IST (`Asia/Kolkata`) via `order_number_counters`, looping past existing collisions. |
| `next_batch_number` / `preview_next_batch_number` | `(p_business_id, p_variant_id, p_prefix, p_batch_date DEFAULT CURRENT_DATE)` | Generates monthly sequential `STK-[PREFIX]-[YYMM]-[XX]` per variant in `batch_number_counters`. `preview_next_batch_number` reads without mutating. |
| `delete_invoice_permanently` | `(p_business_id, p_invoice_id)` | Sets `app.allow_invoice_delete = 'on'`, deletes `payment_allocations`, `credit_notes`, `stock_movements` (`reference_id = p_invoice_id`), `invoice_item_batches`, `invoice_items`, and the `invoices` row atomically, returning `stock_movements_removed`. |
| `delete_order_permanently` | `(p_business_id, p_order_id, p_delete_linked_invoices DEFAULT true)` | Removes linked invoices via `delete_invoice_permanently()` (or clears `order_id`), removes `order_delivery%` `'sale_out'` `stock_movements`, and deletes `order_items` & `orders` cleanly. |
| `sync_order_document_dates` | `(p_business_id, p_order_id, p_new_date)` | Sets `app.allow_order_date_sync = 'on'`, updates `orders.created_at` to `p_new_date 12:00:00+05:30`, cascades `invoice_date` & shifted `due_date` on linked non-cancelled invoices, shifts allocated payments whose `payment_date` matched the old invoice date, and updates `'sale_out'` / `'order_delivery%'` movement `created_at` timestamps. |

---

## 7. Row-Level Security (RLS) & Storage Policies

- **`current_business_id()`**: Scalar SQL helper resolving the active business from `profiles.business_id` for `auth.uid()` (with default business fallback in starter setup).
- **Strict Tenant Isolation**: Enabled across all tables; standard policies check `business_id = current_business_id()`.
- **Append-Only Enforcement**:
  - `stock_movements`: Initially INSERT/SELECT-only (`20240003`); `stock_movements_delete` policy added in `20240014` exclusively for same-business rollback/order-sync routes.
  - `payments`: SELECT/INSERT/UPDATE scoped to business (`20240003`); no DELETE policy via anon client.
  - `audit_logs`: INSERT-only (`WITH CHECK (true)` via triggers); no SELECT policy for regular client sessions (only service role / server).
  - `expense_categories`: Public read when `business_id IS NULL` (`is_default = TRUE`); delete restricted to `business_id = current_business_id() AND is_default = FALSE`.
- **Supabase Storage (`expense-bills`)**:
  - Created in `20240009` with `file_size_limit = 10485760` (10 MB) and MIME allowlist (`image/jpeg`, `image/png`, `image/webp`, `image/gif`, `image/heic`, `application/pdf`).
  - Updated to `public = true` + `expense_bills_public_select` in `20240015`; object inserts/updates/deletes require authenticated path ownership `(storage.foldername(name))[1] = current_business_id()::text`.
