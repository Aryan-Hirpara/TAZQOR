# TAZQOR Business Manager — Complete System Architecture & Operations Manual

> **Comprehensive Technical Reference (`v1.0.0`)**  
> Complete end-to-end documentation of the **TAZQOR Business Manager** web application, database schema, transactional workflows, fund & business-bank ledger, automation crons, push notification engine, Gmail integration, REST API routes, and responsive glassmorphic UI system.

---

## Manual Volumes

To preserve complete, untruncated technical detail across every layer of the software, this manual is organized into six linked volumes inside `docs/system-manual/`:

| Volume | Document | Scope Covered |
| :--- | :--- | :--- |
| **Index** | [`README.md`](./README.md) | Tech stack, environment variables, request/auth lifecycle, full App Router page map, and test suite overview |
| **Vol. 01** | [`01-DATABASE-SCHEMA-RPCS-AND-TRIGGERS.md`](./01-DATABASE-SCHEMA-RPCS-AND-TRIGGERS.md) | Migrations `20240001`–`20240024`, enums, all tables & constraints, indexes, SQL views, immutability triggers, PL/pgSQL RPCs, Storage buckets, and RLS policies |
| **Vol. 02** | [`02-OPERATIONS-FORMS-AND-STATUS-WORKFLOWS.md`](./02-OPERATIONS-FORMS-AND-STATUS-WORKFLOWS.md) | Customers (tiers & fallback), Field Visits & Store Map, Products/Variants/Combos/Packaging/SKUs, FEFO Inventory & Bulk Packing, Orders Status Machine, Invoices (GST/Non-GST, PDF/Print/WhatsApp/Email), and Settings |
| **Vol. 03** | [`03-PAYMENTS-EXPENSES-AND-BUSINESS-BANK-LEDGER.md`](./03-PAYMENTS-EXPENSES-AND-BUSINESS-BANK-LEDGER.md) | Payment collections & proportional bill splitting, Expenses & receipt bills, Business Bank balance, Dynamic Fund Transfers (`fund_transfers`), 50/50 Expense Equalizer, Monthly Bank Statement, Dashboard Analytics, and Reports/CSV exports |
| **Vol. 04** | [`04-NOTIFICATIONS-CRON-JOBS-AND-EMAIL-ENGINE.md`](./04-NOTIFICATIONS-CRON-JOBS-AND-EMAIL-ENGINE.md) | Web Push (VAPID), `/sw.js`, SHA-256 cooldown engine, Realtime Supabase listener & 60s poller, every event-driven push alert, all 5 Vercel Cron schedules, In-App popovers, and Gmail IMAP/SMTP integration |
| **Vol. 05** | [`05-API-ROUTES-AND-UI-SYSTEM.md`](./05-API-ROUTES-AND-UI-SYSTEM.md) | Complete specification of all Next.js App Router API endpoints (`src/app/api/**`), responsive navigation shell (`Sidebar`, `TopHeader`, `BottomNav`, `MoreLauncherSheet`), glassmorphic design tokens, print rules, shared UI primitives, and test suite inventory |

---

## 1. Technology Stack & Runtime Configuration

Derived directly from `package.json`, `next.config.ts`, `vercel.json`, and `public/manifest.webmanifest`:

