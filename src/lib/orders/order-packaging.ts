import type { CustomerCategory } from "@/lib/customers/customer-category";
import { supportsGeneralPackaging } from "@/lib/products/variant-category";
import {
  type InvoiceCalculationResult,
  paiseToRupees,
  round2,
  rupeesToPaise,
} from "@/lib/calculations/money";

export type StockDeductionSource = "auto" | "ready_made" | "bulk";

const PACKAGING_NOTES_PREFIX_RE =
  /^\[Packaging:\s*([0-9]+(?:\.[0-9]+)?)\](?:\r?\n([\s\S]*))?$/i;
const STOCK_SOURCE_NOTES_PREFIX_RE =
  /^\[StockSource:\s*(\{[^\n\r]*\})\](?:\r?\n([\s\S]*))?$/i;

/**
 * Computes the single general packaging charge for an order or invoice.
 * Applies only to Retailer & Reseller customers when packaging is taken;
 * Wholesalers already have packaging included in package prices.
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
 * Parses leading `[Packaging: ...]` and `[StockSource: ...]` metadata headers
 * from order/invoice notes while preserving clean user-facing text.
 */
export function parseOrderDocumentMetadata(rawNotes: string | null | undefined): {
  packagingCharge: number;
  stockSources: Record<string, StockDeductionSource>;
  cleanNotes: string | undefined;
} {
  let remaining = typeof rawNotes === "string" ? rawNotes.trim() : "";
  let packagingCharge = 0;
  const stockSources: Record<string, StockDeductionSource> = {};

  for (let i = 0; i < 4 && remaining; i++) {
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

    break;
  }

  return {
    packagingCharge,
    stockSources,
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
 * Encodes optional general packaging charge and explicit per-line stock sources
 * in clean metadata headers without exposing internal tags to users.
 */
export function formatDocumentNotes(input: {
  packagingCharge?: number;
  stockSources?: Record<string, StockDeductionSource>;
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

  if (headers.length === 0) {
    return cleanNotes || null;
  }

  return cleanNotes ? `${headers.join("\n")}\n${cleanNotes}` : headers.join("\n");
}

/**
 * Encodes a positive general packaging charge as a clean header tag in notes
 * without losing user notes, existing stock-source metadata, or duplicating headers.
 */
export function formatNotesWithPackaging(
  packagingCharge: number,
  rawNotes: string | null | undefined
): string | null {
  const { stockSources, cleanNotes } = parseOrderDocumentMetadata(rawNotes);
  return formatDocumentNotes({
    packagingCharge,
    stockSources,
    rawNotes: cleanNotes,
  });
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
