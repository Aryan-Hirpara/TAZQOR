# Volume 05 — Complete REST API Reference, Navigation Shell & UI Architecture

> Exhaustive endpoint specification for all 35 Route Handler files under `src/app/api/**`, plus responsive layout rules, design tokens, shared UI primitives, print CSS, and automated testing harnesses.

---

## 1. REST API Endpoint Reference (`src/app/api/**`)

Unless explicitly noted (Auth / Cron), every `/api/*` route is protected **both** by `src/utils/supabase/middleware.ts` (`401` JSON on unauthenticated calls) **and** inside each handler via `getAuthenticatedRouteDb()` (using `SUPABASE_SERVICE_ROLE_KEY` Admin client if set, or SSR cookie client under RLS).

### 1.1 Authentication (`/api/auth/*`)
| Endpoint | Methods | Request Inputs | Behavior & Responses |
| :--- | :--- | :--- | :--- |
| `/api/auth/login` | `POST` | JSON `{ email, password }` | Validates non-empty fields (`400`). Checks Supabase `signInWithPassword` first, then configured fallback owner credentials. On match issues HTTP-only 30-day HMAC-SHA256 `tazqor_session` cookie. `401` on invalid credentials. |
| `/api/auth/logout` | `POST`, `GET` | — | Calls `supabase.auth.signOut()`, expires `tazqor_session` and all `sb-*` cookies with `no-store`. `POST` returns `{ success: true }`; `GET` redirects to `/login`. |
| `/api/auth/me` | `GET` | — | Calls `getSession()`. Returns `{ authenticated: true, user }` or `401 { authenticated: false }`. |

### 1.2 Business Media (`/api/business/signature`)
| Endpoint | Methods | Request Inputs | Behavior & Responses |
| :--- | :--- | :--- | :--- |
| `/api/business/signature` | `GET`, `POST`, `DELETE` | `GET`: optional `?meta=1`<br>`POST`: `FormData` `file` | Resolves signature image across `public/brand/` then project root. `?meta=1` returns `{ available, filename, source, url }`. `POST` validates PNG/JPG/WEBP $\le 5\text{ MB}$ and saves `public/brand/signature-custom.*`. `DELETE` unlinks custom uploaded signature files. |

### 1.3 Products & Variants (`/api/products/*`)
*(Note: Customers, Categories, Visits, and Business Settings read/write directly through Supabase RLS browser clients in services/pages rather than dedicated Next.js API routes.)*

| Endpoint | Methods | Request Inputs | Behavior & Responses |
| :--- | :--- | :--- | :--- |
| `/api/products` | `POST` | JSON `{ name*, sku?, hsn?, description?, category_id?, combo_items?, tier_pricing?, variants[] }` | Derives standardized SKUs (`buildVariantSkusForProduct`), detects collisions with active vs archived products (`409`), encodes `image_url` (`combo-recipe:v1:` or `tier-pricing:v1:`), inserts `products` + `product_variants` + `combo_pack_items`, and reconciles initial stock via `reconcileVariantStockLevel`. Rolls back created product if variants fail. |
| `/api/products/[id]` | `GET`, `PUT`, `PATCH`, `DELETE` | `PUT`: Full product + `variants[]` + `combo_items?` + `tier_pricing?`<br>`PATCH`: Metadata only | `GET`: Hydrates `ProductEditorSourceProduct` with live stock & combo recipe (`404` if missing).<br>`PUT`: Updates product, updates/inserts variants while matching `id`/`sku`, deletes unreferenced removed variants via `purgeVariantsBottomUp` (`409` if referenced in orders/invoices), syncs `combo_pack_items` & stock levels.<br>`DELETE`: Deletes unreferenced products (`mode: "deleted"`) or falls back to archiving (`status = "archived"`, `mode: "archived"`) if FK-referenced in orders/invoices. |
| `/api/products/variants/[id]` | `DELETE` | Route param `id` | Deletes variant directly; if FK `23503`, verifies no order/invoice references (`409`) and uses admin `purgeVariantsBottomUp` to remove orphaned batches/movements (`403` / `409` if non-admin RLS blocked). |
| `/api/products/variants/[id]/stock` | `POST` | JSON `{ target_stock >= 0, cost_price?, sku? }` | Calls `reconcileVariantStockLevel()` to mint `opening_stock` / `adjustment_in` / `adjustment_out` entries matching target quantity. Returns `{ success, previous_stock, current_stock, changed }`. |