| Layer | Technology / Library | Notes |
| :--- | :--- | :--- |
| **Framework** | Next.js `16.4.6` (App Router, `next build --webpack`), React `19.3.0`, TypeScript `5` | `devIndicators: false`, `experimental.agentUpgrade: "security"` (`next.config.ts`) |
| **Styling & Design** | Tailwind CSS `v4` (`@tailwindcss/postcss`), `clsx`, `tailwind-merge`, `class-variance-authority`, `lucide-react` | `Plus Jakarta Sans` font + Glassmorphic warm gradient substrate (`src/app/globals.css`) |
| **UI Primitives** | Radix UI (`dialog`, `select`, `tabs`, `popover`, `switch`, `checkbox`, `scroll-area`, `dropdown-menu`, etc.), `sonner` toasts | Native HTML `<dialog>` (`showModal()`) for scroll-locked mobile modals |
| **Database & Auth** | Supabase (`@supabase/supabase-js` `^2.118.0`, `@supabase/ssr` `^0.12.7`), PostgreSQL 15+ | Row-Level Security (RLS) + `SECURITY DEFINER` PL/pgSQL RPCs + Supabase Storage (`expense-bills`) |
| **PDF, Print & CSV** | `html2canvas-pro` (`^2.6.3`), `jspdf` (`^4.2.1`), `papaparse` (`^5.7.0`) | Client-side DOM-to-A4 PDF generation & formula-safe BOM CSV export |
| **Charts & Maps** | `recharts` (`^3.10.1`), custom SVG spline/particle/pill charts, `leaflet` (`^1.9.4`) dependency, Google Maps `<iframe>` embed | Store Map embeds interactive pin map with turn-by-turn external direction links |
| **Email Engine** | `imapflow` (`^2.10.2`), `mailparser` (`^3.14.2`), `nodemailer` (`^10.3.1`) | Live Gmail INBOX sync via IMAP and outbound PDF emails via Gmail SMTP |
| **Push Notifications** | `web-push` (`^4.0.0`) + Service Worker `public/sw.js` (`CACHE_NAME = "tazqor-v3"`) | VAPID Web Push with 24-hour TTL & offline fallback navigation (`/offline`) |
| **PWA** | `public/manifest.webmanifest` | Standalone portrait app (`start_url: "/dashboard"`, `theme_color: "#151515"`, `background_color: "#FFFFFF"`) |
| **Testing & QA** | `vitest` (`^5.0.5`), `@testing-library/react`, `playwright` (`^1.64.1`), `@axe-core/playwright` | 23 unit test modules (`tests/unit/*`) + 2 Playwright E2E/fidelity specs (`tests/e2e/*`) |

---

## 2. Authentication, Session Lifecycle & Route Security

TAZQOR uses a **dual-verification authentication architecture** handled across Edge/Request Proxy (`src/proxy.ts` -> `src/utils/supabase/middleware.ts`), Server Session helpers (`src/lib/auth/session.ts`), and HMAC-SHA256 cookies (`src/lib/auth/session-cookie.ts`).

```mermaid
flowchart LR
    Req["Incoming Request"] --> Proxy["src/proxy.ts"]
    Proxy -->|"Static asset, /_next, /api/auth/*, /api/cron/*, /auth/callback, /offline"| Pass["Bypass Auth Check"]
    Proxy -->|"All App Pages & Other /api/* Routes"| Mw["updateSession() (middleware.ts)"]
    Mw -->|"Checks Supabase Auth getClaims() AND tazqor_session HMAC Cookie"| Check{"isAuthenticated?"}
    Mw -->|"/api/notifications/poll with Bearer header"| PollPass["Pass to CRON_SECRET Handler"]
    Check -->|"No & /api/*"| Err401["Return 401 JSON"]
    Check -->|"No & Page Route"| RedirLogin["Redirect to /login?returnUrl=..."]
    Check -->|"Yes & /login"| RedirDash["Redirect to /dashboard"]
    Check -->|"Yes & Authenticated Route"| Allow["Render Page / Execute API Route"]
    Allow --> RouteDb["getAuthenticatedRouteDb()"]
    RouteDb -->|"SUPABASE_SERVICE_ROLE_KEY set"| AdminClient["Admin Supabase Client (bypasses RLS)"]
    RouteDb -->|"Service Role Key unset"| SsrClient["SSR Cookie Client (enforced by RLS)"]
```

### Key Auth Details
1. **Default Workspace Scope (`DEFAULT_BUSINESS_ID`)**:  
   `00000000-0000-0000-0000-000000000001`. Used as fallback business ID for single-owner fallback sessions, Vercel cron runs (`cron-guard.ts`), and single-tenant client queries.
2. **Signed Cookie (`tazqor_session`)**:
   - Format: `<base64url(JSON payload)>.<base64url(HMAC-SHA256)>`.
   - Lifetime: `30 days` (`SESSION_MAX_AGE_SECONDS = 2,592,000`).
   - Secret resolution precedence (`resolveSigningSecret`): `AUTH_SECRET` -> `SESSION_SECRET` -> `SUPABASE_SERVICE_ROLE_KEY` -> `TAZQOR_ADMIN_PASSWORD` -> `CRON_SECRET`.
   - Payload fields: `userId`, `email`, `role`, `fullName`, `businessId`, `iat`, `exp`.
