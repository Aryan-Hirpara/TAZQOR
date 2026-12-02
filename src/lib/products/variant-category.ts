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
  reseller_price?: number;
  current_stock: number;
  is_combo?: boolean;
  packaging_type?: PrePackedPackagingType | null;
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