### 1.4 Inventory & Bulk Packaging (`/api/inventory/*`)
| Endpoint | Methods | Request Inputs | Behavior & Responses |
| :--- | :--- | :--- | :--- |
| `/api/inventory/batches` | `GET`, `POST` | `GET`: `?variant_id=...&mfg_date=...`<br>`POST`: `{ variant_id, batch_number?, auto_generate?, manufacturing_date?, expiry_date?, quantity, cost_per_unit?, supplier? }` | `GET`: Previews next monthly batch number via `preview_next_batch_number` RPC.<br>`POST`: Allocates sequential `next_batch_number` when `auto_generate` or manual override, resolves/creates supplier record, inserts `batches` + `'purchase_in'` `stock_movements`. Rolls back batch if movement fails. |
| `/api/inventory/pack` | `POST` | JSON `{ source_variant_id, target_variant_id, source_batch_id?, quantity_to_pack, units_consumed_per_pack?, packaging_cost_per_unit?, notes? }` | Computes `totalBulkNeeded = quantity_to_pack * units_consumed_per_pack`. Validates stock on hand in selected or FEFO source batch, deducts bulk qty (`adjustment_out`), creates new target batch with unit cost `(bulkUnitCost * units_consumed_per_pack) + packagingCostPerUnit` + `opening_stock` movement. |

### 1.5 Orders (`/api/orders/*`)
| Endpoint | Methods | Request Inputs | Behavior & Responses |
| :--- | :--- | :--- | :--- |
| `/api/orders` | `POST` | JSON `{ customer_id, order_date?, status? ('draft'\|'confirmed'), notes?, packaging_charge?, items[] }` | Allocates `next_order_number` (`ORD-YYMM-XXXX`), supports backdated `order_date` IST noon `created_at`, inserts `orders` + `order_items`, encodes `[StockSource]` / `[LinePkg]` notes metadata, and triggers async `📦 New Order` push. |
| `/api/orders/[id]` | `PUT`, `PATCH`, `DELETE` | `PUT`: `{ customer_id, order_date?, status, notes?, items[] }`<br>`PATCH`: `{ status }`<br>`DELETE`: `?delete_linked_invoices=true\|false` | `PUT`: If finalized bill exists, locks customer/status/items/prices (`400`) while syncing date & notes via `sync_order_document_dates` RPC + `[SyncedDate]` fallback. Otherwise updates items & atomically reallocates stock if `delivered`, updating draft invoice.<br>`PATCH`: Status transition engine; `delivered` deducts FEFO/bulk stock & creates draft invoice; `cancelled` reverts delivery movements & cancels draft invoice; dispatches pushes.<br>`DELETE`: Calls `deleteOrderAndRecoverStock` (`delete_order_permanently` RPC). |

### 1.6 Invoices (`/api/invoices/*`)
| Endpoint | Methods | Request Inputs | Behavior & Responses |
| :--- | :--- | :--- | :--- |
| `/api/invoices/[id]` | `DELETE` | Route param `id` | Calls `deleteInvoiceAndRecoverStock` (`delete_invoice_permanently` RPC, `409` if migration `20240011` missing on finalized/cancelled bills) -> returns `{ success, stockMovementsRemoved }`. |
| `/api/invoices/[id]/finalize` | `POST` | JSON `{ idempotency_key?, payment? }` | Idempotent (`status === 'finalized'` returns `{ status: "already_finalized" }`). Order-linked path generates `next_invoice_number` & backfills `invoice_item_batches` without double-deducting stock; standalone path allocates FEFO/combo/bulk stock & calls `finalize_invoice` / fallback update. Optionally settles payment via `settleInvoiceWithPayment()` and sends push. |
| `/api/invoices/[id]/cancel` | `POST` | JSON `{ reason? }` | Reverses allocations via `cancel_invoice` RPC (single direct batches) or direct `sales_return_in` movements (combo/multi-batch allocations) and marks bill `status = 'cancelled'`. |
| `/api/invoices/[id]/pay` | `POST` | JSON `{ amount?, method, collected_by, payment_date?, reference?, notes?, idempotency_key? }` | Requires `status === 'finalized'` and `outstanding > 0`. Validates `0 < amount <= currentOutstanding` and collector; runs `settleInvoiceWithPayment` (`record_payment` 10-arg RPC + fallback tag). |