3. **Server Session Verification (`getSession()`)**:
   - First verifies live Supabase Auth via `supabase.auth.getUser()` and enriches with `profiles (business_id, full_name, role)` or `user.app_metadata.role`.
   - Falls back to verifying `tazqor_session` cookie HMAC signature via `verifySessionToken`.
4. **Login (`POST /api/auth/login`)**:
   - First attempts `supabase.auth.signInWithPassword({ email, password })`.
   - If Supabase Auth fails or no Supabase user is seeded, validates against configured owner fallback credentials (`TAZQOR_ADMIN_EMAIL` defaulting to `owner@tazqor.com`, `admin@tazqor.com`, or `tazqor.business@gmail.com` paired with `TAZQOR_ADMIN_PASSWORD` defaulting to `Tazqor@2026`, plus dev defaults).
   - Always issues the signed HTTP-only `tazqor_session` cookie on success.
5. **Logout (`/api/auth/logout`)**:
   - Supports both `POST` (JSON response) and `GET` (redirect to `/login`). Calls `supabase.auth.signOut()`, expires `tazqor_session`, and expires all `sb-*` cookies with `Cache-Control: private, no-cache, no-store, must-revalidate`.
6. **PKCE Auth Callback (`GET /auth/callback`)**:
   - Exchanges Supabase `?code=` via `supabase.auth.exchangeCodeForSession(code)` and redirects to sanitized `?next=` path (or `/dashboard`), falling back to `/login?error=auth_callback_failed`.
7. **Cron & Automated Request Guard (`authorizeCronOrAuthenticatedRequest`)**:
   - Accepts `Authorization: Bearer <CRON_SECRET>` (uses `createAdminClient()` + `DEFAULT_BUSINESS_ID`) **OR** an active authenticated session via `getAuthenticatedRouteDb()`. Otherwise returns HTTP `401`.

---

## 3. Environment Variables Reference

| Variable | Scope | Purpose & Behavior |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Client & Server | Supabase project API URL (skips live Supabase auth if unset or contains `"placeholder"`) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Client & Server | Public anon/publishable key for browser RLS queries and SSR cookie sessions |
| `SUPABASE_SERVICE_ROLE_KEY` | Server Only | Enables `createAdminClient()` in API routes & crons (required for storage bucket creation, cross-table cascades, and bypassing RLS when using HMAC-only fallback login) |
| `AUTH_SECRET` / `SESSION_SECRET` | Server Only | HMAC signing key for `tazqor_session` cookie (recommended in production) |
| `TAZQOR_ADMIN_EMAIL`, `TAZQOR_ADMIN_PASSWORD` | Server Only | Single-owner fallback login credentials (defaults in code: `owner@tazqor.com` / `Tazqor@2026`) |
| `CRON_SECRET` | Server Only | Bearer token checked by `/api/cron/*` and Bearer calls to `/api/notifications/poll` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Client & Server | Web Push VAPID public key used by `usePushNotifications` & `web-push` |
| `VAPID_PRIVATE_KEY` | Server Only | Web Push VAPID private key for signing push payloads |
| `VAPID_SUBJECT` | Server Only | VAPID contact URI (defaults to `mailto:tazqor@gmail.com`) |
| `MAIL_USER`, `MAIL_PASS` | Server Only | Gmail email address & 16-char Google App Password (auto-spaces stripped; written to `.env.local` by `/api/mail/connect` in dev) |
| `MAIL_IMAP_HOST`, `MAIL_IMAP_PORT` | Server Only | Read by `getMailConfig()` (defaults: `imap.gmail.com`, `993`; note `createImapClient()` uses hardcoded `imap.gmail.com:993`) |

---

## 4. Complete Application Route Directory

### Public & System Pages
- `/` (`src/app/page.tsx`) — Server root entry / redirect to authenticated workspace
- `/login` (`src/app/(auth)/login/page.tsx`) — Sign-in UI (`returnUrl` sanitized via `sanitizeRedirectPath`)
- `/auth/callback` (`src/app/auth/callback/route.ts`) — Supabase PKCE session exchange handler
- `/offline` (`src/app/offline/page.tsx`) — Service Worker offline fallback screen (`Retry Connection`)

