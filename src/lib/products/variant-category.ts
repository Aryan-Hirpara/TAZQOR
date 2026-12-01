import type { CustomerCategory } from "@/lib/customers/customer-category";

export interface CategoryVariantLike {
  id: string;
  product_id: string;
  name: string;
  pack_size: string;
  sku: string;
  cost_price: number;
  selling_price: number;
  wholesale_price?: number;
  reseller_price?: number;
  current_stock: number;
  is_combo?: boolean;
}

export type VariantTargetCategory = CustomerCategory | "universal";

export function isBulkLiquidVariant(v: Pick<CategoryVariantLike, "sku" | "name">): boolean {
  const skuUpper = (v.sku || "").trim().toUpperCase();
  const nameLower = (v.name || "").trim().toLowerCase();
  return skuUpper.endsWith("-BULK-LOOSE") || nameLower.includes("(bulk liquid)");
}

export function isInternalStockVariant(v: Pick<CategoryVariantLike, "sku" | "name">): boolean {
  const skuUpper = (v.sku || "").trim().toUpperCase();
  const nameLower = (v.name || "").trim().toLowerCase();
  return (
    isBulkLiquidVariant(v) ||
    skuUpper.includes("-STK-") ||
    nameLower.includes("(pre-packed stock)")
  );
}

export function getVariantCategory(
  v: Pick<CategoryVariantLike, "sku" | "name">
): VariantTargetCategory {
  const skuUpper = (v.sku || "").trim().toUpperCase();
  const nameLower = (v.name || "").trim().toLowerCase();

  if (skuUpper.includes("-WS-") || nameLower.includes("(wholesale")) {
    return "wholesaler";
  }
  if (skuUpper.includes("-RET-") || nameLower.includes("(retail")) {
    return "retailer";
  }
  if (skuUpper.includes("-RSL-") || nameLower.includes("(reseller")) {
    return "reseller";
  }
  return "universal";
}

export function normalizePackSizeKey(packSize: string | null | undefined): string {
  const raw = (packSize || "").trim().toLowerCase();
  if (!raw) return "";

  const m = raw.match(
    /(\d+(?:\.\d+)?)\s*(ml|l|ltr|litre|litres|liter|liters|kg|gm|gms|g|pcs|pc|pack|pk|units|unit)\b/i
  );
  if (m) {
    const num = m[1].replace(/\.0+$/, "");
    const u = m[2].toLowerCase();
    if (u === "ml") return `${num}ml`;
    if (["l", "ltr", "litre", "litres", "liter", "liters"].includes(u)) return `${num}l`;
    if (u === "kg") return `${num}kg`;
    if (["g", "gm", "gms"].includes(u)) return `${num}g`;
    if (["pc", "pcs", "pack", "pk", "unit", "units"].includes(u)) return `${num}p`;
  }

  return raw.replace(/[^a-z0-9]/g, "");
}

export function parsePackLiters(
  packSize: string | null | undefined,
  options?: { isCombo?: boolean }
): number | null {
  if (options?.isCombo) return null;
  const raw = (packSize || "").trim().toLowerCase();
  if (!raw || raw.includes("items") || raw.includes("combo")) return null;

  const m = raw.match(
    /(\d+(?:\.\d+)?)\s*(ml|l|ltr|litre|litres|liter|liters|kg|gm|gms|g)\b/i
  );
  if (!m) return null;

  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return null;

  const unit = m[2].toLowerCase();
  if (unit === "ml" || unit === "g" || unit === "gm" || unit === "gms") {
    return val / 1000;
  }
  return val;
}

export function filterVariantsForCustomerCategory<T extends CategoryVariantLike>(
  variants: T[],
  customerCategory: CustomerCategory
): T[] {
  return variants.filter((v) => {
    if (isInternalStockVariant(v)) return false;
    const cat = getVariantCategory(v);
    return cat === customerCategory || cat === "universal";
  });
}

