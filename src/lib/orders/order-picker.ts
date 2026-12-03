import { CUSTOMER_CATEGORY_META } from "@/lib/customers/customer-category";
import type { Customer } from "@/lib/services/customers";
import {
  type CategoryVariantLike,
  computeStockAvailabilityBySource,
  formatVariantPackDisplay,
  resolveVariantPackagingType,
} from "@/lib/products/variant-category";

export type SearchableCustomerOption = Pick<
  Customer,
  | "id"
  | "name"
  | "shop_name"
  | "raw_shop_name"
  | "contact_person"
  | "phone"
  | "whatsapp"
  | "type"
  | "city"
  | "customer_code"
>;

export interface SearchableVariantOption extends CategoryVariantLike {
  variant_id: string;
  prod_name: string;
  pack: string;
}

/**
 * Formats the display label for a customer across dropdowns and comboboxes.
 */
export function formatCustomerOptionLabel(
  c: Pick<Customer, "name" | "raw_shop_name">
): string {
  const firm = (c.raw_shop_name || "").trim();
  if (firm && firm.toLowerCase() !== c.name.trim().toLowerCase()) {
    return `${firm} (${c.name})`;
  }
  return c.name;
}

/**
 * Filters and ranks customers by multi-token query across name, shop/firm name,
 * phone, WhatsApp, city, customer code, and category, preserving recent-first order on ties.
 */
export function filterCustomersByQuery<T extends SearchableCustomerOption>(
  customers: T[],
  query: string
): T[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return customers;

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return customers;

  const scored: { customer: T; rank: number; index: number }[] = [];

  customers.forEach((customer, index) => {
    const firm = (customer.raw_shop_name || customer.shop_name || "").toLowerCase();
    const name = (customer.name || "").toLowerCase();
    const contact = (customer.contact_person || "").toLowerCase();
    const phone = (customer.phone || "").toLowerCase();
    const whatsapp = (customer.whatsapp || "").toLowerCase();
    const city = (customer.city || "").toLowerCase();
    const code = (customer.customer_code || "").toLowerCase();
    const categoryLabel = (
      CUSTOMER_CATEGORY_META[customer.type]?.label || customer.type || ""
    ).toLowerCase();

    const searchable = [firm, name, contact, phone, whatsapp, city, code, categoryLabel]
      .filter(Boolean)
      .join(" ");

    const matchesAll = tokens.every((tok) => searchable.includes(tok));
    if (!matchesAll) return;

    let rank = 2;
    if (
      name.startsWith(trimmed) ||
      firm.startsWith(trimmed) ||
      code === trimmed ||
      phone.startsWith(trimmed)
    ) {
      rank = 0;
    } else if (name.includes(trimmed) || firm.includes(trimmed)) {
      rank = 1;
    }

    scored.push({ customer, rank, index });
  });

  scored.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return scored.map((entry) => entry.customer);
}

/**
 * Formats a concise human-readable product variant label for inputs and summary rows.
 */
export function formatVariantSearchLabel(
  variant: Pick<
    SearchableVariantOption,
    "prod_name" | "pack" | "pack_size" | "name" | "sku" | "packaging_type" | "is_combo"
  >
): string {
  return `${variant.prod_name} — ${formatVariantPackDisplay(variant)}`;
}

/**
 * Filters and ranks catalog variants by multi-token search across product name,
 * pack size, SKU, packaging type ("pouch"/"bottle"), and combo flag.
 */
export function filterVariantsByQuery<T extends SearchableVariantOption>(
  variants: T[],
  query: string
): T[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return variants;

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return variants;

  const scored: { variant: T; rank: number; index: number }[] = [];

  variants.forEach((variant, index) => {
    const prodName = (variant.prod_name || "").toLowerCase();
    const pack = (variant.pack || variant.pack_size || variant.name || "").toLowerCase();
    const packDisplay = formatVariantPackDisplay(variant).toLowerCase();
    const sku = (variant.sku || "").toLowerCase();
    const pkgType = resolveVariantPackagingType(variant) || "";
    const comboTag = variant.is_combo ? "combo" : "";

    const searchable = [prodName, pack, packDisplay, sku, pkgType, comboTag]
      .filter(Boolean)
      .join(" ");

    if (!tokens.every((tok) => searchable.includes(tok))) return;

    let rank = 2;
    if (prodName.startsWith(trimmed) || sku === trimmed || sku.startsWith(trimmed)) {
      rank = 0;
    } else if (prodName.includes(trimmed) || pack.includes(trimmed)) {
      rank = 1;
    }

    scored.push({ variant, rank, index });
  });

  scored.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return scored.map((entry) => entry.variant);
}

export interface VariantStockSummary {
  totalAvailableUnits: number;
  readyMadeStock: number;
  convertibleFromBulk: number;
  bulkLiters: number;
  label: string;
  tone: "ok" | "empty";
}

/**
 * Summarizes ready-made and bulk-convertible stock for product picker rows.
 */
export function getVariantStockSummary<T extends CategoryVariantLike>(
  variant: T,
  allCatalogVariants: T[]
): VariantStockSummary {
  const avail = computeStockAvailabilityBySource(variant, allCatalogVariants);
  const ready = Math.max(0, Number(avail.readyMadeStock) || 0);
  const bulkUnits = variant.is_combo ? 0 : Math.max(0, Number(avail.convertibleFromBulk) || 0);
  const totalAvailableUnits = ready + bulkUnits;

  let label: string;
  if (variant.is_combo) {
    label = ready > 0 ? `${ready} combo ready` : "Out of stock";
  } else if (ready > 0 && bulkUnits > 0) {
    label = `${ready} ready · ${bulkUnits} bulk (${avail.bulkLiters}L)`;
  } else if (ready > 0) {
    label = `${ready} ready in stock`;
  } else if (bulkUnits > 0) {
    label = `${bulkUnits} from bulk (${avail.bulkLiters}L)`;
  } else {
    label = "Out of stock";
  }

  return {
    totalAvailableUnits,
    readyMadeStock: ready,
    convertibleFromBulk: bulkUnits,
    bulkLiters: avail.bulkLiters,
    label,
    tone: totalAvailableUnits > 0 ? "ok" : "empty",
  };
}
