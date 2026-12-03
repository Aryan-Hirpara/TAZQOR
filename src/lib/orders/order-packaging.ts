import type { CustomerCategory } from "@/lib/customers/customer-category";
import { supportsGeneralPackaging } from "@/lib/products/variant-category";
import { toIstYMD } from "@/lib/formatting/dates";
import {
  type InvoiceCalculationResult,
  paiseToRupees,
  round2,
  rupeesToPaise,
} from "@/lib/calculations/money";

export type StockDeductionSource = "auto" | "ready_made" | "bulk";
export type LinePackagingMode = "loose" | "ready_made" | "fresh_bulk";

const PACKAGING_NOTES_PREFIX_RE =
  /^\[Packaging:\s*([0-9]+(?:\.[0-9]+)?)\](?:\r?\n([\s\S]*))?$/i;
const STOCK_SOURCE_NOTES_PREFIX_RE =
  /^\[StockSource:\s*(\{[^\n\r]*\})\](?:\r?\n([\s\S]*))?$/i;
const LINE_PKG_NOTES_PREFIX_RE =
  /^\[LinePkg:\s*(\{[^\n\r]*\})\](?:\r?\n([\s\S]*))?$/i;
const SYNCED_DATE_NOTES_PREFIX_RE =
  /^\[SyncedDate:\s*(\d{4}-\d{2}-\d{2})\](?:\r?\n([\s\S]*))?$/i;
const ISO_YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Computes the single general packaging charge for an order or invoice.
 * Retained for legacy order/invoice compatibility; new per-row packaging folds
 * directly into each item's unit price.
 */
export function computeGeneralPackagingCharge(input: {
  category: CustomerCategory;
  takePackaging?: boolean;
  packagingCharge?: number | string | null;
}): number {
  if (!supportsGeneralPackaging(input.category) || !input.takePackaging) {
    return 0;
  }
  const parsed = Number(input.packagingCharge);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return round2(parsed);
}

/**
 * Parses leading `[Packaging: ...]`, `[StockSource: ...]`, `[LinePkg: ...]`,
 * and `[SyncedDate: ...]` metadata headers from order/invoice notes while
 * preserving clean user-facing text.
 */
export function parseOrderDocumentMetadata(rawNotes: string | null | undefined): {
  packagingCharge: number;
  stockSources: Record<string, StockDeductionSource>;
  linePackagingTotals: Record<string, number>;
  syncedInvoiceDate: string | null;
  cleanNotes: string | undefined;
} {
  let remaining = typeof rawNotes === "string" ? rawNotes.trim() : "";
  let packagingCharge = 0;
  const stockSources: Record<string, StockDeductionSource> = {};
  const linePackagingTotals: Record<string, number> = {};
  let syncedInvoiceDate: string | null = null;

  for (let i = 0; i < 10 && remaining; i++) {
    const pkgMatch = remaining.match(PACKAGING_NOTES_PREFIX_RE);
    if (pkgMatch) {
      const charge = Number(pkgMatch[1]);
      if (Number.isFinite(charge) && charge > 0) {
        packagingCharge = round2(charge);
      }
      remaining = (pkgMatch[2] || "").trim();
      continue;
    }

    const srcMatch = remaining.match(STOCK_SOURCE_NOTES_PREFIX_RE);
    if (srcMatch) {
      try {
        const parsed = JSON.parse(srcMatch[1]);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed)) {
            if (v === "ready_made" || v === "bulk") {
              stockSources[k] = v;
            }
          }
        }
      } catch {
        // Ignore malformed metadata block
      }
      remaining = (srcMatch[2] || "").trim();
      continue;
    }

    const linePkgMatch = remaining.match(LINE_PKG_NOTES_PREFIX_RE);
    if (linePkgMatch) {
      try {
        const parsed = JSON.parse(linePkgMatch[1]);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed)) {
            const num = Number(v);
            if (Number.isFinite(num) && num > 0) {
              linePackagingTotals[k] = round2(num);
            }
          }
        }
      } catch {
        // Ignore malformed metadata block
      }
      remaining = (linePkgMatch[2] || "").trim();
      continue;
    }

    const dateMatch = remaining.match(SYNCED_DATE_NOTES_PREFIX_RE);
    if (dateMatch) {
      syncedInvoiceDate = dateMatch[1];
      remaining = (dateMatch[2] || "").trim();
      continue;
    }

    break;
  }

  return {
    packagingCharge,
    stockSources,
    linePackagingTotals,
    syncedInvoiceDate,
    cleanNotes: remaining || undefined,
  };
}