### 1.7 Payments, Expenses & Dynamic Fund Transfers
| Endpoint | Methods | Request Inputs | Behavior & Responses |
| :--- | :--- | :--- | :--- |
| `/api/payments` | `GET`, `POST` | `GET`: `?orderId=...`<br>`POST`: `{ customer_id, amount, payment_date?, method?, collected_by*, reference?, notes?, idempotency_key?, allocations[] }` | `GET`: Returns normalized payments list (`collected_by`, `allocations`, `order_number`, effective `payment_date`), `totalAdvances`, and business info.<br>`POST`: Records payment & allocations via `record_payment` RPC + `persistPaymentCollectorOnRow()`. |
| `/api/payments/[id]` | `PATCH` | JSON Mode 1: `{ split: [{ collected_by, amount, method, reference?, notes? }] }`<br>Mode 2: `{ collected_by, method?, payment_date?, reference?, notes? }` | Mode 1 validates sum of slices equals original amount, updates row 1 with slice 1, inserts new `payments` rows for remaining slices, and reapportions `payment_allocations` proportionally via `computeProportionalSplitAllocations`. Mode 2 updates single receipt fields cleanly. |
| `/api/expenses` | `GET`, `POST` | `POST`: `{ expense_name, paid_by, amount, expense_date?, payment_method?, vendor?, description?, receipt_url? }` | Lists expenses normalized via `parseExpenseRow` or creates expense with `isValidExpensePayer` & `isOwnedBillPath` checks + schema fallback `[Expense: ... \| Paid by: ...]`. |
| `/api/expenses/[id]` | `PATCH`, `DELETE` | `PATCH`: Expense fields | Updates expense; cleans up replaced `receipt_url` object in Storage. `DELETE` removes row & Storage bill file (`expense-bills`). |
| `/api/expenses/bill` | `GET`, `POST`, `DELETE` | `GET`/`DELETE`: `?path=<businessId/...>`<br>`POST`: `FormData` `file` | Uploads bill ($\le 10\text{ MB}$, JPG/PNG/WEBP/GIF/HEIC/PDF) into `expense-bills` bucket (`createBucket` if missing), streams inline or `?download=1`, or removes owned file. |
| `/api/fund-transfers` | `GET`, `POST` | `POST`: `{ transfer_type, from_party, to_party, amount, transfer_date?, reference?, notes? }` | `GET`: Returns sorted `fund_transfers` + `tableReady` boolean (graceful if migration `20240024` pending).<br>`POST`: Validates party pairing (`validateFundTransferInput`) and inserts ledger entry (`201`). |
| `/api/fund-transfers/[id]` | `DELETE` | Route param `id` | Deletes a single business-scoped row from `fund_transfers` (`404` if not found). |