### Authenticated Operations Pages (`src/app/(app)/`)
All authenticated pages render inside `AppLayout` (`(app)/layout.tsx`), which includes the desktop `Sidebar`, mobile `BottomNav`, `RealtimeNotificationPoller`, global `<main>`, and Sonner `<Toaster />`.

| Route | Source File | Purpose |
| :--- | :--- | :--- |
| `/dashboard` | `src/app/(app)/dashboard/page.tsx` | Live KPI dashboard, period filters (`today`/`week`/`month`/`year`), profit cards, editable monthly sales target, 4 charts, inventory summary, expenses summary, active orders feed |
| `/customers` | `src/app/(app)/customers/page.tsx` | Customer directory with category filter (`wholesaler`/`retailer`/`reseller`), status filter (`active`/`archived`), search, outstanding receivables KPI, quick Call/WhatsApp/Mail, archive dialog |
| `/customers/new` | `src/app/(app)/customers/new/page.tsx` | Dynamic customer onboarding form tailored to Wholesaler, Retailer, or Reseller with browser GPS capture |
| `/customers/[id]` | `src/app/(app)/customers/[id]/page.tsx` & `CustomerDetailClient.tsx` | Full customer account profile, KPI ledger, Edit Customer modal, Archive trigger, and tabbed Invoices / Orders / Payments / Visits history |
| `/visits` | `src/app/(app)/visits/page.tsx` | Shop field visits log (`All Logs` vs `Today`), GPS verification badge, upcoming follow-ups counter |
| `/visits/new` | `src/app/(app)/visits/new/page.tsx` | Field visit logger with browser GPS verification and optional scheduled follow-up date |
| `/map` | `src/app/(app)/map/page.tsx` | Store Map with interactive Google Maps iframe pin switcher, category/search filter, Store Detail Card, GPS direction links, and List Fallback view |
| `/products` | `src/app/(app)/products/page.tsx` | Product catalog showing physical packs, Pouch/Bottle badges, Wholesaler/Retailer/Reseller rate pills, Bulk Liquid summary, Combo Pack cards, inline Variant Edit / Archive actions |
| `/products/new` | `src/app/(app)/products/new/page.tsx` | Create Single Product (2-section Inventory + Category Pricing) or Combo Pack (`2`–`10` items) |
| `/products/[id]/edit` | `src/app/(app)/products/[id]/edit/page.tsx` | Full product & variant editor preserving existing batch/order/invoice UUIDs and syncing tier pricing & stock deltas |
| `/categories` | `src/app/(app)/categories/page.tsx` | Manage product categories (auto-seeds protected permanent `Combo Pack` category) |
| `/inventory` | `src/app/(app)/inventory/page.tsx` | Stock valuation & FEFO batch table, Stock Movements ledger, Receive Stock (auto monthly batch numbers), Adjust Stock, Pack from Bulk modal |
| `/orders` | `src/app/(app)/orders/page.tsx` | Customer orders list with status counts, search, status filter, Edit, Create Bill, Cancel, and Permanent Delete |
| `/orders/new` | `src/app/(app)/orders/new/page.tsx` | Create Customer Order with searchable customer & variant comboboxes, auto tier prices, and per-line ready-made/bulk/packaging selector |
| `/orders/[id]` | `src/app/(app)/orders/[id]/page.tsx` & `OrderDetailClient.tsx` | Order breakdown, status switcher, collection distribution bar for linked payments, Mark Paid / Split Collector modals, Edit, Generate Bill, Cancel, Delete |
| `/orders/[id]/edit` | `src/app/(app)/orders/[id]/edit/page.tsx` | Edit full order (customer, date, status, notes, items, prices, stock sources, packaging); locks items/status while still syncing dates if linked bill is finalized |
| `/invoices` | `src/app/(app)/invoices/page.tsx` | GST & Cash Bills list, revenue/unpaid/settled KPIs, status filters (`paid`/`unpaid`/`draft`/`cancelled`), inline Mark Paid & Delete |
| `/invoices/new` | `src/app/(app)/invoices/new/page.tsx` | Generate GST Tax Invoice or Non-GST Bill of Supply standalone or linked from delivered/pending orders, with optional immediate payment settlement |
| `/invoices/[id]` | `src/app/(app)/invoices/[id]/page.tsx` & `InvoiceDetailClient.tsx` | Printable A4 GST/Cash Invoice viewer, Digital Copy (transparent ink signature) vs Print Copy toggle, signature upload, PDF download, Email PDF, WhatsApp share, editable Terms, Finalize Draft, Mark Paid, Cancel, Delete |
| `/payments` | `src/app/(app)/payments/page.tsx` | Payments collection ledger with collector distribution bar, month/method/collector/search filters, edit/split collector modal, receipt print & email |
| `/payments/new` | `src/app/(app)/payments/new/page.tsx` | Record customer payment with collector selection and per-invoice balance allocation (plus on-account advances) |
| `/expenses` | `src/app/(app)/expenses/page.tsx` | Business expenses ledger with payer distribution bar (`Aryan`, `Yug`, `Business Bank`, `Other`), month/payer filters, receipt viewer modal, edit/delete |
| `/expenses/new` | `src/app/(app)/expenses/new/page.tsx` | Record new business expense with receipt image/PDF bill upload (`expense-bills` bucket) |
| `/distribution` | `src/app/(app)/distribution/page.tsx` | Business Bank Balance card, Aryan & Yug Cash-to-Deposit cards, 50/50 Expense Equalizer, Monthly Bank Statement passbook, Dynamic Fund Entry modal, Payment Collections & Expense history tables |
| `/reports` | `src/app/(app)/reports/page.tsx` | Financial P&L (`This Month`, `Last Month`, Indian Financial Year), COGS, Top Products, Inventory Sold vs Net Deducted, Sales by City, and CSV export |
| `/settings` | `src/app/(app)/settings/page.tsx` | Legal Business Profile, GST Guard, Invoice/Bill prefixes & FY Cycle, Mobile Web Push controls & test trigger, JSON Full System Backup, Sign Out |
| `/test/canary` | `src/app/(app)/test/canary/page.tsx` | QA Canary page with deliberate layout defects (G1–G4) for Playwright self-verification |