/**
 * Resolves the stock source preference for a specific order/invoice line item.
 */
export function resolveLineStockSource(
  stockSources: Record<string, StockDeductionSource> | null | undefined,
  itemId: string,
  index: number,
  variantId: string
): StockDeductionSource {
  if (!stockSources) return "auto";
  return (
    stockSources[itemId] ??
    stockSources[`#${index}:${variantId}`] ??
    stockSources[variantId] ??
    "auto"
  );
}

/**
 * Resolves the manual pass-through packaging total (in Rs) for a specific line item.
 */
export function resolveLinePackagingTotal(
  linePackagingTotals: Record<string, number> | null | undefined,
  itemId: string,
  index: number,
  variantId: string
): number {
  if (!linePackagingTotals) return 0;
  const raw =
    linePackagingTotals[itemId] ??
    linePackagingTotals[`#${index}:${variantId}`] ??
    linePackagingTotals[variantId];
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? round2(parsed) : 0;
}

/**
 * Folds per-row total packaging cost directly into Unit Selling Price so bills
 * show only `Qty x Unit Price` without a separate packaging charge row.
 */
export function computeUnitPriceWithLinePackaging(
  baseUnitPrice: number,
  quantity: number,
  linePackagingTotal: number
): number {
  const base = Number(baseUnitPrice) || 0;
  const qty = Number(quantity) || 0;
  const pkg = Number(linePackagingTotal) || 0;
  if (qty <= 0 || pkg <= 0) {
    return round2(base);
  }
  return round2(base + pkg / qty);
}

/**
 * Computes effective COGS `cost_per_unit` for an allocated batch row.
 * - Ready-made batches already carry packed unit cost (no double-counting).
 * - Bulk tank allocations add `linePackagingTotal / totalBulkAllocatedQtyForLine`
 *   so pass-through bottle/pouch expenses flow cleanly into Dashboard & Reports COGS.
 */
export function computeEffectiveAllocUnitCost(input: {
  batchCostPerUnit: number | string | null | undefined;
  linePackagingTotal: number | string | null | undefined;
  totalAllocatedQtyForLine: number | string | null | undefined;
  isFromReadyMadeBatch: boolean;
}): number {
  const baseBatchCost = Number(input.batchCostPerUnit) || 0;
  if (input.isFromReadyMadeBatch) {
    return round2(baseBatchCost);
  }
  const pkgTotal = Number(input.linePackagingTotal) || 0;
  const allocQty = Number(input.totalAllocatedQtyForLine) || 0;
  if (pkgTotal <= 0 || allocQty <= 0) {
    return round2(baseBatchCost);
  }
  return round2(baseBatchCost + pkgTotal / allocQty);
}

/**
 * Parses an optional `[Packaging: amount]` metadata prefix from order/invoice notes,
 * returning both the numeric packaging charge and user-facing clean notes.
 */
export function parsePackagingChargeAndNotes(rawNotes: string | null | undefined): {
  packagingCharge: number;
  cleanNotes: string | undefined;
} {
  const { packagingCharge, cleanNotes } = parseOrderDocumentMetadata(rawNotes);
  return { packagingCharge, cleanNotes };
}

/**
 * Encodes optional general packaging charge, explicit per-line stock sources,
 * per-line manual packaging totals, and synchronized order/bill dates.
 */
