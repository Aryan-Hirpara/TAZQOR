# Volume 02 — Core Business Operations, Forms, Validations & Status Workflows

> Detailed manual of all day-to-day operational modules: **Customers**, **Field Visits & Map**, **Products & Combos**, **FEFO Inventory**, **Customer Orders**, **GST / Non-GST Invoicing**, and **Business Settings**.

---

## 1. Customers Module (`/customers`, `/customers/new`, `/customers/[id]`)

### 1.1 Three Customer Tiers (`customer-category.ts`)
| Category (`customer_type`) | Packaging Mode Tag | Required Fields on Create | Wholesaler-Exclusive Fields |
| :--- | :--- | :--- | :--- |
| **`wholesaler`** | With Packaging (WP) | `shop_name` (Firm/Shop), `name` (Account/Billing Name), `phone` | `contact_person`, `customer_code`, `billing_address` |
| **`retailer`** | Without Packaging (WOP) | `name` (Full Name), `phone` | *(Omitted; `shop_name` and `email` cleared on create)* |
| **`reseller`** | Without Packaging (WOP) | `name` (Full Name), `phone` | Optional `shop_name` and `email`; omits `contact_person`, `customer_code`, `billing_address` |

### 1.2 Form Controls, Helpers & Fallbacks
- **Shortcuts**: New Customer page supports `"Same as firm name"` (copies `shop_name` -> `name`) and `"Same as primary phone"` (`phone` -> `whatsapp`), plus browser GPS capture (`navigator.geolocation.getCurrentPosition`, stored to `6` decimal places as `lat` / `lng`).
- **Enum Fallback Protection**: If a remote database lacks the `20240018` enum extension (`22P02`), `createCustomer()` and `updateCustomer()` retry automatically using `type: "other"` and encode `[Category: <category>]\n<notes>` inside `notes`, which `parseCustomerTypeAndNotes()` strips seamlessly on read.
- **Directory & Archival**:
  - `/customers` loads live balances from `v_customer_balances` (`total_invoiced`, `total_payments`, `outstanding`, `advance`) with a **10-second race timeout** and Retry state.
  - Supports multi-field search (`name`, `shop_name`, `phone`, `city`, `customer_code`), Category filter, Status toggle (`active` / `archived`), one-tap Call (`tel:`), pre-filled WhatsApp greeting (`wa.me`), `mailto:`, and Archive confirmation (`status = 'archived'`, preserving ledger history).
- **Customer Detail (`/customers/[id]`)**: Shows balance cards, Edit Customer modal, and 4 live tabs: **Invoices**, **Orders**, **Payments**, and **Visits**. All invoice/payment dates respect `[SyncedDate: YYYY-MM-DD]` via `resolveEffectiveInvoiceDate` / `resolveEffectivePaymentDate`.

---

## 2. Field Visits & Store Map (`/visits`, `/visits/new`, `/map`)

- **Visits List (`/visits`)**: Displays 4 KPIs (Total Visits, Completed, Upcoming follow-ups, GPS Verified check-ins), `"All Logs"` vs `"Today"` filter tabs.
- **Log Visit Form (`/visits/new`)**:
  - Selects active customer, `visit_date` (defaults today), required `outcome`/notes, optional GPS capture (`gps_lat`, `gps_lng` inserted on `customer_visits`), and optional `nextFollowUp` date.
  - When `nextFollowUp` is entered, automatically inserts a `'pending'` record in `follow_ups` scheduled at `${nextFollowUp}T09:00:00` linked via `visit_id`.
- **Store Map (`/map`)**:
  - Filters customers by search and tier (`wholesaler` / `retailer` / `reseller`).
  - **Map Mode**: Horizontal pin selector overlaid on embedded Google Maps `<iframe>` (`q=${lat},${lng}&z=13&output=embed`), selected Store Detail card (category badge, code, GPS coordinates, outstanding balance, Call, `google.com/maps/dir/?api=1&destination=...`).
  - **List Fallback Mode**: Dense scrollable list for unmapped stores or low-bandwidth usage.

---

## 3. Products, Variants, Tier Pricing & Combos (`/products`, `/products/new`, `/products/[id]/edit`, `/categories`)