### 1.8 Communications, Push, Cron & Integrity Test
| Endpoint | Methods | Request Inputs | Behavior & Responses |
| :--- | :--- | :--- | :--- |
| `/api/mail/inbox` | `GET` | — | Fetches latest `20` emails via `fetchGmailInbox(20)`; returns `requiresAppPassword: true` if unconfigured or auth failed. |
| `/api/mail/send` | `POST` | JSON `{ to, subject, text?, html?, attachments? }` | Validates attachments ($\le 14\text{ MB}$ Base64). Sends via Gmail SMTP (`nodemailer`) or returns `isSimulated: true` when unconfigured. |
| `/api/mail/connect` | `POST` | JSON `{ email, appPassword }` | Tests IMAP login (`testGmailCredentials`), sets `process.env.MAIL_*` & updates `.env.local` on success; `401` on invalid App Password. |
| `/api/notifications/subscribe` | `POST`, `DELETE` | `POST`: `{ subscription, device_label? }`<br>`DELETE`: `{ endpoint? }` | Upserts Web Push endpoint keys in `push_subscriptions` (`onConflict: business_id,endpoint`) or removes endpoint (or all business devices when omitted). |
| `/api/notifications/test` | `POST` | — | Pushes immediate test alert to all registered business devices (`sent === 0` if none subscribed). |
| `/api/notifications/poll` | `GET`, `POST` | Auth cookie OR `Bearer <CRON_SECRET>` | Runs 6 real-time checks (Gmail, >2h undelivered orders, low/out stock, due bills, 7am–12pm yesterday briefing, 8pm+ daily summary) with `audit_logs` cooldowns. |
| `/api/cron/low-stock` | `GET` | `Bearer <CRON_SECRET>` or session | Morning 8:00 AM IST stock alert cron (`20h` cooldown). |
| `/api/cron/pending-orders` | `GET` | `Bearer <CRON_SECRET>` or session | Morning 9:30 AM IST stale orders (>12h `updated_at`) cron (`12h` cooldown). |
| `/api/cron/due-bills` | `GET` | `Bearer <CRON_SECRET>` or session | Morning 10:00 AM IST unpaid finalized bills cron (`20h` cooldown). |
| `/api/cron/mail-check` | `GET` | `Bearer <CRON_SECRET>` or session | 5:30 PM IST new emails (<32m) check (`72h` UID cooldown). |
| `/api/cron/daily-summary` | `GET` | `Bearer <CRON_SECRET>` or session | Evening 9:30 PM IST sales, profit, outstanding & pending count recap (`20h` cooldown). |
| `/api/test/integrity` | `GET` | — | Verifies core accounting reconciliation (`I1`), FY numbering (`I2`), and order status summation (`I3`) on baseline fixtures (`RECONCILED_*`). |

---

## 2. Navigation Shell & Responsive Layout (`src/components/layout/`)

1. **`AppLayout` (`src/app/(app)/layout.tsx`)**:
   - Server component gate (`getSession()` -> redirects `/login` if unauthenticated).
   - Mounts `RealtimeNotificationPoller`, `Sidebar` (`hidden md:flex`), responsive main canvas (`md:pl-[15px] md:pr-6 px-4 sm:px-6` + mobile safe-area bottom padding `pb-[calc(110px+env(safe-area-inset-bottom,20px))]`), and `BottomNav` (`md:hidden`). All nav rails hide automatically during print (`print:hidden`).
2. **`Sidebar.tsx` (Desktop Persistent Rail)**:
   - Fixed width `72px`, sticky full height (`100dvh`).
   - Centered 8 primary `42px` circular `RoundIconButton`s (`45px` pitch): **Dashboard**, **Customers**, **Orders**, **Invoices**, **Inventory**, **Payments**, **Reports**, **Visits**.
   - Bottom pinned controls: **Mail** (`MessagesPopover`), **Bell** (`NotificationsPopover`), both showing red unread dots, plus **`TQ`** black/lime avatar popover displaying `userName`, `userEmail`, **Settings** link, and **Sign Out**.
3. **`TopHeader.tsx` (Adaptive Header)**:
   - **Desktop (`>= md`)**: `73px` height, `TazqorLogo` home pill left + optional page title, centered period selector tabs (`Today`, `This Week`, `This Month`, `This Year` rendered `xl:flex` on Dashboard), right live `businessName` pill (`/settings`), and round black `3x3 Grid` button (`MoreLauncherSheet`).
   - **Mobile Home (`/dashboard`)**: Compact logo left; right circle buttons for **Search/Launcher**, **Mail**, and **Bell** (with unread badges).
   - **Mobile Sub-Pages**: Round Back button (`router.back()`), truncated `title` + `subtitle`, Mail, Bell, and Launcher buttons.
4. **`BottomNav.tsx` & `MoreLauncherSheet.tsx` (Mobile App Bar & Command Launcher)**:
   - `BottomNav`: Floating frosted glass pill (`fixed left-3 right-3 bottom-3 rounded-[28px] h-16`) with **Dashboard**, **Customers**, **Orders**, **Bills**, and **More** (`aria-expanded`). Active state highlights icon circle in black/lime (`#D7FF00`).
   - `MoreLauncherSheet`: Slide-up full app sheet (`max-h-[92dvh]`), live instant filter input across **6 Quick Actions** (Add Customer, New Order, Create Bill, Record Payment, Record Visit, Add Expense) + **14 Full Modules** (including Distribution, Store Map, Categories/Products, Settings, and Business Mailbox), plus **Sign Out**. Explicitly removes `.dark` class on mount to preserve high-contrast light glassmorphism.