export function formatDocumentNotes(input: {
  packagingCharge?: number;
  stockSources?: Record<string, StockDeductionSource>;
  linePackagingTotals?: Record<string, number>;
  syncedInvoiceDate?: string | null;
  rawNotes?: string | null | undefined;
}): string | null {
  const { cleanNotes } = parseOrderDocumentMetadata(input.rawNotes);
  const headers: string[] = [];

  const pkg = Number(input.packagingCharge);
  const validPkg = Number.isFinite(pkg) && pkg > 0 ? round2(pkg) : 0;
  if (validPkg > 0) {
    headers.push(`[Packaging: ${validPkg.toFixed(2)}]`);
  }

  const sanitizedSources: Record<string, StockDeductionSource> = {};
  if (input.stockSources) {
    for (const [k, v] of Object.entries(input.stockSources)) {
      if (v === "ready_made" || v === "bulk") {
        sanitizedSources[k] = v;
      }
    }
  }
  if (Object.keys(sanitizedSources).length > 0) {
    headers.push(`[StockSource: ${JSON.stringify(sanitizedSources)}]`);
  }

  const sanitizedLinePkg: Record<string, number> = {};
  if (input.linePackagingTotals) {
    for (const [k, v] of Object.entries(input.linePackagingTotals)) {
      const num = Number(v);
      if (Number.isFinite(num) && num > 0) {
        sanitizedLinePkg[k] = round2(num);
      }
    }
  }
  if (Object.keys(sanitizedLinePkg).length > 0) {
    headers.push(`[LinePkg: ${JSON.stringify(sanitizedLinePkg)}]`);
  }

  const rawSyncedDate =
    typeof input.syncedInvoiceDate === "string" ? input.syncedInvoiceDate.trim() : "";
  if (ISO_YMD_RE.test(rawSyncedDate)) {
    headers.push(`[SyncedDate: ${rawSyncedDate}]`);
  }

  if (headers.length === 0) {
    return cleanNotes || null;
  }

  return cleanNotes ? `${headers.join("\n")}\n${cleanNotes}` : headers.join("\n");
}

/**
 * Encodes a positive general packaging charge as a clean header tag in notes
 * without losing user notes, existing metadata, or duplicating headers.
 */
export function formatNotesWithPackaging(
  packagingCharge: number,
  rawNotes: string | null | undefined
): string | null {
  const { stockSources, linePackagingTotals, syncedInvoiceDate, cleanNotes } =
    parseOrderDocumentMetadata(rawNotes);
  return formatDocumentNotes({
    packagingCharge,
    stockSources,
    linePackagingTotals,
    syncedInvoiceDate,
    rawNotes: cleanNotes,
  });
}

/**
 * Resolves the effective YYYY-MM-DD calendar date for an invoice across
 * Dashboard, Reports, Invoices, Bill PDF, and Customer Ledger.
 * Honors an order's `[SyncedDate: YYYY-MM-DD]` when the order date was updated
 * after billing so finalized bills stay aligned even before SQL date triggers run.
 */
export function resolveEffectiveInvoiceDate(input: {
  invoice_date?: string | null;
  created_at?: string | null;
  notes?: string | null;
  orders?: { notes?: string | null; created_at?: string | null } | null;
}): string {
  const orderSynced = parseOrderDocumentMetadata(input.orders?.notes).syncedInvoiceDate;
  if (orderSynced && ISO_YMD_RE.test(orderSynced)) {
    return orderSynced;
  }
  const ownSynced = parseOrderDocumentMetadata(input.notes).syncedInvoiceDate;
  if (ownSynced && ISO_YMD_RE.test(ownSynced)) {
    return ownSynced;
  }
  const rawInvDate = typeof input.invoice_date === "string" ? input.invoice_date.trim().slice(0, 10) : "";
  if (ISO_YMD_RE.test(rawInvDate)) {
    return rawInvDate;
  }
  return toIstYMD(input.created_at || new Date());
}

/**
 * Shifts a YYYY-MM-DD due date by the calendar delta between the stored
 * `invoice_date` and the resolved `effectiveInvoiceDate`.
 */
export function resolveShiftedDueDate(
  rawDueDate: string | null | undefined,
  rawInvoiceDate: string | null | undefined,
  effectiveInvoiceDate: string
): string | null {
  const due = typeof rawDueDate === "string" ? rawDueDate.trim().slice(0, 10) : "";
  if (!ISO_YMD_RE.test(due)) return null;

  const inv = typeof rawInvoiceDate === "string" ? rawInvoiceDate.trim().slice(0, 10) : "";
  if (!ISO_YMD_RE.test(inv) || !ISO_YMD_RE.test(effectiveInvoiceDate) || inv === effectiveInvoiceDate) {
    return due;
  }

  const [sy, sm, sd] = inv.split("-").map(Number);
  const [ey, em, ed] = effectiveInvoiceDate.split("-").map(Number);
  const deltaMs = Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd);
  const [dy, dm, dd] = due.split("-").map(Number);
  const shifted = new Date(Date.UTC(dy, dm - 1, dd) + deltaMs);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Resolves a payment's effective YYYY-MM-DD date when its linked invoice was
 * settled on the original `invoice_date` and later shifted via `[SyncedDate]`.
 */