### 3.1 Dual Entry Modes (`ProductForm.tsx`)
1. **Single Product Mode (Unified Physical Architecture)**:
   - **Section 1A — Bulk Chemical Liquid Storage Tank**: Optional toggle (`hasBulkLiquid`) tracking loose chemical quantity in liters (`L`) and `cost_per_unit` per liter, stored as an internal variant with SKU `TQR-[PROD]-BULK-LOOSE` and name `(Bulk Liquid)`.
   - **Section 1B — Pre-Packed Ready-Made Stock on Hand**: Sealed packages already bottled/pouched in physical stock (`packagingType`: `"pouch"` or `"bottle"`, capacity, opening qty, cost). Matches up to Section 2 physical packages or creates `-STK-[PCH|BTL]-[SIZE]` stock variants.
   - **Section 2 — Customer Category Offerings (`Wholesaler`, `Retailer`, `Reseller`)**:
     - Unified across customer tiers via `buildStandardProductPayload()` (`product-editor.ts`): **1 physical `product_variants` row per `(Capacity + Pouch/Bottle)`**, assigned canonical SKU `TQR-[PROD]-[SIZE]-[PCH|BTL]`.
     - Per-tier costs and selling prices (`wholesale_price`, `wholesale_cost`, `retail_price`, `retail_cost`, `reseller_price`, `reseller_cost`) + `pre_packed_meta` (`"pouch"` / `"bottle"`) + `bulk_liquid` settings are serialized inside `products.image_url` using prefix `tier-pricing:v1:`.
   - Validation rejects saving a Single Product with zero Section 2 offerings AND empty Bulk Liquid / zero Pre-Packed rows.
2. **Combo Pack Mode (`combo`)**:
   - Auto-assigns protected `Combo Pack` category.
   - Allows selecting **2 to 10** existing non-combo, non-internal component variants (`qty >= 1` each).
   - `calculateComboPackSummary()` (`combo-pack.ts`) computes combined cost price, normalized volume/mass pack label (e.g., `2 L (3 items)`), bulleted summary (`Includes: ...`), and **live buildable stock** (`min(floor(componentStock / qtyPerCombo))`).
   - Persists recipe in both `combo_pack_items` table AND `products.image_url` (`combo-recipe:v1:[...]`). Combo opening stock is always `0` (derived dynamically from components).

### 3.2 Standardized SKU & Code Derivation (`src/lib/identifiers/codes.ts`)
- Built-in Product Code rules (`PRODUCT_CODE_RULES`): e.g. `Dish wash -> DW`, `Liquid soap -> LS`, `White Phenyl -> WP`, `Floor Cleaner -> FC`, `Toilet cleaner -> TC`, `Laundry Detergent -> LD` / multi-word initials / 3-char fallback -> prefixed as `TQR-[PROD]`.
- Standardized size slugs (`deriveCapacitySlug`): `250ml -> 250ML`, `1L -> 1L`, `500g -> 500G`.
- Packaging codes: `PCH` (Pouch) or `BTL` (Bottle).
- Batch numbers (`extractBatchPrefix` + RPC): `STK-[PROD]-[SIZE](-[PCH|BTL])-[YYMM]-[XX]` resetting monthly per variant in `Asia/Kolkata`.
- Trigger `trg_variant_sku_permanence` prevents mutating a variant SKU after creation; editing a product (`PUT /api/products/[id]`) matches by `id` or `sku`, reconciles stock changes via `reconcileVariantStockLevel()`, and blocks deleting any variant/product referenced in orders or invoices (`variantsHaveOrderOrInvoiceRefs`, returning HTTP `409`).

### 3.3 Categories (`/categories`)
- Auto-creates `Combo Pack` category if missing and permanently locks it against deletion.
- Deleting any custom category is blocked on client if `productCount > 0`.

---

## 4. Inventory, FEFO Batches & Bulk Packaging (`/inventory`)

### 4.1 Batches & Stock Movements Ledger
- **FEFO Sort**: Active batches ordered ascending by `expiry_date` so earliest-expiring stock is consumed first.
- **KPIs**: Total Stock Valuation at batch cost ($\sum \text{qty\_remaining} \times \text{cost\_per\_unit}$), Total Units on Hand across active batches, FEFO Policy status badge.
- **Tab 1 (Batches on Hand)**: Displays pack badges (`Loose Refill`, `Pouch Pack`, `Bottle Pack`, `Can Pack`), MFG/Expiry dates, received vs remaining qty, and unit cost.
- **Tab 2 (Stock Movements Ledger)**: Shows every `opening_stock`, `purchase_in`, `sale_out`, `sales_return_in`, `damage_out`, `expiry_out`, `adjustment_in`, and `adjustment_out` movement with timestamp, batch reference, and reason.