---

## 3. Glassmorphic Design Tokens & Shared UI Components (`src/app/globals.css`, `src/components/ui/`)

### 3.1 Visual Design Tokens (`globals.css`)
- **Canvas Background**: Fixed warm multi-stop pastel gradient `linear-gradient(135deg, #DCD5E5 0%, #D3C7BD 50%, #D5D7CD 100%)` (Lavender -> Peach -> Sage).
- **Signature Accent Palette**:
  - `--tazqor-lime` / `--accent`: `#D7FF00` (hovered `#C5EB00`; secondary variant `#E0FE52`)
  - `--tazqor-charcoal` / `--primary`: `#000000`
  - `--tazqor-cyan`: `#23D7FF`
  - `--tazqor-rose`: `#DB9595`
  - `--muted-foreground`: `#6E6D7A`
- **Typography**: `Plus Jakarta Sans` (`--font-plus-jakarta`).
- **Surface Radii**: Primary cards `40px` (`--radius-card`), secondary cards/modals `28px` (`--radius-card-sm`), inputs & pill CTA controls `rounded-full`.
- **Print Stylesheet (`@media print`)**: Strips gradient substrate to pure `#FFFFFF`, resets `.app-shell` chrome, enforces `10mm` `@page` portrait margins, and locks `#printable-invoice` width cleanly for crystal-clear A4 GST/Cash bills.

### 3.2 Shared Responsive Primitives
| Component | Key Responsibility & Mobile/Layout Guarantees |
| :--- | :--- |
| **`GlassCard.tsx`** | Supports `glass`, `glass-sm`, `hero`, `lime`, `black`, and `gradient-blue` variants with `min-w-0 min-h-0` to prevent flex/grid child blowout. |
| **`FitNumber.tsx`** | Uses `ResizeObserver` to dynamically scale INR figures between `minFontSize` (`13px`) and `maxFontSize` (`26px`), styling the `₹` glyph in light weight beside bold tabular digits so large totals never clip or wrap off-card. |
| **`RoundIconButton.tsx`** | Strict `42px × 42px` (`w-[42px] h-[42px]`) circle control with active/rail/black/lime variants and top-right `#EF4444` notification dot. |
| **`StyledSelect.tsx`** | Custom arrow-styled native `<select>` wrapper with consistent height (`h-10`) preventing iOS/Safari right-padding clipping. |
| **`SearchableCombobox.tsx`** | Keyboard-navigable (`ArrowUp`/`ArrowDown`/`Enter`/`Escape`), React Portal floating dropdown (`document.body`) that auto-computes above/below viewport bounds so comboboxes never clip inside glass cards. |
| **`ConfirmDialog.tsx`** | Native HTML `<dialog>` (`showModal()`, `w-[calc(100vw-2rem)] max-w-md max-h-[90dvh] overflow-y-auto overscroll-contain`) focusing the Cancel button by default on `danger` prompts and trapping Escape/backdrop clicks safely during async actions. |
| **Native Scroll-Locked Modals** | `MarkPaidModal`, `PaymentCollectorModal`, `FundTransferModal`, `ExpenseBillModal`, and `ProductEditModals` all use native `<dialog>` (or viewport-clamped inner bodies) with sticky header & sticky footer actions (`Cancel` / `Save`) to eliminate horizontal/bottom screen overflow on `360px` & `390px` mobile viewports. |

---

## 4. End-to-End Fidelity & QA Harnesses

- **Layout Fidelity Tests (`tests/e2e/mobile-fidelity.spec.ts` & `ui-layout.spec.ts`)**: Enforce zero horizontal overflow (**G1**), zero viewport edge escaping (**G2**), strict parent card containment (**G3**), and zero overlapping interactive elements (**G4**) across both `360×800` / `390×844` mobile and `1440×900` desktop viewports.
- **Canary Route (`/test/canary`)**: Deliberately injects G1–G4 defect containers so the automated Playwright runner can prove it detects every defect class accurately.
- **Financial & Domain Unit Suite (`tests/unit/*.test.ts`)**: 23 Vitest modules verifying integer paise calculations, FY numbering, collector attribution, split rounding, dynamic fund transfers, 50/50 equalizer, FEFO + bulk stock allocation, and dashboard/report reconciliation.