export function resolveEffectivePaymentDate(input: {
  payment_date?: string | null;
  created_at?: string | null;
  payment_allocations?: Array<{
    invoices?: {
      invoice_date?: string | null;
      notes?: string | null;
      orders?: { notes?: string | null } | null;
    } | null;
  }> | null;
}): string {
  const rawPay = typeof input.payment_date === "string" ? input.payment_date.trim().slice(0, 10) : "";
  const basePay = ISO_YMD_RE.test(rawPay) ? rawPay : toIstYMD(input.created_at || new Date());

  for (const alloc of input.payment_allocations || []) {
    const inv = alloc?.invoices;
    if (!inv) continue;
    const rawInvDate =
      typeof inv.invoice_date === "string" ? inv.invoice_date.trim().slice(0, 10) : "";
    const synced =
      parseOrderDocumentMetadata(inv.orders?.notes).syncedInvoiceDate ||
      parseOrderDocumentMetadata(inv.notes).syncedInvoiceDate;
    if (synced && ISO_YMD_RE.test(synced) && rawInvDate && basePay === rawInvDate) {
      return synced;
    }
  }

  return basePay;
}

/**
 * Computes an order's complete total by adding line subtotals and any order-level
 * general packaging charge recorded in `notes`.
 */
export function computeOrderTotalWithPackaging(
  items: Array<{
    quantity?: number | string | null;
    unit_price?: number | string | null;
    discount_percent?: number | string | null;
  }> | null | undefined,
  rawNotes: string | null | undefined
): {
  productsSubtotal: number;
  packagingCharge: number;
  totalAmount: number;
  cleanNotes: string | undefined;
} {
  const productsSubtotal = round2(
    (items || []).reduce((sum, it) => {
      const qty = Number(it.quantity) || 0;
      const price = Number(it.unit_price) || 0;
      const disc = Number(it.discount_percent) || 0;
      return sum + qty * price * (1 - disc / 100);
    }, 0)
  );
  const { packagingCharge, cleanNotes } = parsePackagingChargeAndNotes(rawNotes);
  return {
    productsSubtotal,
    packagingCharge,
    totalAmount: round2(productsSubtotal + packagingCharge),
    cleanNotes,
  };
}

export interface InvoiceTotalsWithPackaging extends InvoiceCalculationResult {
  productsSubtotal: number;
  packagingCharge: number;
}

/**
 * Adds a one-time general packaging charge onto item-level invoice calculation
 * results using integer-paise arithmetic and optional nearest-rupee round-off.
 */
export function applyPackagingChargeToInvoiceTotals(
  itemTotals: InvoiceCalculationResult,
  packagingCharge: number,
  roundOffEnabled = true
): InvoiceTotalsWithPackaging {
  const validPkg =
    Number.isFinite(packagingCharge) && packagingCharge > 0 ? round2(packagingCharge) : 0;

  if (validPkg <= 0) {
    return {
      ...itemTotals,
      productsSubtotal: itemTotals.subtotal,
      packagingCharge: 0,
    };
  }

  const productsSubtotalPaise = rupeesToPaise(itemTotals.subtotal);
  const pkgPaise = rupeesToPaise(validPkg);
  const combinedSubtotalPaise = productsSubtotalPaise + pkgPaise;
  const taxPaise = rupeesToPaise(itemTotals.taxTotal);
  const rawTotalPaise = combinedSubtotalPaise + taxPaise;

  let roundOffPaise = 0;
  let grandTotalPaise = rawTotalPaise;
  if (roundOffEnabled) {
    const roundedRupees = Math.round(rawTotalPaise / 100);
    grandTotalPaise = roundedRupees * 100;
    roundOffPaise = grandTotalPaise - rawTotalPaise;
  }

  return {
    ...itemTotals,
    productsSubtotal: paiseToRupees(productsSubtotalPaise),
    packagingCharge: paiseToRupees(pkgPaise),
    subtotal: paiseToRupees(combinedSubtotalPaise),
    rawTotal: paiseToRupees(rawTotalPaise),
    roundOff: paiseToRupees(roundOffPaise),
    grandTotal: paiseToRupees(grandTotalPaise),
  };
}