### 4.2 Inventory Modal Operations
1. **Receive Stock (`POST /api/inventory/batches`)**:
   - Auto-batch mode previews next sequential batch code via `GET /api/inventory/batches?variant_id=...&mfg_date=...` (`preview_next_batch_number`).
   - Submits `manufacturing_date`, `expiry_date`, `quantity`, `cost_per_unit`, optional supplier -> calls `next_batch_number` RPC (unless manual mode) + inserts `batches` & `'purchase_in'` stock movement.
2. **Adjust Stock (`adjust_stock` RPC)**:
   - Supports `damage_out`, `expiry_out`, `adjustment_out`, `adjustment_in` against a specific batch; validates negative adjustments do not drop remaining quantity below `0`.
3. **Pack from Bulk (`POST /api/inventory/pack`)**:
   - Converts bulk liquid liters into packaged variants (`quantity_to_pack × units_consumed_per_pack`).
   - Client auto-suggests multiplier & packaging cost by pack size (`10L -> 10× / ₹7`, `5L -> 5× / ₹3`, `2L -> 2× / ₹3`, `1L -> 1× / ₹3`, `500ml -> 0.5× / ₹2.5`, `250ml -> 0.25× / ₹2`).
   - Server deducts bulk source (`adjustment_out` / `bulk_pack`) FEFO/selected batch and creates a new target batch with `opening_stock` (`(bulkUnitCost × unitsConsumedPerPack) + packagingCostPerUnit`).
4. **Quick Stock Balance Update (`POST /api/products/variants/[id]/stock`)**:
   - Invoked from `/products` variant edit modal to reconcile target stock directly via `opening_stock` / `adjustment_in` / `adjustment_out`.

---

## 5. Orders Lifecycle, Allocation & Synchronization (`/orders`, `/orders/new`, `/orders/[id]`, `/orders/[id]/edit`)

### 5.1 Order Creation & Pricing Rules (`OrderForm.tsx`, `POST /api/orders`)
- **Searchable Pickers**: Multi-token customer search (`filterCustomersByQuery`) & tier-filtered product variants (`filterVariantsForCustomerCategory`). Switching customer re-maps existing lines cleanly via `findMatchingVariantForCategory` and recalculates selling prices (`getCategoryVariantSellingPrice`) and stock sources.
- **Row-Level Stock Source & Packaging Controls (`LineStockSourceSelector.tsx`)**:
  - **Wholesalers (With Packaging - WP)**: Shows toggle checkbox `"Deduct from ready-made [pack] stock"` (defaults to `ready_made` when ready stock exists, or `bulk`). Bulk deductions consume `qty × packLiters` from `-BULK-LOOSE`.
  - **Retailers & Resellers (Without Packaging - WOP)**: 3-mode radio pill selector when bulk-capable:
    1. `loose` ("No Packaging (Loose)") — `₹0` packaging surcharge, draws from Bulk Tank.
    2. `ready_made` ("Ready-Made Pouch/Bottle") — Optional pass-through packaging amount added to total; deducts ready-made stock.
    3. `fresh_bulk` ("Fresh Pack / Bottle") — Deducts Bulk Tank liquid + adds pass-through packaging total into `unit_price = baseUnitPrice + (linePackagingTotal / quantity)`.
- **Metadata Tagging in `notes`**: Persists row selections safely without requiring extra item columns:
  `[StockSource: {...}]`, `[LinePkg: {...}]`, `[Packaging: ...]`, `[SyncedDate: YYYY-MM-DD]`.
- **Sequential Order Number**: Allocated server-side via `next_order_number` -> `ORD-YYMM-XXXX`.
- **Custom Date Persistence**: Setting a back/future `order_date` converts date to IST noon (`YYYY-MM-DDT12:00:00+05:30`) via `orderDateToCreatedAtIso`.

### 5.2 Order Status State Machine & Side Effects (`PATCH` & `PUT /api/orders/[id]`)

