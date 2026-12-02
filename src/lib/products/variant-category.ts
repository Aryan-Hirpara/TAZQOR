import type { CustomerCategory } from "@/lib/customers/customer-category";
import type { PrePackedPackagingType } from "@/lib/products/tier-pricing";

export interface CategoryVariantLike {
  id: string;
  product_id: string;
  name: string;
  pack_size: string;
  sku: string;
  cost_price: number;
  selling_price: number;
  wholesale_price?: number;
  wholesale_cost?: number;
  retail_price?: number;
  retail_cost?: number;
  reseller_price?: number;
  reseller_cost?: number;
  current_stock: number;
  is_combo?: boolean;
  packaging_type?: PrePackedPackagingType | null;
  is_pre_packed?: boolean;
  has_batches?: boolean;
  bulk_liquid_liters?: number;
  bulk_liquid_cost?: number;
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
    /(?:^|-)STK(?:$|-)/.test(skuUpper) ||
    nameLower.includes("(pre-packed")
  );
}

/**
 * Resolves the physical packaging type ("pouch" | "bottle") for a variant
 * using explicit `packaging_type` / `pre_packed_meta` entries first, then SKU/name markers.
 */
export function resolveVariantPackagingType(
  v: {
    sku?: string | null;
    name?: string | null;
    pack_size?: string | null;
    packaging_type?: PrePackedPackagingType | null;
  },
  prePackedMeta?: Record<string, PrePackedPackagingType>
): PrePackedPackagingType | null {
  if (v.packaging_type === "pouch" || v.packaging_type === "bottle") {
    return v.packaging_type;
  }

  const skuUpper = (v.sku || "").trim().toUpperCase();
  if (skuUpper && prePackedMeta) {
    const direct = prePackedMeta[skuUpper];
    if (direct === "pouch" || direct === "bottle") return direct;
  }

  const combinedLower = `${v.sku || ""} ${v.name || ""} ${v.pack_size || ""}`.toLowerCase();
  if (/(?:^|-)PCH(?:$|-)/.test(skuUpper) || combinedLower.includes("pouch")) {
    return "pouch";
  }
  if (/(?:^|-)BTL(?:$|-)/.test(skuUpper) || combinedLower.includes("bottle")) {
    return "bottle";
  }

  return null;
}

/**
 * Returns true when two variants can physically share pre-packed inventory
 * (i.e. neither specifies conflicting Pouch vs Bottle packaging).
 */
export function arePackagingTypesCompatible(
  a: { sku?: string | null; name?: string | null; pack_size?: string | null; packaging_type?: PrePackedPackagingType | null },
  b: { sku?: string | null; name?: string | null; pack_size?: string | null; packaging_type?: PrePackedPackagingType | null },
  prePackedMeta?: Record<string, PrePackedPackagingType>
): boolean {
  const pkgA = resolveVariantPackagingType(a, prePackedMeta);
  const pkgB = resolveVariantPackagingType(b, prePackedMeta);
  if (pkgA && pkgB && pkgA !== pkgB) {
    return false;
  }
  return true;
}

/**
 * Formats a concise human-readable pack label including container type ("Pouch" / "Bottle")
 * for Order, Invoice, and Combo dropdown selectors.
 */
export function formatVariantPackDisplay(
  v: {
    pack_size?: string | null;
    name?: string | null;
    sku?: string | null;
    packaging_type?: PrePackedPackagingType | null;
    is_combo?: boolean;
  },
  prePackedMeta?: Record<string, PrePackedPackagingType>
): string {
  const base = (v.pack_size || v.name || "Standard").trim();
  if (v.is_combo) return base;
  const pkg = resolveVariantPackagingType(v, prePackedMeta);
  if (!pkg) return base;
  const pkgWord = pkg === "pouch" ? "Pouch" : "Bottle";
  if (base.toLowerCase().includes(pkg)) return base;
  return `${base} • ${pkgWord}`;
}

