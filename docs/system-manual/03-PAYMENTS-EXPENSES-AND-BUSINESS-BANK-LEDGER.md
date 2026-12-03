# Volume 03 — Payments, Expenses, Dynamic Fund & Bank Ledger, Equalizer, Dashboard & Reports

> Complete accounting, cash-flow, fund settlement, monthly bank statement, and analytics reference reconstructed directly from `src/lib/payments/`, `src/lib/expenses/`, `src/lib/funds/fund-ledger.ts`, `src/lib/dashboard/metrics.ts`, `src/lib/reports/report-metrics.ts`, and their UI pages/components.

---

## 1. Customer Payments & Collector Attribution (`/payments`, `/payments/new`)

### 1.1 Collector Classification & Storage Strategy (`src/lib/payments/payment-collector.ts`)
- **Valid `PAYMENT_COLLECTORS`**: `["Aryan", "Yug", "Business Bank", "Other"]`.
- **Legacy Status**: Payments created prior to migration `20240023` without a `collected_by` column or note tag resolve to `"Unassigned"` (`PaymentCollectorStatus`).
- **Valid `PAYMENT_METHOD_OPTIONS`**: `cash`, `upi`, `bank_transfer`, `cheque`, `other`.
- **Schema-Resilient Persistence**:
  - Primary storage: `payments.collected_by` column via 10-argument `record_payment` RPC (`20240024`) + `persistPaymentCollectorOnRow()`.
  - Fallback tag: If remote DB lacks column `collected_by` (`PGRST204` / `42703` / `PGRST202`) or constraint fails (`23514` `payments_collected_by_check`), writes `[Collected by: <Collector>]\n<notes>` inside `payments.notes` (`formatPaymentNotesWithCollector`). `parsePaymentCollectorAndNotes()` decodes both cleanly while stripping the internal header from display notes.

### 1.2 Recording & Editing/Splitting Payments
1. **New Payment (`/payments/new` -> `POST /api/payments`)**:
   - Loads open bills from `v_invoice_outstanding` (`outstanding > 0`) for the selected active customer.
   - Allows allocating all or part of the receipt across specific invoices; any unallocated remainder becomes **On-account customer advance** tracked by `v_customer_balances.advance`.
   - Enforces `amount > 0`, `totalAllocated <= amount`, and mandatory collector selection.
2. **Inline Invoice Settlement (`MarkPaidModal.tsx` -> `POST /api/invoices/[id]/pay`)**:
   - Triggered from `/invoices`, `/invoices/[id]`, or `/orders/[id]`.
   - Native `<dialog>` modal (`showModal()`, `max-h-[90dvh]`, sticky header/actions) defaulting to remaining `outstanding`, `"cash"`, and today IST date; validates `0 < amount <= invoice.outstanding` and mandatory collector.
3. **Collector Assignment & Multi-Collector Split (`PaymentCollectorModal.tsx` -> `PATCH /api/payments/[id]`)**:
   - **Tab 1 ("Assign / Edit")**: Updates `collected_by`, `method`, `payment_date`, and `reference` on an existing receipt.
   - **Tab 2 ("Split Receipt")**: Splits a single customer payment across 2+ collectors (`Aryan`, `Yug`, `Business Bank`, `Other`) whose amounts sum **strictly to the original `payment.amount`**.
   - `computeProportionalSplitAllocations()` distributes existing `payment_allocations` proportionally across slices, assigning any rounding remainder paisa cleanly to the final slice so per-invoice balances never drift.
4. **Printable Receipt & Email (`/payments`)**:
   - Filters payments by `month`, `method`, `collected_by`, or text search (`customer_name`, `id`, `reference`, `allocated_to`, `order_number`, `collected_by`).
   - Supports one-tap print receipt preview and sending receipt details via `POST /api/mail/send`.

---

## 2. Business Expenses & Receipt Attachments (`/expenses`, `/expenses/new`)

### 2.1 Payers & Categories (`src/lib/expenses/expense-record.ts`)
- **Valid `EXPENSE_PAYERS`**: `["Aryan", "Yug", "Business Bank", "Other"]`.
- **Payment Methods (`EXPENSE_PAYMENT_METHODS`)**: `"Bank Transfer"` (`Bank Transfer (NEFT/RTGS)`), `"UPI"`, `"Cash"`, `"Cheque"`, `"Other / Don't Know"`.
- **Schema Fallback**: Just like payments, `POST /api/expenses` and `PATCH /api/expenses/[id]` automatically encode `[Expense: <Name> | Paid by: <Payer>]\n<notes>` into `expenses.description` if `expense_name`/`paid_by` columns or CHECK constraints are missing on remote Supabase.

