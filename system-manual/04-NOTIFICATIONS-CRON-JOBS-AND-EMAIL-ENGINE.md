# Volume 04 — Notifications, Scheduled Cron Jobs, Realtime Engine & Gmail Integration

> Exhaustive specification of TAZQOR's real-time push alerts, Service Worker offline/notification handlers, database cooldown deduplication, scheduled Vercel Cron tasks, in-app alert popovers, and Gmail IMAP/SMTP communication engine.

---

## 1. Notification System Architecture

TAZQOR delivers notifications across **four coordinated layers** so the business owner receives alerts whether the app is open on desktop/mobile or completely closed in the background:

1. **Web Push (Lockscreen / OS Banners)**: Registered via `usePushNotifications` -> `/api/notifications/subscribe` -> `push_subscriptions` table -> signed VAPID payloads via `web-push` (`src/lib/notifications/push.ts`) -> displayed by `public/sw.js`.
2. **Event-Driven Push Triggers**: Dispatched synchronously/asynchronously inside API mutation handlers (Order Created, Confirmed, Delivered, Cancelled, Low Stock post-delivery, Invoice Finalized/Paid, Test Alert).
3. **Background Polling Engine (`RealtimeNotificationPoller` + `/api/notifications/poll`)**: Runs automatically inside `(app)/layout.tsx` at `2.5s` after hydration, every **`60 seconds`** (`60 * 1000` ms), and immediately on `document.visibilitychange === "visible"`.
4. **Supabase Realtime WebSocket Channel + Vercel Cron Jobs**: Instant in-app Sonner toasts via `postgres_changes` (`orders` INSERT/UPDATE, `payments` INSERT) while 5 scheduled Cron endpoints trigger push notifications when the app is closed.

```mermaid
sequenceDiagram
    participant App as AppLayout + Poller
    participant SupaRT as Supabase Realtime
    participant SW as Service Worker (/sw.js)
    participant API as Next.js API / Crons
    participant Cooldown as audit_logs (notifications)
    participant Push as VAPID Web Push

    App->>SW: Register /sw.js & pushManager.subscribe()
    App->>API: POST /api/notifications/subscribe
    App->>SupaRT: Subscribe channel "tazqor-realtime-alerts"
    SupaRT-->>App: Instant toast on orders/payments DB changes
    loop Every 60s or App Focus
        App->>API: POST /api/notifications/poll
        API->>Cooldown: canSendAlert(keyToUuid(key), cooldownHours)
        alt Cooldown elapsed or first alert
            API->>Cooldown: markAlertSent(key)
            API->>Push: sendPushToAllDevices() (TTL 24h)
            Push-->>SW: push event -> showNotification(requireInteraction: true)
        end
    end
```

---

## 2. Database-Backed Cooldown Engine (`src/lib/notifications/cooldown.ts`)

Because Vercel serverless functions are stateless and cold-start frequently, cooldown state is persisted directly in `public.audit_logs`:
- **Deterministic Key Mapping (`keyToUuid`)**: Computes SHA-256 hash of `key` string and slices it into a canonical UUID `8-4-4-4-12` stored as `row_id` with `table_name = 'notifications'`, `operation = 'INSERT'`, and `new_values = { alert_key, sent_at, ...metadata }`.
- **`canSendAlert(db, businessId, key, cooldownHours = 4)`**: Queries latest matching row in `audit_logs`; returns `true` only if no prior row exists or elapsed hours $\ge \text{cooldownHours}$.
- **Expired Subscription Pruning (`sendPushToAllDevices`)**: Sends pushes in parallel across all rows in `push_subscriptions` for the `business_id` (TTL `86400s` / 24h) and **automatically deletes** any subscription returning HTTP `410 Gone` or `404 Not Found`.

---

## 3. Event-Driven Push Alerts (API Mutation Hooks)

Every alert below is triggered immediately inside its API route via `sendPushToAllDevices()`:

| Trigger Action & API Route | Exact Push Title Format | Body Content & Navigation URL | Tag & Cooldown |
| :--- | :--- | :--- | :--- |
| **New Order Created**<br>`POST /api/orders` | `📦 New Order: <Customer> (<INR>)` | `<order_number> • <qty>× <product>... • <STATUS>`<br>URL: `/orders/<orderId>` | `order-<orderId>`<br>(Per event, `requireInteraction: true`) |
| **Order Status -> Confirmed**<br>`PATCH /api/orders/[id]` | `📋 Order Confirmed: <Customer> (<INR>)` | `<order_number> • <itemsSummary> • Awaiting delivery`<br>URL: `/orders/<orderId>` | `order-confirmed-<orderId>`<br>(`requireInteraction: true`) |
| **Order Status -> Delivered**<br>`PATCH /api/orders/[id]` | `🚚 Delivered: <Customer> (<INR>)` | `<order_number> • <itemsSummary> • Stock deducted & bill created`<br>URL: `/orders/<orderId>` | `order-delivered-<orderId>`<br>(`requireInteraction: true`) |
| **Post-Delivery Auto Low-Stock Check**<br>`PATCH /api/orders/[id]` | `⚠️ Stock Alert: <Product> <Pack>` | `Only <remaining> units remaining in stock!`<br>URL: `/inventory` | `stock-low-auto`<br>(`requireInteraction: true`) |
| **Order Status -> Cancelled**<br>`PATCH /api/orders/[id]` | `❌ Cancelled: <Customer>` | `<order_number> cancelled [• Stock restored to inventory]`<br>URL: `/orders/<orderId>` | `order-cancelled-<orderId>` |
| **Invoice Finalized (Unpaid/Partial)**<br>`POST /api/invoices/[id]/finalize` | `🧾 Bill Finalized: <Customer>` | `Bill <invNum> • <INR> • Payment Pending`<br>URL: `/invoices/<invoiceId>` | `invoice-<invoiceId>` |
| **Invoice Finalized & Paid in Full**<br>`POST /api/invoices/[id]/finalize` | `💰 Paid: <Customer> (<INR>)` | `Bill <invNum> • <INR> • Paid in Full`<br>URL: `/invoices/<invoiceId>` | `invoice-<invoiceId>` |
| **Test Mobile Alert**<br>`POST /api/notifications/test` | `🔔 TAZQOR Live Alert Connected!` | Fixed test confirmation message<br>URL: `/dashboard` | `test-alert`<br>(`requireInteraction: true`) |

---

## 4. Background Realtime Poller Checks (`/api/notifications/poll`)

Called every `60s` by authenticated sessions (or via Bearer `CRON_SECRET`), running **6 checks sequentially**:

| Check Module | Trigger Condition | Alert Key & Cooldown | Push Title, Body & URL |
| :--- | :--- | :--- | :--- |
| **1. Gmail Inbox Check** | `MAIL_USER` & `MAIL_PASS` configured; latest `8` inbox mails filtered by `unread === true` OR age $\le 2\text{ hours}$ (top `3`) | `mail-${mail.uid}`<br>**`72h`** cooldown | `📧 New Email: <fromName>`<br>`<subject> • <snippet>` -> `/mail` |
| **2. Undelivered Orders** | `status IN ('confirmed','processing','dispatched')` and `created_at < now - 2 hours` (top `3`) | `undelivered-order-${ord.id}`<br>**`12h`** cooldown | `⏰ Delivery Pending: <Customer> (<ord>)`<br>`<INR> • <items> • Confirmed <h>h ago — pending delivery!` -> `/orders/<id>` |
| **3. Low / Out of Stock** | `v_stock_summary` where `stock_status IN ('low_stock','out_of_stock')` (top `3`) | `low-stock-${variantId}-${status}`<br>**`24h`** cooldown | `🔴 Out of Stock` or `⚠️ Stock Alert: <Product>`<br>`0` or `only <qty> left` -> `/inventory` |
| **4. Due / Pending Bills** | `v_invoice_outstanding.outstanding > 0` AND (`due_date <= now` OR (`due_date IS NULL` AND age $\ge 24\text{h}$)) (top `5`) | `due-bill-${inv.id}-${YYYY-MM-DD}`<br>**`20h`** cooldown | `💸 Payment Pending: <Customer> (<inv_no>)`<br>`Balance Due: <INR> • <Due/Billed date>` -> `/invoices/<id>` |
| **5. Morning Briefing** | IST hour `07 <= istHour < 12` AND yesterday had $\ge 1$ finalized invoice (`yBillsCount > 0` or `ySales > 0`) | `morning-briefing-${istDate}`<br>**`20h`** cooldown | `🌅 Yesterday's Performance Briefing`<br>`Yesterday Sales: <INR> (<N> bills) • Net Profit: <INR>` -> `/dashboard` |
| **6. Evening EOD Summary** | IST hour `>= 20` (`8:30 PM – 11:59 PM IST`) summing today's finalized bills & expenses | `evening-summary-${istDate}`<br>**`20h`** cooldown | `📊 Daily Summary: Total Sales & Profit`<br>`Today Sales: <INR> (<N> bills) • Net Profit: <INR>` -> `/dashboard` |