export function getCategoryVariantSellingPrice(
  variant: Pick<
    CategoryVariantLike,
    "sku" | "name" | "selling_price" | "wholesale_price" | "reseller_price"
  >,
  customerCategory: CustomerCategory
): number {
  const cat = getVariantCategory(variant);
  if (cat === customerCategory) {
    return Number(variant.selling_price) || 0;
  }
  if (
    customerCategory === "wholesaler" &&
    variant.wholesale_price !== undefined &&
    variant.wholesale_price > 0
  ) {
    return Number(variant.wholesale_price);
  }
  if (
    customerCategory === "reseller" &&
    variant.reseller_price !== undefined &&
    variant.reseller_price > 0
  ) {
    return Number(variant.reseller_price);
  }
  return Number(variant.selling_price) || 0;
}

export interface EffectiveStockInfo {
  availableUnits: number;
  ownStock: number;
  siblingPackStock: number;
  bulkLiters: number;
  convertibleFromBulk: number;
  packLiters: number | null;
}

export function computeEffectiveVariantStock<T extends CategoryVariantLike>(
  target: T,
  allCatalogVariants: T[]
): EffectiveStockInfo {
  const ownStock = Math.max(0, Number(target.current_stock) || 0);
  const packLiters = parsePackLiters(target.pack_size || target.name, {
    isCombo: target.is_combo,
  });

  if (target.is_combo) {
    return {
      availableUnits: ownStock,
      ownStock,
      siblingPackStock: 0,
      bulkLiters: 0,
      convertibleFromBulk: 0,
      packLiters: null,
    };
  }

  const targetPackKey = normalizePackSizeKey(target.pack_size || target.name);
  let siblingPackStock = 0;
  let bulkLiters = 0;

  for (const v of allCatalogVariants) {
    if (v.product_id !== target.product_id || v.id === target.id) continue;
    const vStock = Math.max(0, Number(v.current_stock) || 0);
    if (vStock <= 0) continue;

    if (isBulkLiquidVariant(v)) {
      bulkLiters += vStock;
      continue;
    }

    const sibPackKey = normalizePackSizeKey(v.pack_size || v.name);
    if (targetPackKey && sibPackKey === targetPackKey) {
      siblingPackStock += vStock;
    }
  }

  const convertibleFromBulk =
    packLiters && packLiters > 0 && bulkLiters > 0
      ? Math.floor((bulkLiters + 1e-6) / packLiters)
      : 0;

  return {
    availableUnits: ownStock + siblingPackStock + convertibleFromBulk,
    ownStock,
    siblingPackStock,
    bulkLiters,
    convertibleFromBulk,
    packLiters,
  };
}

export function findMatchingVariantForCategory<T extends CategoryVariantLike>(
  currentVariant: T | undefined,
  allCatalogVariants: T[],
  targetCategory: CustomerCategory
): T | undefined {
  const eligible = filterVariantsForCustomerCategory(allCatalogVariants, targetCategory);
  if (eligible.length === 0) return undefined;
  if (!currentVariant) return eligible[0];

  const exactIdMatch = eligible.find((v) => v.id === currentVariant.id);
  if (exactIdMatch) return exactIdMatch;

  const targetKey = normalizePackSizeKey(currentVariant.pack_size || currentVariant.name);
  const sameProdSameSize = eligible.find(
    (v) =>
      v.product_id === currentVariant.product_id &&
      normalizePackSizeKey(v.pack_size || v.name) === targetKey
  );
  if (sameProdSameSize) return sameProdSameSize;

  const sameProd = eligible.find((v) => v.product_id === currentVariant.product_id);
  if (sameProd) return sameProd;

  return undefined;
}

/**
 * Computes effective per-pack unit price for an order or invoice line.
 * Retailers default to Without Packaging (WOP) list price, unless they take
 * packaging — in which case the manually entered packaging price per pack is added.
 */
export function computeCategoryEffectiveUnitPrice(input: {
  baseUnitPrice: number;
  category: CustomerCategory;
  takePackaging?: boolean;
  packagingPricePerPack?: number;
}): number {
  const base = Math.max(0, Number(input.baseUnitPrice) || 0);
  if (input.category !== "retailer" || !input.takePackaging) {
    return Number(base.toFixed(2));
  }
  const pkg = Math.max(0, Number(input.packagingPricePerPack) || 0);
  return Number((base + pkg).toFixed(2));
}