### 2.2 Expense Form & Bill Bucket (`ExpenseForm.tsx`, `/api/expenses/bill`)
- **Validation**: `expense_name` required, valid `paid_by` required, `amount > 0` required.
- **Receipt Upload (`POST /api/expenses/bill`)**:
  - Target bucket: `expense-bills` (`EXPENSE_BILLS_BUCKET`).
  - Maximum file size: **10 MB** (`10 * 1024 * 1024` bytes).
  - Allowed MIME types: `image/jpeg`, `image/png`, `image/webp`, `image/gif`, `image/heic`, `application/pdf`.
  - Stored path pattern: `{business_id}/{timestamp}-{8hex}-{sanitized_filename}` (validated via `isOwnedBillPath()` preventing path traversal `..`).
  - Proxy/view endpoint `GET /api/expenses/bill?path=...` streams inline or triggers attachment download (`&download=1`). `DELETE /api/expenses/bill?path=...` removes deleted bills from Storage.
- **Receipt Lightbox (`ExpenseBillModal.tsx`)**: Displays uploaded image or PDF iframe with Download & Open New Tab links in a scroll-safe native `<dialog>`.

---

## 3. Business Bank Balance, Dynamic Fund Transfers & 50/50 Settlement (`/distribution`, `src/lib/funds/fund-ledger.ts`)

The `/distribution` workspace acts as the real-time **Partner Cash, Bank Ledger & 50/50 Expense Equalizer** for partners **Aryan** and **Yug** alongside **Business Bank**.

```mermaid
flowchart LR
    Cust["Customer Payments"] -->|"Collected by Aryan / Yug"| PartnerCash["Partner Cash on Hand"]
    Cust -->|"Collected by Business Bank"| BankAcc["Business Bank Balance"]
    PartnerCash -->|"deposit_to_bank (Deposit Cash)"| BankAcc
    Capital["Partner / Opening Capital"] -->|"capital_to_bank (Add Capital)"| BankAcc
    BankAcc -->|"fetch_from_bank (Withdraw for Expenses)"| PartnerExp["Partner Expense Pool"]
    BankAcc -->|"Expense Paid by Business Bank"| DirectExp["Direct Bank Outflow"]
    PartnerExp -->|"Subtract from Personal Funded Total"| Equalizer["50/50 Expense Equalizer"]
    PersonalExp["Expenses Paid by Aryan / Yug"] -->|"Add to Personal Funded Total"| Equalizer
    Equalizer -->|"partner_transfer (Settle 50/50)"| Settled["Balanced 50/50 Partner Contribution"]
```

### 3.1 Dynamic Fund Transfer Types (`FUND_TRANSFER_TYPES`, `FundTransferModal.tsx`)
Validated by `validateFundTransferInput()` and stored in `public.fund_transfers`:

| `transfer_type` | Valid `from_party` | Valid `to_party` | Purpose in Business Workflow |
| :--- | :--- | :--- | :--- |
| **`deposit_to_bank`** | `"Aryan"` or `"Yug"` | `"Business Bank"` | Partner deposits collected customer cash (or unspent fetched cash) into the Business Bank account |
| **`fetch_from_bank`** | `"Business Bank"` | `"Aryan"` or `"Yug"` | Partner withdraws/fetches money from Business Bank to pay operational business expenses |
| **`partner_transfer`** | `"Aryan"` or `"Yug"` | Other partner (`!= from_party`) | Direct partner-to-partner cash/UPI settlement to equalize 50/50 expenses |
| **`capital_to_bank`** | `"Aryan"`, `"Yug"`, or `"Capital"` | `"Business Bank"` | Opening bank float or personal capital injected directly into Business Bank |

All transfer types enforce `amount > 0`, valid `YYYY-MM-DD` `transfer_date`, optional `reference` (<= 120 chars), and optional `notes` (<= 500 chars).

### 3.2 Exact Accounting Formulas (`computeFundBalances`)
Given all payments, expenses, and `fund_transfers`:

1. **Per-Partner Metrics** (computed independently for `Aryan` and `Yug`):
   - $\text{collected} = \sum \text{payments where } \text{collected\_by} = P$
   - $\text{depositedToBank} = \sum \text{deposit\_to\_bank from } P$
   - $\text{undepositedCollectedCash} = \max\left(0, \text{round2}(\text{collected} - \text{depositedToBank})\right)$
   - $\text{fetchedFromBank} = \sum \text{fetch\_from\_bank to } P$
   - $\text{expensesPaid} = \sum \text{expenses where } \text{paid\_by} = P$
   - $\text{partnerTransfersOut} = \sum \text{partner\_transfer from } P$
   - $\text{partnerTransfersIn} = \sum \text{partner\_transfer to } P$
   - $\text{capitalAddedToBank} = \sum \text{capital\_to\_bank from } P$
   - **Excess Return Credit** (when partner deposits back unspent expense cash fetched from bank):
     $$\text{excessReturnedFromFetched} = \min\big(\text{fetchedFromBank},\; \max(0, \text{round2}(\text{depositedToBank} - \text{collected}))\big)$$
     $$\text{unreturnedFetchedFromBank} = \text{round2}(\text{fetchedFromBank} - \text{excessReturnedFromFetched})$$
   - **Net Personal Expense Funded**:
     $$\text{netExpenseFunded} = \text{round2}\big(\text{expensesPaid} + \text{partnerTransfersOut} - \text{partnerTransfersIn} - \text{unreturnedFetchedFromBank}\big)$$

2. **50/50 Expense Equalizer**:
   - $\text{totalPartnerFundedExpenses} = \text{round2}(\text{aryan.netExpenseFunded} + \text{yug.netExpenseFunded})$
   - $\text{equalSharePerPartner} = \text{round2}(\text{totalPartnerFundedExpenses} / 2)$
   - $\text{diff} = \text{round2}(\text{aryan.netExpenseFunded} - \text{yug.netExpenseFunded})$
   - $\text{transferAmount} = \text{round2}(|\text{diff}| / 2)$
   - If $\text{transferAmount} < 0.01 \implies \text{isSettled} = \text{true}$, `transferAmount = 0`.
   - If $\text{diff} > 0 \implies$ Aryan funded more $\implies$ **Yug pays Aryan** `transferAmount`.
   - If $\text{diff} < 0 \implies$ Yug funded more $\implies$ **Aryan pays Yug** `transferAmount`.

3. **Business Bank Ledger**:
   - $\text{totalInflows} = \text{collectedDirectly} + \text{depositsReceived} + \text{capitalAdded}$
   - $\text{totalOutflows} = \text{expensesPaidDirectly} + \text{fetchedOut}$
   - $\text{balance} = \text{round2}(\text{totalInflows} - \text{totalOutflows})$
   - $\text{projectedBalanceAfterDeposits} = \text{round2}(\text{balance} + \text{aryan.undepositedCollectedCash} + \text{yug.undepositedCollectedCash})$

### 3.3 Monthly Bank Passbook Statement (`buildMonthlyBankStatement`)
Generates a chronological passbook ledger combining 5 event kinds in deterministic daily sort order:
- Rank `0`: `bank_collection` (Credit — Customer payment directly to `"Business Bank"`)
- Rank `1`: `deposit_to_bank` / `capital_to_bank` (Credit — Cash deposit or capital added)
- Rank `2`: `fetch_from_bank` (Debit — Withdrawal by partner for expenses)
- Rank `3`: `bank_expense` (Debit — Direct expense paid out of `"Business Bank"`)

When scoped to a specific `"YYYY-MM"` month:
- All events with `date < "${selectedMonth}-01"` accumulate into `openingBalance`.
- Events within `selectedMonth` compute running `balance = openingBalance + credit - debit`, producing `totalCredits`, `totalDebits`, `closingBalance`, and `entryCount`.

### 3.4 UI Structure on `/distribution`
- Top KPI Strip: **Business Bank & Partner Balances** (live Bank card with `Fetch for Expenses` & `Add Capital` quick actions, Aryan Cash-to-Deposit card with `Deposit All`, Yug Cash-to-Deposit card with `Deposit All`, plus full **50/50 Expense Equalizer** bar with one-click `Settle 50/50` pre-filled modal).
- Collapsible **Monthly Bank Statement** (`Passbook` running-balance table vs `Fund Entries` log with delete button) — gracefully warns if migration `20240024` has not been applied yet (`tableReady === false`).
- Month selector (`All Time` or `YYYY-MM`) scopes **Payment Collections Distribution** (and order-wise expandable collection table + `Only Unassigned` toggle) and **Business Expense Distribution** independently while keeping all-time bank & settlement balances live.

---

## 4. Dashboard Analytics Engine (`/dashboard`, `src/lib/dashboard/metrics.ts`)