```mermaid
stateDiagram-v2
    [*] --> draft: Save as Draft
    [*] --> confirmed: Save Order
    draft --> confirmed: Confirm
    confirmed --> processing: Start Processing
    processing --> dispatched: Out for Delivery
    dispatched --> delivered: Mark Delivered (Deduct Stock + Create Draft Invoice)
    confirmed --> delivered: Direct Delivery (Deduct Stock + Create Draft Invoice)
    draft --> cancelled: Cancel
    confirmed --> cancelled: Cancel
    processing --> cancelled: Cancel
    dispatched --> cancelled: Cancel
    delivered --> cancelled: Cancel (Revert Delivery Stock + Cancel Draft Bill)
```

### 5.3 Multi-Tier FEFO Stock Allocation (`allocateOrderDeliveryStock`)
Executed automatically when transitioning to `delivered` (when `!delivery_stock_deducted`):
1. Expands Combo Packs into physical component deductions (`expandComboStockDeductions`).
2. **If `preferredSource === "bulk"`**: Deducts `qty × packLiters` strictly from sibling `-BULK-LOOSE` batches in FEFO order; errors cleanly with exact liter shortfall if insufficient.
3. **Otherwise (`"ready_made"` or `"auto"`)**:
   - Step 1: Consume direct `product_variant_id` batches (FEFO).
   - Step 2: Consume compatible same-pack-size sibling variants (`arePackagingTypesCompatible`, preferring `-STK-` pre-packed batches first).
   - Step 3 (`"auto"` fallback only): Consume from `-BULK-LOOSE` Bulk Tank liters.
4. Inserts `stock_movements` (`movement_type = 'sale_out'`, `reference_type = 'order_delivery' | 'order_delivery_bulk' | 'order_delivery_combo'`, `reference_id = orderId`, `reference_line_id = orderItem.id`), sets `orders.delivery_stock_deducted = true`, and automatically calls `syncDraftInvoiceForOrder()` to generate a draft bill linked via `order_id`.

### 5.4 Editing & Date Synchronization
- **Order with Draft/No Invoice (`PUT /api/orders/[id]`)**: Replaces `order_items`, recalculates delivery stock movements atomically (`extraRecoverableMovements` temporarily credits back prior deducted qty before validating the new allocation), and updates linked draft invoice totals/items/notes.
- **Order with Finalized Invoice**: Locks `customer_id`, `status`, line `product_variant_id`/`quantity`/`unit_price` (`400` error if altered), while **allowing `order_date` & `notes` updates**, which run `sync_order_document_dates()` RPC (plus `[SyncedDate]` fallback) to cascade date changes across invoice, same-day payments, stock movements, Dashboard, Reports, and PDF output.
- **Permanent Delete (`DELETE /api/orders/[id]?delete_linked_invoices=true`)**: Calls `delete_order_permanently()` to clean linked bills and restore all `stock_movements`.

---

## 6. Invoices, Tax Calculations, PDF & Sharing (`/invoices`, `/invoices/new`, `/invoices/[id]`)

### 6.1 Integer-Paise Money Engine (`src/lib/calculations/money.ts`)
1. Converts prices to integer paise (`Math.round(rupees * 100)`) to eliminate IEEE 754 floating-point drift.
2. **Line Math (`calculateLineItem`)**:
   - Tax-Exclusive: `rawPaise = round(qty * unitPricePaise)`, `discountPaise = round(rawPaise * (discPct / 100))`, `lineSubtotal = raw - discount`, `taxPaise = round(lineSubtotal * (taxRate / 100))`.
   - Tax-Inclusive: `effectiveGross = gross - discount`, `lineSubtotal = round(effectiveGross / (1 + taxRate / 100))`, `taxPaise = effectiveGross - lineSubtotal`.
   - **Tax Split**: If `isInterState` -> `IGST = taxRate` (`igstPaise = taxPaise`). Else -> `CGST = floor(taxPaise / 2)`, `SGST = taxPaise - CGST` (odd paisa balanced to SGST).
3. **Invoice Round-Off (`calculateInvoice`)**: Sums paise across all lines, optionally rounds `rawTotalPaise` to nearest Rupee (`Math.round(rawTotalPaise / 100) * 100`), recording difference as signed `roundOff`.