> **Important Technical Note**: In `RealtimeNotificationPoller.tsx`, Supabase Realtime listeners on `tazqor-realtime-alerts` additionally surface immediate toast alerts (`toast.info` / `toast.success`) for `orders` `INSERT`, `orders` `UPDATE` (`delivered` / `confirmed`), and `payments` `INSERT` (`Payment Received: ₹...`).

---

## 5. Scheduled Vercel Cron Jobs (`vercel.json`)

All 5 routes live under `src/app/api/cron/**` and use `authorizeCronOrAuthenticatedRequest(request)` (`src/lib/auth/cron-guard.ts`), authenticating either `Authorization: Bearer <CRON_SECRET>` or an active manager cookie session. Note that Cron mode operates against `DEFAULT_BUSINESS_ID` (`00000000-0000-0000-0000-000000000001`).

| Endpoint Path | `vercel.json` Cron (UTC) | IST Time Equivalent | Alert Key & Cooldown | Exact Logic & Push Output |
| :--- | :--- | :--- | :--- | :--- |
| `/api/cron/low-stock` | `30 2 * * *` | **08:00 AM IST** Daily | `cron-low-stock-${UTC_DATE}`<br>**`20h`** cooldown | Queries `v_stock_summary` (`out_of_stock` / `low_stock`). Prioritizes `🔴 OUT OF STOCK` if any zeroed variant exists, else `⚠️ Low Stock Alert`. Links to `/inventory`. |
| `/api/cron/pending-orders` | `0 4 * * *` | **09:30 AM IST** Daily | `cron-pending-orders-${UTC_DATE}`<br>**`12h`** cooldown | Checks `orders` in `confirmed`/`processing`/`dispatched` with `updated_at < now - 12h`. Sends `⏰ Order <num>` or `⏰ <N> Orders Still Pending` linking to `/orders`. |
| `/api/cron/due-bills` | `30 4 * * *` | **10:00 AM IST** Daily | `cron-due-bills-${UTC_DATE}`<br>**`20h`** cooldown | Queries finalized invoices via `v_invoice_outstanding` with `outstanding > 0`. Alerts with total rupee balance due & links to `/invoices`. |
| `/api/cron/mail-check` | `0 12 * * *` | **05:30 PM IST** Daily | `mail-${m.uid}`<br>**`72h`** cooldown | Fetches top `10` Gmail inbox emails, keeps messages from last `32` minutes not yet marked sent, pushes `📧 New Email` / `📧 <N> New Emails` -> `/mail`. |
| `/api/cron/daily-summary` | `0 16 * * *` | **09:30 PM IST** Daily | `cron-daily-summary-${UTC_DATE}`<br>**`20h`** cooldown | Summarizes today's finalized invoices, today's expenses (`profit = sales - expenses`), total outstanding & pending orders count; sends `📊 <Day> Summary` -> `/dashboard`. |

