import type { CustomerCategory } from "@/lib/customers/customer-category";
import { supportsGeneralPackaging } from "@/lib/products/variant-category";
import {
  type InvoiceCalculationResult,
  paiseToRupees,
  round2,
  rupeesToPaise,
} from "@/lib/calculations/money";

const PACKAGING_NOTES_PREFIX_RE =
  /^\[Packaging:\s*([0-9]+(?:\.[0-9]+)?)\](?:\r?\n([\s\S]*))?$/i;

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
 * Parses an optional `[Packaging: amount]` metadata prefix from order/invoice notes,
 * returning both the numeric packaging charge and user-facing clean notes.
 */
export function parsePackagingChargeAndNotes(rawNotes: string | null | undefined): {
  packagingCharge: number;
  cleanNotes: string | undefined;
} {
  const rawStr = typeof rawNotes === "string" ? rawNotes.trim() : "";
  if (!rawStr) {
    return { packagingCharge: 0, cleanNotes: undefined };
  }

  const match = rawStr.match(PACKAGING_NOTES_PREFIX_RE);
  if (!match) {
    return { packagingCharge: 0, cleanNotes: rawStr || undefined };
  }

  const charge = Number(match[1]);
  const validCharge = Number.isFinite(charge) && charge > 0 ? round2(charge) : 0;
  const clean = (match[2] || "").trim();
  return {
    packagingCharge: validCharge,
    cleanNotes: clean || undefined,
  };
}

/**
 * Encodes a positive general packaging charge as a clean header tag in notes
 * without losing user notes or duplicating existing packaging headers.
 */
export function formatNotesWithPackaging(
  packagingCharge: number,
  rawNotes: string | null | undefined
): string | null {
  const { cleanNotes } = parsePackagingChargeAndNotes(rawNotes);
  const pkg = Number(packagingCharge);
  const validPkg = Number.isFinite(pkg) && pkg > 0 ? round2(pkg) : 0;

  if (validPkg <= 0) {
    return cleanNotes || null;
  }

  const header = `[Packaging: ${validPkg.toFixed(2)}]`;
  return cleanNotes ? `${header}\n${cleanNotes}` : header;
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