export function getVariantCategory(
  v: Pick<CategoryVariantLike, "sku" | "name">
): VariantTargetCategory {
  const skuUpper = (v.sku || "").trim().toUpperCase();
  const nameLower = (v.name || "").trim().toLowerCase();

  if (/(?:^|-)WS(?:$|-)/.test(skuUpper) || nameLower.includes("(wholesale")) {
    return "wholesaler";
  }
  if (/(?:^|-)RET(?:$|-)/.test(skuUpper) || nameLower.includes("(retail")) {
    return "retailer";
  }
  if (/(?:^|-)RSL(?:$|-)/.test(skuUpper) || nameLower.includes("(reseller")) {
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

export function hasConfiguredTierPricing(
  v: Pick<CategoryVariantLike, "wholesale_price" | "retail_price" | "reseller_price">
): boolean {
  return (
    v.wholesale_price !== undefined ||
    v.retail_price !== undefined ||
    v.reseller_price !== undefined
  );
}

export function isVariantAvailableForCategory(
  v: Pick<
    CategoryVariantLike,
    "sku" | "name" | "is_combo" | "wholesale_price" | "retail_price" | "reseller_price"
  >,
  customerCategory: CustomerCategory
): boolean {
  if (isInternalStockVariant(v)) return false;
  if (v.is_combo) return true;

  // Legacy customer-bound SKUs (-WS- / -RET- / -RSL-) match only their bound tier
  const cat = getVariantCategory(v);
  if (cat !== "universal") {
    return cat === customerCategory;
  }

  // Unified physical variants check tier availability from tier_pricing;
  // untagged legacy variants remain universal across all customer categories
  if (!hasConfiguredTierPricing(v)) {
    return true;
  }

  if (customerCategory === "wholesaler") return v.wholesale_price !== undefined;
  if (customerCategory === "retailer") return v.retail_price !== undefined;
  if (customerCategory === "reseller") return v.reseller_price !== undefined;
  return false;
}

export function filterVariantsForCustomerCategory<T extends CategoryVariantLike>(
  variants: T[],
  customerCategory: CustomerCategory
): T[] {
  return variants.filter((v) => isVariantAvailableForCategory(v, customerCategory));
}

export function getCategoryVariantSellingPrice(
  variant: Pick<
    CategoryVariantLike,
    "sku" | "name" | "selling_price" | "wholesale_price" | "retail_price" | "reseller_price"
  >,
  customerCategory: CustomerCategory
): number {
  const cat = getVariantCategory(variant);
  if (cat === customerCategory) {
    return Number(variant.selling_price) || 0;
  }
  if (customerCategory === "wholesaler" && variant.wholesale_price !== undefined) {
    return Number(variant.wholesale_price) || 0;
  }
  if (customerCategory === "retailer" && variant.retail_price !== undefined) {
    return Number(variant.retail_price) || 0;
  }
  if (customerCategory === "reseller" && variant.reseller_price !== undefined) {
    return Number(variant.reseller_price) || 0;
  }
  return Number(variant.selling_price) || 0;
}

export function getCategoryVariantCostPrice(
  variant: Pick<
    CategoryVariantLike,
    "sku" | "name" | "cost_price" | "wholesale_cost" | "retail_cost" | "reseller_cost"
  >,
  customerCategory: CustomerCategory
): number {
  const cat = getVariantCategory(variant);
  if (cat === customerCategory) {
    return Number(variant.cost_price) || 0;
  }
  if (customerCategory === "wholesaler" && variant.wholesale_cost !== undefined) {
    return Number(variant.wholesale_cost) || 0;
  }
  if (customerCategory === "retailer" && variant.retail_cost !== undefined) {
    return Number(variant.retail_cost) || 0;
  }
  if (customerCategory === "reseller" && variant.reseller_cost !== undefined) {
    return Number(variant.reseller_cost) || 0;
  }
  return Number(variant.cost_price) || 0;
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
    if (
      targetPackKey &&
      sibPackKey === targetPackKey &&
      arePackagingTypesCompatible(target, v)
    ) {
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
  const targetPkg = resolveVariantPackagingType(currentVariant);

  if (targetPkg) {
    const sameProdSameSizeAndPkg = eligible.find(
      (v) =>
        v.product_id === currentVariant.product_id &&
        normalizePackSizeKey(v.pack_size || v.name) === targetKey &&
        resolveVariantPackagingType(v) === targetPkg
    );
    if (sameProdSameSizeAndPkg) return sameProdSameSizeAndPkg;
  }

  const sameProdSameSize = eligible.find(
    (v) =>
      v.product_id === currentVariant.product_id &&
      normalizePackSizeKey(v.pack_size || v.name) === targetKey
  );
  if (sameProdSameSize) return sameProdSameSize;

  if (targetPkg) {
    const sameProdSamePkg = eligible.find(
      (v) =>
        v.product_id === currentVariant.product_id &&
        resolveVariantPackagingType(v) === targetPkg
    );
    if (sameProdSamePkg) return sameProdSamePkg;
  }

  const sameProd = eligible.find((v) => v.product_id === currentVariant.product_id);
  if (sameProd) return sameProd;

  return undefined;
}

/**
 * Only Retailers and Resellers buy at Without Packaging (WOP) base rates and
 * therefore support the optional order-level general packaging charge.
 * Wholesaler rates already include packaging.
 */
export function supportsGeneralPackaging(category: CustomerCategory): boolean {
  return category === "retailer" || category === "reseller";
}

/**
 * Returns true when a non-internal variant represents a physical packaged stock SKU
 * (e.g., ready-made pouch from Section 1, Bottle variant, combo pack, live stock > 0,
 * or variant with inventory batches) rather than a pure bulk/loose category price tier.
 */
export function isPhysicalReadyVariant(
  v: Pick<
    CategoryVariantLike,
    "sku" | "name" | "pack_size" | "is_combo" | "packaging_type" | "is_pre_packed" | "has_batches" | "current_stock"
  >
): boolean {
  if (isInternalStockVariant(v)) return false;
  if (v.is_combo) return true;
  if (resolveVariantPackagingType(v) === "bottle") return true;
  if (v.is_pre_packed || v.has_batches) return true;
  if ((Number(v.current_stock) || 0) > 0) return true;
  return false;
}

export interface StockAvailabilityBySource {
  readyMadeStock: number;
  bulkLiters: number;
  bulkCostPerLiter: number;
  bulkPackCost: number;
  convertibleFromBulk: number;
  packLiters: number | null;
  hasBulkTank: boolean;
  isPouchVariant: boolean;
  supportsReadyMadeToggle: boolean;
}

/**
 * Splits a variant's fulfillable stock into two explicit physical sources:
 * 1. Ready-Made packaged units in hand (own batch + compatible same-size siblings)
 * 2. Bulk Chemical Liquid tank capacity (-BULK-LOOSE) convertible into this pack size
 */
export function computeStockAvailabilityBySource<T extends CategoryVariantLike>(
  target: T,
  allCatalogVariants: T[]
): StockAvailabilityBySource {
  const eff = computeEffectiveVariantStock(target, allCatalogVariants);
  const readyMadeStock = eff.ownStock + eff.siblingPackStock;

  let hasBulkTank = false;
  let bulkCostPerLiter = Number(target.bulk_liquid_cost) || 0;
  for (const v of allCatalogVariants) {
    if (v.product_id !== target.product_id) continue;
    if (isBulkLiquidVariant(v)) {
      hasBulkTank = true;
      if (Number(v.cost_price) > 0) {
        bulkCostPerLiter = Number(v.cost_price);
      }
    }
  }
  if (!hasBulkTank && Number(target.bulk_liquid_liters) > 0) {
    hasBulkTank = true;
  }

  const isPouchVariant = resolveVariantPackagingType(target) === "pouch";
  const packLiters = eff.packLiters;
  const bulkPackCost =
    packLiters && packLiters > 0 && bulkCostPerLiter > 0
      ? Math.round(packLiters * bulkCostPerLiter * 100) / 100
      : 0;

  const supportsReadyMadeToggle = Boolean(
    !target.is_combo &&
      readyMadeStock > 0 &&
      packLiters !== null &&
      packLiters > 0 &&
      (hasBulkTank || isPouchVariant)
  );

  return {
    readyMadeStock,
    bulkLiters: eff.bulkLiters,
    bulkCostPerLiter,
    bulkPackCost,
    convertibleFromBulk: eff.convertibleFromBulk,
    packLiters,
    hasBulkTank,
    isPouchVariant,
    supportsReadyMadeToggle,
  };
}

/**
 * Determines the default stock deduction source ("ready_made" vs "bulk" vs "auto")
 * for a newly added or updated line item:
 * - Wholesaler defaults to "ready_made" when pre-packed stock exists (can uncheck for bulk)
 * - Retailer/Reseller always default to "bulk" (loose or custom manual packaging),
 *   allowing the user to check "ready_made" when handing over pre-packed stock
 * - Sizes with 0 ready-made stock always default to "bulk"
 * - Packaged-only Bottle items without Bulk Tank capability default to "ready_made"
 */
export function resolveDefaultLineStockSource<T extends CategoryVariantLike>(params: {
  variant: T | undefined;
  allCatalogVariants: T[];
  customerCategory: CustomerCategory;
}): "auto" | "ready_made" | "bulk" {
  const { variant, allCatalogVariants, customerCategory } = params;
  if (!variant || variant.is_combo) return "auto";

  const avail = computeStockAvailabilityBySource(variant, allCatalogVariants);
  const canUseBulk =
    avail.packLiters !== null &&
    avail.packLiters > 0 &&
    (avail.hasBulkTank || avail.isPouchVariant);

  if (!canUseBulk) {
    return "ready_made";
  }

  if (avail.readyMadeStock <= 0) {
    return "bulk";
  }

  if (!supportsGeneralPackaging(customerCategory)) {
    return "ready_made";
  }

  return "bulk";
}

/**
 * Computes available unit count & display cost strictly matching the chosen stock source.
 */
export function getLineStockAndCostForSource<T extends CategoryVariantLike>(params: {
  variant: T;
  allCatalogVariants: T[];
  customerCategory: CustomerCategory;
  stockSource?: "auto" | "ready_made" | "bulk";
}): {
  availableUnits: number;
  costPrice: number;
  avail: StockAvailabilityBySource;
} {
  const { variant, allCatalogVariants, customerCategory, stockSource = "auto" } = params;
  const avail = computeStockAvailabilityBySource(variant, allCatalogVariants);

  let availableUnits: number;
  if (variant.is_combo) {
    availableUnits = avail.readyMadeStock;
  } else if (stockSource === "ready_made") {
    availableUnits = avail.readyMadeStock;
  } else if (stockSource === "bulk") {
    availableUnits = avail.convertibleFromBulk;
  } else {
    availableUnits = avail.readyMadeStock + avail.convertibleFromBulk;
  }

  let costPrice = getCategoryVariantCostPrice(variant, customerCategory);
  if (stockSource === "ready_made") {
    const readyCost =
      Number(variant.cost_price) ||
      Number(variant.wholesale_cost) ||
      costPrice;
    costPrice = readyCost;
  } else if (stockSource === "bulk") {
    const nonPkgCost =
      variant.retail_cost ??
      variant.reseller_cost ??
      (avail.bulkPackCost > 0 ? avail.bulkPackCost : undefined) ??
      costPrice;
    costPrice = Number(nonPkgCost) || 0;
  }

  return { availableUnits, costPrice, avail };
}