### 6.2 Finalization & Anti-Double-Deduction Guard (`POST /api/invoices/[id]/finalize`)
- **GST Guard**: Finalizing `mode === 'gst'` requires `business_settings.gst_enabled = true`, `gst_confirmed = true`, and a 15-character `gstin`. Otherwise bill stays Non-GST (`Bill of Supply`).
- **Dual Stock Path**:
  1. **Order-Linked Invoice (`invoice.order_id IS NOT NULL`)**: Assigns sequential number via `next_invoice_number`, snapshots `snapshot_business` & `snapshot_customer`, sets `status = 'finalized'`, and **backfills `invoice_item_batches`** from the order's existing `stock_movements` (never deducts stock a second time!). Computes COGS per allocated unit including bulk row packaging (`computeEffectiveAllocUnitCost`).
  2. **Standalone Invoice (`invoice.order_id IS NULL`)**: Runs `allocateOrderDeliveryStock`, inserts `'sale_out'` `stock_movements` (`reference_type = 'invoice'`), inserts `invoice_item_batches`, snapshots JSONB, calls `next_invoice_number`, and rolls back inserted movements/batches if finalization fails.
- **Inline Optional Payment**: Passing `payment` object (`status: "paid"`, `method`, `collected_by`, `amount`, `payment_date`) executes `settleInvoiceWithPayment()` immediately after finalization.

### 6.3 Digital vs Print Copy, PDF, WhatsApp & Email (`/invoices/[id]`)
- **Dual Modes**: `"Digital Copy"` stamps processed transparent ink signature + Verified Digital Stamp; `"Print Copy"` hides digital stamp for physical pen signing on A4 paper (`window.print()`).
- **Signature Transparency (`signature-ink.ts`) & Upload (`/api/business/signature`)**: Uploads PNG/JPG/WEBP (<= 5 MB), automatically strips off-white/gray paper background via 70th-percentile luminance thresholding & tight ink cropping.
- **PDF Export (`pdf-generator.ts`)**: Captures `#printable-invoice` via `html2canvas-pro` (`scale: 2`, `windowWidth: 1024`) -> A4 `jsPDF` portrait (`10mm` margin, JPEG `0.92`) -> outputs `Blob`, `File`, and `Base64` (`Invoice_<Number>.pdf`).
- **WhatsApp Share**: Copies itemized + total formatted greeting (`formatWhatsAppShareMessage`) to clipboard, opens `wa.me/<digits>`, and auto-downloads Digital Copy PDF for one-tap chat attachment.
- **Email PDF**: Sends Base64 PDF directly via `POST /api/mail/send`.
- **Terms & Conditions**: Editable inline right on the invoice detail page; saved globally per business in `business_settings.invoice_terms`.
- **Cancellation & Deletion**: `POST /api/invoices/[id]/cancel` restores stock (`sales_return_in`) via `cancel_invoice` RPC or direct combo reversal; `DELETE /api/invoices/[id]` permanently removes draft/finalized/cancelled bills via `delete_invoice_permanently` RPC.

---

## 7. Business Settings (`/settings`)

| Settings Section | Fields & Actions | Persistence |
| :--- | :--- | :--- |
| **Legal Business Profile** | `legal_name*`, `phone`, `email`, `pin`, `address_line1`, `address_line2`, `city`, `state` | Upserted to `business_settings` (`onConflict: business_id`) |
| **GST Configuration** | 15-char `gstin` (auto-extracts first 2 digits to `state_code`), `gst_confirmed` checkbox -> computes `gst_enabled = gst_confirmed && gstin.length === 15` | Upserted to `business_settings` |
| **Numbering & FY Cycle** | `invoice_prefix` (`INV`), `bill_prefix` (`BILL`), `financial_year_start_month` (`4` = Apr 1–Mar 31 Indian FY, `1` = Jan 1–Dec 31 Calendar) | Upserted to `business_settings` |
| **Mobile Screen Alerts** | Register/turn off device Web Push subscription, `"Send Test Mobile Alert"` (`POST /api/notifications/test`), alert capability checklist | `push_subscriptions` + `sw.js` |
| **Data Portability** | `"Download Complete System Backup (JSON)"` exports settings, customers, products/variants, orders/items, invoices/items, and payments | Client JSON file download |
| **Security & Session** | Displays current user email & triggers `POST /api/auth/logout` | Clears session cookies |
