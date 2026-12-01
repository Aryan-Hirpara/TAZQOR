export const CUSTOMER_CATEGORIES = ["wholesaler", "retailer", "reseller"] as const;
export type CustomerCategory = (typeof CUSTOMER_CATEGORIES)[number];

export interface CustomerCategoryMeta {
  value: CustomerCategory;
  label: string;
  shortLabel: string;
  packagingTag: string;
  description: string;
  orderHint: string;
}

export const CUSTOMER_CATEGORY_META: Record<CustomerCategory, CustomerCategoryMeta> = {
  wholesaler: {
    value: "wholesaler",
    label: "Wholesaler",
    shortLabel: "Wholesaler",
    packagingTag: "With Packaging (WP)",
    description: "Bulk firms, traders & commercial stores",
    orderHint: "Wholesaler account • With Packaging (WP) pricing",
  },
  retailer: {
    value: "retailer",
    label: "Retailer",
    shortLabel: "Retailer",
    packagingTag: "Without Packaging (WOP)",
    description: "Individual, walk-in & direct refill buyers",
    orderHint: "Retailer / Individual • Without Packaging (WOP) pricing",
  },
  reseller: {
    value: "reseller",
    label: "Reseller",
    shortLabel: "Reseller",
    packagingTag: "Without Packaging (WOP)",
    description: "Resellers & local distribution partners",
    orderHint: "Reseller account • Without Packaging (WOP) pricing",
  },
};

const CATEGORY_NOTES_PREFIX_RE =
  /^\[Category:\s*(wholesaler|retailer|reseller)\](?:\r?\n([\s\S]*))?$/i;

export function isCustomerCategory(value: unknown): value is CustomerCategory {
  return (
    typeof value === "string" &&
    (CUSTOMER_CATEGORIES as readonly string[]).includes(value.toLowerCase())
  );
}

/**
 * Resolves the canonical customer category ('wholesaler' | 'retailer' | 'reseller')
 * from the DB type column or fallback notes prefix, stripping internal tags from notes.
 * Legacy enum values ('other', 'grocery', 'hotel', etc.) map cleanly to 'retailer'.
 */
export function parseCustomerTypeAndNotes(
  rawType: string | null | undefined,
  rawNotes: string | null | undefined
): { category: CustomerCategory; cleanNotes: string | undefined } {
  const rawNoteStr = typeof rawNotes === "string" ? rawNotes : "";
  const prefixMatch = rawNoteStr.match(CATEGORY_NOTES_PREFIX_RE);
  const tagCategory = prefixMatch ? prefixMatch[1].toLowerCase() : null;
  const cleanNotesStr = prefixMatch ? (prefixMatch[2] || "").trim() : rawNoteStr.trim();

  const normalizedType = typeof rawType === "string" ? rawType.trim().toLowerCase() : "";

  let category: CustomerCategory = "retailer";
  if (isCustomerCategory(normalizedType)) {
    category = normalizedType;
  } else if (isCustomerCategory(tagCategory)) {
    category = tagCategory;
  }

  return {
    category,
    cleanNotes: cleanNotesStr || undefined,
  };
}

/**
 * Encodes the customer category in notes when the remote PostgreSQL `customer_type` enum
 * has not yet added 'wholesaler' / 'retailer' / 'reseller'.
 */
export function formatCustomerNotesFallback(
  category: CustomerCategory,
  notes: string | null | undefined
): string {
  const clean = (notes || "").trim();
  const tag = `[Category: ${category}]`;
  return clean ? `${tag}\n${clean}` : tag;
}

export function isInvalidCustomerTypeEnumError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "22P02") return true;
  const msg = (error.message || "").toLowerCase();
  return msg.includes("customer_type") && msg.includes("invalid input value for enum");
}

export function getCustomerCategoryMeta(category: string | null | undefined): CustomerCategoryMeta {
  const key = typeof category === "string" ? category.toLowerCase() : "";
  if (isCustomerCategory(key)) {
    return CUSTOMER_CATEGORY_META[key];
  }
  return CUSTOMER_CATEGORY_META.retailer;
}

export function getCustomerSecondaryLine(customer: {
  type: CustomerCategory;
  name: string;
  raw_shop_name?: string;
  shop_name?: string;
  customer_code?: string;
}): string {
  const explicitFirm =
    (customer.raw_shop_name || "").trim() ||
    (customer.shop_name &&
    customer.shop_name.trim().toLowerCase() !== customer.name.trim().toLowerCase()
      ? customer.shop_name.trim()
      : "");

  if (customer.type === "wholesaler") {
    return explicitFirm || "Wholesaler Firm";
  }
  if (customer.type === "reseller") {
    return explicitFirm || "Independent Reseller";
  }
  return "Individual / Direct Retailer";
}