/**
 * Resolves active row packaging and recalculated Unit Selling Price for Retailer/Reseller lines.
 * Wholesaler lines and `loose` lines always contribute 0 extra packaging.
 */
export function recalculateLinePriceForPackaging(input: {
  baseUnitPrice: number;
  quantity: number;
  packagingMode: LinePackagingMode;
  linePackagingTotal: number | "";
  customerCategory: CustomerCategory;
}): {
  activePackagingTotal: number;
  unitPrice: number;
} {
  if (
    !supportsGeneralPackaging(input.customerCategory) ||
    input.packagingMode === "loose"
  ) {
    return {
      activePackagingTotal: 0,
      unitPrice: round2(Number(input.baseUnitPrice) || 0),
    };
  }
  const rawPkg = Number(input.linePackagingTotal);
  const activePackagingTotal =
    Number.isFinite(rawPkg) && rawPkg > 0 ? round2(rawPkg) : 0;
  return {
    activePackagingTotal,
    unitPrice: computeUnitPriceWithLinePackaging(
      input.baseUnitPrice,
      input.quantity,
      activePackagingTotal
    ),
  };
}

/**
 * Back-computes the underlying loose base unit price when a user manually overrides Price/Pack
 * on a row that currently includes per-row pass-through packaging.
 */
export function deriveBaseUnitPriceFromOverride(input: {
  enteredUnitPrice: number;
  quantity: number;
  packagingMode: LinePackagingMode;
  linePackagingTotal: number | "";
  customerCategory: CustomerCategory;
}): number {
  const entered = Number(input.enteredUnitPrice) || 0;
  const qty = Number(input.quantity) || 0;
  if (
    !supportsGeneralPackaging(input.customerCategory) ||
    input.packagingMode === "loose" ||
    qty <= 0
  ) {
    return round2(Math.max(0, entered));
  }
  const rawPkg = Number(input.linePackagingTotal);
  if (!Number.isFinite(rawPkg) || rawPkg <= 0) {
    return round2(Math.max(0, entered));
  }
  return round2(Math.max(0, entered - rawPkg / qty));
}

/**
 * Reconstructs `packagingMode`, `linePackagingTotal`, and `baseUnitPrice` when loading an
 * existing Order into the Invoice creation screen.
 */
export function resolveLoadedLinePackaging(input: {
  linePackagingTotals: Record<string, number> | null | undefined;
  itemId: string;
  index: number;
  variantId: string;
  resolvedStockSource: StockDeductionSource;
  savedUnitPrice: number;
  quantity: number;
  customerCategory: CustomerCategory;
  canUseBulk: boolean;
}): {
  packagingMode: LinePackagingMode;
  linePackagingTotal: number | "";
  baseUnitPrice: number;
  unitPrice: number;
} {
  const savedPrice = round2(Number(input.savedUnitPrice) || 0);
  const qty = Number(input.quantity) || 0;
  if (!supportsGeneralPackaging(input.customerCategory) || !input.canUseBulk) {
    return {
      packagingMode: "loose",
      linePackagingTotal: "",
      baseUnitPrice: savedPrice,
      unitPrice: savedPrice,
    };
  }
  const pkg = resolveLinePackagingTotal(
    input.linePackagingTotals,
    input.itemId,
    input.index,
    input.variantId
  );
  const packagingMode: LinePackagingMode =
    input.resolvedStockSource === "ready_made"
      ? "ready_made"
      : pkg > 0
      ? "fresh_bulk"
      : "loose";
  const baseUnitPrice =
    pkg > 0 && qty > 0 ? round2(Math.max(0, savedPrice - pkg / qty)) : savedPrice;
  return {
    packagingMode,
    linePackagingTotal: pkg > 0 ? pkg : "",
    baseUnitPrice,
    unitPrice: savedPrice,
  };
}