---

## 5. Automated Testing & QA Verification Suite

TAZQOR includes a comprehensive automated verification harness:
- **Unit & Integration Logic (`pnpm test` / `vitest run`)**: 23 suites in `tests/unit/` covering:
  - Auth HMAC tokens (`authSession.test.ts`), Money & GST math (`money.test.ts`), Financial Year logic (`financialYear.test.ts`), IST Date helpers (`dates.test.ts`)
  - Customer categorization (`customerCategory.test.ts`), Standardized SKU/Batch/Order codes (`identifiers.test.ts`), Combo Pack calculation (`comboPack.test.ts`), Variant tier & physical packaging (`variantCategory.test.ts`, `productEditor.test.ts`)
  - Order packaging (`orderPackaging.test.ts`), Search/picker ranking (`orderPicker.test.ts`), Server stock allocation & edit sync (`orderStockAllocation.test.ts`, `orderEditSync.test.ts`), Invoice payment parsing (`invoicePayment.test.ts`), Bill formatting (`billFormat.test.ts`), Document deletion cleanup (`documentCleanup.test.ts`)
  - Payment collector distribution & splitting (`paymentCollector.test.ts`), Expense parsing & summaries (`expenseRecord.test.ts`, `expenseSummary.test.ts`), Dynamic Business Bank & 50/50 Fund Ledger (`fundLedger.test.ts`)
  - Dashboard metrics (`dashboardMetrics.test.ts`), Financial Reports (`reportMetrics.test.ts`), Cross-module reconciliation (`reconciliation.test.ts`)
- **Playwright End-to-End Layout & Mobile Fidelity (`pnpm test:e2e`)**: `tests/e2e/mobile-fidelity.spec.ts` and `tests/e2e/ui-layout.spec.ts` validating viewport overflow (G1–G4), dialog containment, and touch targets across `360px`/`390px` mobile and desktop viewports.