> *Architecture Note*: In `vercel.json`, `pending-orders` and `mail-check` are scheduled daily (likely due to Vercel Hobby plan daily cron limits), while higher-frequency 60-second checking while the app is open is handled automatically by `RealtimeNotificationPoller`.

---

## 6. Service Worker Lifecycle (`public/sw.js`)

- **Cache Name**: `tazqor-v3` precaching `["/offline", "/manifest.webmanifest"]`.
- **Navigation Fallback**: Intercepts `event.request.mode === "navigate"`; serves network response or falls back to cached `/offline`.
- **Push Presentation**: Displays `/icon-192.png` icon & badge, vibration pattern `[300, 150, 300, 150, 300]`, `requireInteraction: true`, `renotify: true`, `silent: false`.
- **Click Behavior**: `notificationclick` inspects matching windows under `self.location.origin`; if open, focuses existing tab and navigates to `data.url`; otherwise opens a new window.

---

## 7. In-App Popovers & Live Gmail Integration

### 7.1 `NotificationsPopover.tsx`
- Queries live data from Supabase: latest 4 non-cancelled invoices (+ `v_invoice_outstanding`), latest 3 batches (+ `v_stock_on_hand`), latest 4 orders, and latest 2 payments.
- Supports 3 tabs (`all`, `unread`, `alerts`), per-item dismiss button, `"Mark all as read"`, inline `"Enable Alerts"` / `"Test Mobile Push"` controls, and direct click navigation.
- *Client State Note*: Read/dismissed flags inside `NotificationsPopover` and `MessagesPopover` are managed in React component state (whereas Web Push deduplication is persisted in Supabase `audit_logs`).

### 7.2 Live Gmail Engine (`src/lib/mail/gmail.ts`, `MessagesPopover.tsx`, `/api/mail/*`)
1. **Configuration (`getMailConfig`)**: Reads `MAIL_USER`, strips whitespace from `MAIL_PASS` (must be $\ge 8$ chars). Note that while `getMailConfig()` reads `MAIL_IMAP_HOST` / `MAIL_IMAP_PORT`, `createImapClient()` uses hardcoded `"imap.gmail.com"` port `993` (`secure: true`, `connectionTimeout: 15000ms`).
2. **Inbox Sync (`GET /api/mail/inbox` -> `fetchGmailInbox(20)`)**:
   - Connects via `ImapFlow`, locks `"INBOX"`, fetches the newest sequence range using `envelope`, `flags` (`\\Seen` determines `unread`), `source`, and `uid`, parses HTML/text/snippet/attachments with `mailparser.simpleParser`, and returns reverse-chronological emails.
   - If credentials are missing/invalid, returns `requiresAppPassword: true` so `MessagesPopover` reveals the in-app **Google App Password setup banner**.
3. **Connecting App Password (`POST /api/mail/connect`)**:
   - Validates credentials live via `testGmailCredentials()` (IMAP connect/logout). On failure returns `401`.
   - On success, updates `process.env.MAIL_USER` & `process.env.MAIL_PASS` immediately in memory and attempts to write/update both keys in `.env.local`.
4. **Sending Emails & Invoice PDFs (`POST /api/mail/send` -> `sendGmailMessage`)**:
   - Supports optional Base64 `attachments` array (max `14 * 1024 * 1024` Base64 chars $\approx$ 10 MB PDF).
   - If `MAIL_USER`/`MAIL_PASS` are unconfigured, gracefully simulates send (`isSimulated: true`) instead of crashing preview environments; otherwise dispatches via `nodemailer.createTransport({ service: "gmail" })` with `"TAZQOR" <${config.user}>`.
5. **Mailbox Deep Links Note**: Notifications use `url: "/mail"` on click; inside the app, **Business Mailbox** opens via the persistent Mail icon in `Sidebar`, `TopHeader`, or `"Business Mailbox"` inside `MoreLauncherSheet` (there is no standalone `/mail` App Router page).