### 4.1 Dashboard Data Pipeline & Period Filters
- **Periods**: `"today"`, `"week"` (rolling last 7 local days: `-6..0` vs prev `-13..-7`), `"month"` (current calendar month vs previous month), `"year"` (current calendar year vs previous year).
- **Confirmed Invoices Rule**: Includes every invoice where `status !== 'cancelled' AND status !== 'draft'`. Respects synced dates (`resolveEffectiveInvoiceDate`) across KPIs and charts.

### 4.2 Exact KPI & Profit Calculations (`computeDashboardMetrics`, `summarizeDashboardInventory`)
- **Monthly / Period Sales**: Sum of `grand_total` across confirmed invoices in the selected window; `salesChange = periodSales - prevPeriodSales`.
- **COGS (`computeInvoicesCogs`)**:
  - Uses `invoice_item_batches` allocations first: $\sum (\text{quantity\_allocated} \times \text{cost\_per\_unit})$ (preferring allocation `cost_per_unit`, then `batches.cost_per_unit`, then `product_variants.cost_price`).
  - Falls back to $\text{qty} \times \text{product\_variants.cost\_price}$ when no batch allocations exist.
- **Gross Profit**: $\text{grossProfit} = \text{periodSales} - \text{periodCOGS}$.
- **Net Profit**: $\text{netProfit} = \text{grossProfit} - \text{periodExpenses}$.
- **Average Items & Order Value**: `averageItems = totalItemsCount / invoiceCount` (1 decimal); `averageSaleValue = Math.round(periodSales / invoiceCount)`.
- **Live Inventory Valuation (`summarizeDashboardInventory`)**:
  - Skips archived products and **explicitly skips virtual Combo Pack products** (`isComboPackCategoryName` / `parseComboRecipe`) so physical component inventory is never double-counted.
  - Combines `v_stock_on_hand` batch quantities × `batches.cost_per_unit` (reconciling unbatched stock differences at `variant.cost_price`).
  - Identifies top stocked product by highest on-hand units.
- **Editable Monthly Target (`TargetProgressBar`)**: Saved directly to `business_settings.monthly_target` (`handleSaveTarget`) with `0` localStorage dependency.
- **Charts Rendered**:
  1. `HeroMonthBars`: Rolling 6 months (`today`/`week`/`month`) or full 12 calendar months Jan–Dec (`year`).
  2. `SalesSplineChart`: Current year vs previous year 12-month curved spline comparison.
  3. `DottedParticleChart`: Last 5 months average items per bill (`dotsCount` clamped `3..22`).
  4. `DailyPillBarChart`: Last 14 local days daily revenue bars highlighting peak day.

---

## 5. Financial Reports & CSV Exports (`/reports`, `src/lib/reports/report-metrics.ts`)

### 5.1 Reporting Periods
- `"this_month"`, `"last_month"`, and Indian Financial Year (`getCurrentFiscalRange()` — April 1 to March 31, e.g. `FY 2026-27`).
- Synchronizes `invoices`, `payments`, and `stock_movements` using `resolveEffectiveInvoiceDate` / `resolveEffectivePaymentDate` / `syncedDocDateById` so backdated order edits reflect identically across Financials and Stock Breakdown tables.

### 5.2 Metrics & CSV Injection Protection
- **Metrics (`computeFinancialReportMetrics`)**:
  - `revenue` (non-draft, non-cancelled invoices), `totalCogs`, `grossProfit`, `grossMarginPct`
  - `operatingExpenses`, `netProfit`, `netMarginPct`
  - `totalCollections`, `totalOutstanding = max(0, revenue - totalCollections)`
  - `topProducts` (sorted by sales DESC, flags `isCombo`), `salesByCity` (`normalizeReportCityName`)
  - **`inventoryBreakdown`**: Reconciles **Direct Units Sold** + **Combo Component Units Sold** against physical `stock_movements` (`sale_out - sales_return_in` and `adjustment_out + damage_out + expiry_out - adjustment_in`).
- **CSV Export (`handleExportCSV`)**:
  - Exports 3 multi-section tables (`Top Selling Product Lines`, `Inventory Units Sold & Deducted`, `Sales by Territory`) as `TAZQOR_Sales_Report_<period>_<YYYY-MM-DD>.csv`.
  - Prepends UTF-8 BOM (`\uFEFF`) for clean Excel Rupee/Unicode rendering and prefixes leading `=`, `+`, `-`, `@` formula characters with `'` to neutralize spreadsheet formula injection.
