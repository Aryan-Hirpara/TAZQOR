import { buildBaseProductSku, deriveCapacitySlug } from "@/lib/identifiers/codes";
import { ComboRecipeItem, parseComboRecipe } from "@/lib/products/combo-pack";
import {
  encodeTierPricing,
  parseTierPricing,
  type PrePackedPackagingType,
} from "@/lib/products/tier-pricing";
import {
  getVariantCategory,
  isBulkLiquidVariant,
  isInternalStockVariant,
  resolveVariantPackagingType,
} from "@/lib/products/variant-category";

export type EntryMode = "single" | "combo";

export interface PrePackedStockRow {
  id: string;
  variantId?: string;
  sku?: string;
  packagingType: PrePackedPackagingType;
  capacity: string;
  quantity: number | "";
  cost_price: number | "";
}

export interface CategoryPackageRow {
  id: string;
  variantId?: string;
  preserveUniversal?: boolean;
  originalName?: string;
  packagingType: PrePackedPackagingType;
  capacity: string;
  sku: string;
  skuManual?: boolean;
  cost_price: number | "";
  selling_price: number | "";
  tax_rate?: number;
}

export interface ComboSlotSelection {
  variantId: string;
  quantity: number;
}

export interface ProductEditorSourceVariant {
  id: string;
  name: string;
  sku: string;
  pack_size: string;
  cost_price: number;
  selling_price: number;
  tax_rate: number;
  current_stock: number;
  reorder_level?: number;
}

export interface ProductEditorSourceProduct {
  id: string;
  name: string;
  sku: string;
  hsn: string;
  description: string;
  category_id: string;
  category_name?: string;
  image_url?: string | null;
  is_combo?: boolean;
  combo_items?: ComboRecipeItem[];
  variants: ProductEditorSourceVariant[];
}

export interface HydratedProductFormState {
  entryMode: EntryMode;
  name: string;
  category_id: string;
  sku: string;
  hsn: string;
  description: string;
  baseSkuManual: boolean;
  hasBulkLiquid: boolean;
  bulkLiquidVariantId?: string;
  bulkLiquidLiters: number | "";
  bulkLiquidCostPerLiter: number | "";
  prePackedPackages: PrePackedStockRow[];
  wholesalerPackages: CategoryPackageRow[];
  retailerPackages: CategoryPackageRow[];
  resellerPackages: CategoryPackageRow[];
  comboVariantId?: string;
  comboCount: number;
  comboSlots: ComboSlotSelection[];
  comboSellingPrice: number | "";
  comboTaxRate: number;
}

export interface ProductVariantSaveInput {
  id?: string;
  pack_size: string;
  name: string;
  sku: string;
  cost_price: number;
  selling_price: number;
  tax_rate: number;
  opening_stock: number;
}

export function cleanCapacitySlug(capacity: string): string {
  return deriveCapacitySlug(capacity);
}

export function generateVariantSku(
  baseSku: string,
  tier: "WS" | "RET" | "RSL",
  capacity: string,
  packagingType: PrePackedPackagingType = "pouch"
): string {
  const cleanBase = baseSku.trim().toUpperCase() || "TQR-PROD";
  const slug = cleanCapacitySlug(capacity);
  const pkgCode = packagingType === "bottle" ? "BTL" : "PCH";
  return `${cleanBase}-${slug}-${tier}-${pkgCode}`;
}

export function isCapacityMatch(a: string, b: string): boolean {
  const cleanA = cleanCapacitySlug(a);
  const cleanB = cleanCapacitySlug(b);
  return cleanA.length > 0 && cleanA === cleanB;
}

function stripComboIncludesPrefix(rawDescription: string | null | undefined): string {
  const desc = (rawDescription || "").trim();
  if (!desc) return "";
  const lines = desc.split(/\r?\n/);
  if (lines[0]?.trim().toLowerCase().startsWith("includes:")) {
    return lines.slice(1).join("\n").trim();
  }
  return desc;
}

/**
 * Hydrates the shared ProductForm state cleanly from any saved product:
 * structured 2-section products, legacy universal products, or Combo Packs.
 */
export function hydrateProductFormState(
  source: ProductEditorSourceProduct
): HydratedProductFormState {
  const parsedCombo =
    (source.combo_items && source.combo_items.length > 0
      ? source.combo_items
      : parseComboRecipe(source.image_url)) || null;
  const isCombo = Boolean(source.is_combo || (parsedCombo && parsedCombo.length > 0));

  const baseSku = (source.sku || buildBaseProductSku(source.name, { isCombo })).trim();

  if (isCombo) {
    const items = parsedCombo || [];
    const primaryVar = source.variants[0];
    const comboCount = Math.max(2, Math.min(10, items.length || 2));
    const comboSlots: ComboSlotSelection[] = Array.from({ length: comboCount }, (_, idx) =>
      items[idx]
        ? { variantId: items[idx].variant_id, quantity: Math.max(1, items[idx].quantity) }
        : { variantId: "", quantity: 1 }
    );

    return {
      entryMode: "combo",
      name: source.name || "",
      category_id: source.category_id || "",
      sku: baseSku,
      hsn: source.hsn || "",
      description: stripComboIncludesPrefix(source.description),
      baseSkuManual: true,
      hasBulkLiquid: false,
      bulkLiquidLiters: "",
      bulkLiquidCostPerLiter: "",
      prePackedPackages: [],
      wholesalerPackages: [],
      retailerPackages: [],
      resellerPackages: [],
      comboVariantId: primaryVar?.id,
      comboCount,
      comboSlots,
      comboSellingPrice: primaryVar ? Number(primaryVar.selling_price) || 0 : "",
      comboTaxRate: primaryVar ? Number(primaryVar.tax_rate) || 18 : 18,
    };
  }

  const tierPricing = parseTierPricing(source.image_url);
  const bulkVar = source.variants.find((v) => isBulkLiquidVariant(v));

  let hasBulkLiquid = false;
  let bulkLiquidVariantId: string | undefined;
  let bulkLiquidLiters: number | "" = "";
  let bulkLiquidCostPerLiter: number | "" = "";

  if (bulkVar) {
    hasBulkLiquid = true;
    bulkLiquidVariantId = bulkVar.id;
    bulkLiquidLiters = Number(bulkVar.current_stock) || 0;
    bulkLiquidCostPerLiter = Number(bulkVar.cost_price) || 0;
  } else if (tierPricing?.bulk_liquid) {
    hasBulkLiquid = true;
    bulkLiquidLiters =
      tierPricing.bulk_liquid.quantity_liters !== undefined
        ? Number(tierPricing.bulk_liquid.quantity_liters)
        : "";
    bulkLiquidCostPerLiter =
      tierPricing.bulk_liquid.cost_per_liter !== undefined
        ? Number(tierPricing.bulk_liquid.cost_per_liter)
        : "";
  }

  const wholesalerPackages: CategoryPackageRow[] = [];
  const retailerPackages: CategoryPackageRow[] = [];
  const resellerPackages: CategoryPackageRow[] = [];
  const prePackedPackages: PrePackedStockRow[] = [];

  for (const v of source.variants) {
    if (isBulkLiquidVariant(v)) continue;

    const capacity = (v.pack_size || v.name || "").trim();
    const cost = Number(v.cost_price) || 0;
    const sell = Number(v.selling_price) || 0;
    const stock = Number(v.current_stock) || 0;
    const isInternalStk = isInternalStockVariant(v);
    const resolvedPkg = resolveVariantPackagingType(v, tierPricing?.pre_packed_meta);
    const hintLower = `${source.name || ""} ${source.category_name || ""}`.toLowerCase();
    const defaultPackagingType: PrePackedPackagingType =
      resolvedPkg ?? (hintLower.includes("laundry") ? "pouch" : "bottle");

    if (stock > 0 || isInternalStk) {
      prePackedPackages.push({
        id: `pp-existing-${v.id}`,
        variantId: v.id,
        sku: v.sku,
        packagingType: defaultPackagingType,
        capacity,
        quantity: stock,
        cost_price: cost,
      });
    }

    if (isInternalStk) continue;

    const cat = getVariantCategory(v);
    if (cat === "wholesaler") {
      wholesalerPackages.push({
        id: `ws-existing-${v.id}`,
        variantId: v.id,
        packagingType: defaultPackagingType,
        capacity,
        sku: v.sku || "",
        skuManual: true,
        cost_price: cost,
        selling_price: sell,
        tax_rate: v.tax_rate,
      });
    } else if (cat === "reseller") {
      resellerPackages.push({
        id: `rsl-existing-${v.id}`,
        variantId: v.id,
        packagingType: defaultPackagingType,
        capacity,
        sku: v.sku || "",
        skuManual: true,
        cost_price: cost,
        selling_price: sell,
        tax_rate: v.tax_rate,
      });
    } else if (cat === "retailer") {
      retailerPackages.push({
        id: `ret-existing-${v.id}`,
        variantId: v.id,
        packagingType: defaultPackagingType,
        capacity,
        sku: v.sku || "",
        skuManual: true,
        cost_price: cost,
        selling_price: sell,
        tax_rate: v.tax_rate,
      });
    } else {
      // Legacy universal SKU (e.g. TQR-DW-250M): show under Retailer Packages while preserving
      // universal compatibility unless the user converts SKU to -RET-
      retailerPackages.push({
        id: `ret-existing-${v.id}`,
        variantId: v.id,
        preserveUniversal: true,
        originalName: v.name,
        packagingType: defaultPackagingType,
        capacity,
        sku: v.sku || "",
        skuManual: true,
        cost_price: cost,
        selling_price: sell,
        tax_rate: v.tax_rate,
      });
    }
  }

  return {
    entryMode: "single",
    name: source.name || "",
    category_id: source.category_id || "",
    sku: baseSku,
    hsn: source.hsn || "",
    description: source.description || "",
    baseSkuManual: true,
    hasBulkLiquid,
    bulkLiquidVariantId,
    bulkLiquidLiters,
    bulkLiquidCostPerLiter,
    prePackedPackages,
    wholesalerPackages,
    retailerPackages,
    resellerPackages,
    comboCount: 2,
    comboSlots: [
      { variantId: "", quantity: 1 },
      { variantId: "", quantity: 1 },
    ],
    comboSellingPrice: "",
    comboTaxRate: 18,
  };
}

/**
 * Assembles variants and encoded tier pricing payload identically for both Create and Edit.
 */
export function buildStandardProductPayload(input: {
  baseSku: string;
  hasBulkLiquid: boolean;
  bulkLiquidVariantId?: string;
  bulkLiquidLiters: number | "";
  bulkLiquidCostPerLiter: number | "";
  prePackedPackages: PrePackedStockRow[];
  wholesalerPackages: CategoryPackageRow[];
  retailerPackages: CategoryPackageRow[];
  resellerPackages: CategoryPackageRow[];
}): {
  variants: ProductVariantSaveInput[];
  tier_pricing: string;
} {
  const cleanBaseSku = input.baseSku.trim().toUpperCase();
  const activePrePacked = input.prePackedPackages.filter((p) => p.capacity.trim().length > 0);
  const activeWholesale = input.wholesalerPackages.filter((p) => p.capacity.trim().length > 0);
  const activeRetail = input.retailerPackages.filter((p) => p.capacity.trim().length > 0);
  const activeReseller = input.resellerPackages.filter((p) => p.capacity.trim().length > 0);

  const variants: ProductVariantSaveInput[] = [];
  const tierPricingRecords: Record<
    string,
    { wholesale_price?: number; reseller_price?: number; retail_price?: number }
  > = {};

  // 1. Bulk Chemical Liquid variant
  if (input.hasBulkLiquid && (input.bulkLiquidLiters !== "" || input.bulkLiquidCostPerLiter !== "")) {
    const bulkSku = `${cleanBaseSku}-BULK-LOOSE`;
    const bulkCost = Number(input.bulkLiquidCostPerLiter) || 0;
    const bulkStock = Math.max(0, Number(input.bulkLiquidLiters) || 0);

    variants.push({
      ...(input.bulkLiquidVariantId ? { id: input.bulkLiquidVariantId } : {}),
      pack_size: "Loose Refill (L)",
      name: "Loose Refill (Bulk Liquid)",
      sku: bulkSku,
      cost_price: bulkCost,
      selling_price: bulkCost,
      tax_rate: 18,
      opening_stock: bulkStock,
    });

    tierPricingRecords[bulkSku] = {
      retail_price: bulkCost,
      wholesale_price: bulkCost,
    };
    tierPricingRecords["Loose Refill (L)"] = tierPricingRecords[bulkSku];
  }

  const usedPrePackedIndices = new Set<number>();
  const usedSkus = new Set<string>(variants.map((v) => v.sku.toUpperCase()));
  const prePackedMeta: Record<string, PrePackedPackagingType> = {};

  const claimStockForRow = (
    pkg: CategoryPackageRow,
    tier: "wholesaler" | "retailer" | "reseller"
  ): { openingStock: number; claimedPackagingType?: PrePackedPackagingType } => {
    // 1) Exact variantId link takes precedence (for pre-loaded stock rows)
    if (pkg.variantId) {
      const exactIdx = activePrePacked.findIndex(
        (pp, i) => !usedPrePackedIndices.has(i) && pp.variantId === pkg.variantId
      );
      if (exactIdx !== -1) {
        usedPrePackedIndices.add(exactIdx);
        return {
          openingStock: Math.max(0, Number(activePrePacked[exactIdx].quantity) || 0),
          claimedPackagingType: activePrePacked[exactIdx].packagingType,
        };
      }
    }

    const rowCost = pkg.cost_price === "" ? null : Number(pkg.cost_price);
    const matchesCost = (pp: PrePackedStockRow) => {
      if (pp.cost_price === "" || rowCost === null) return true;
      return Math.abs(Number(pp.cost_price) - rowCost) < 0.01;
    };

    const rowPkgType: PrePackedPackagingType = pkg.packagingType || "bottle";
    const matchesPackaging = (pp: PrePackedStockRow) => pp.packagingType === rowPkgType;

    // 2) For brand-new packages (!pkg.variantId) or matching Wholesale WP packages,
    //    link newly added Section 1 rows of the same capacity AND packaging (matching cost first).
    const canAdoptNewPrePacked = !pkg.variantId || tier === "wholesaler";
    if (canAdoptNewPrePacked) {
      const exactCostIdx = activePrePacked.findIndex(
        (pp, i) =>
          !usedPrePackedIndices.has(i) &&
          !pp.variantId &&
          isCapacityMatch(pp.capacity, pkg.capacity) &&
          matchesPackaging(pp) &&
          matchesCost(pp)
      );
      if (exactCostIdx !== -1) {
        usedPrePackedIndices.add(exactCostIdx);
        return {
          openingStock: Math.max(0, Number(activePrePacked[exactCostIdx].quantity) || 0),
          claimedPackagingType: activePrePacked[exactCostIdx].packagingType,
        };
      }

      if (!pkg.variantId) {
        const capIdx = activePrePacked.findIndex(
          (pp, i) =>
            !usedPrePackedIndices.has(i) &&
            !pp.variantId &&
            isCapacityMatch(pp.capacity, pkg.capacity) &&
            matchesPackaging(pp)
        );
        if (capIdx !== -1) {
          usedPrePackedIndices.add(capIdx);
          return {
            openingStock: Math.max(0, Number(activePrePacked[capIdx].quantity) || 0),
            claimedPackagingType: activePrePacked[capIdx].packagingType,
          };
        }
      }
    }

    // 3) Secondary fallback for brand-new Section 2 packages against an existing unlinked row
    if (!pkg.variantId) {
      const anyCapIdx = activePrePacked.findIndex(
        (pp, i) =>
          !usedPrePackedIndices.has(i) &&
          isCapacityMatch(pp.capacity, pkg.capacity) &&
          matchesPackaging(pp)
      );
      if (anyCapIdx !== -1) {
        usedPrePackedIndices.add(anyCapIdx);
        return {
          openingStock: Math.max(0, Number(activePrePacked[anyCapIdx].quantity) || 0),
          claimedPackagingType: activePrePacked[anyCapIdx].packagingType,
        };
      }
    }

    return { openingStock: 0 };
  };

  // 2. Wholesaler Packages
  for (const pkg of activeWholesale) {
    const cost = Number(pkg.cost_price) || 0;
    const sell = Number(pkg.selling_price) || 0;
    const pkgType: PrePackedPackagingType = pkg.packagingType || "pouch";
    const pkgWord = pkgType === "bottle" ? "Bottle" : "Pouch";
    const sku = (
      pkg.sku.trim() || generateVariantSku(cleanBaseSku, "WS", pkg.capacity, pkgType)
    ).toUpperCase();
    usedSkus.add(sku);
    const { openingStock } = claimStockForRow(pkg, "wholesaler");
    prePackedMeta[sku] = pkgType;

    variants.push({
      ...(pkg.variantId ? { id: pkg.variantId } : {}),
      pack_size: pkg.capacity.trim(),
      name: `${pkg.capacity.trim()} (Wholesale WP • ${pkgWord})`,
      sku,
      cost_price: cost,
      selling_price: sell,
      tax_rate: Number(pkg.tax_rate) || 18,
      opening_stock: openingStock,
    });

    tierPricingRecords[sku] = { wholesale_price: sell };
    tierPricingRecords[pkg.capacity.trim()] = {
      ...(tierPricingRecords[pkg.capacity.trim()] || {}),
      wholesale_price: sell,
    };
  }

  // 3. Retailer Packages
  for (const pkg of activeRetail) {
    const cost = Number(pkg.cost_price) || 0;
    const sell = Number(pkg.selling_price) || 0;
    const pkgType: PrePackedPackagingType = pkg.packagingType || "bottle";
    const pkgWord = pkgType === "bottle" ? "Bottle" : "Pouch";
    const sku = (
      pkg.sku.trim() || generateVariantSku(cleanBaseSku, "RET", pkg.capacity, pkgType)
    ).toUpperCase();
    usedSkus.add(sku);
    const { openingStock } = claimStockForRow(pkg, "retailer");
    prePackedMeta[sku] = pkgType;

    const keepsUniversal =
      Boolean(pkg.preserveUniversal) &&
      !/(?:^|-)RET(?:$|-)/.test(sku) &&
      !/(?:^|-)WS(?:$|-)/.test(sku) &&
      !/(?:^|-)RSL(?:$|-)/.test(sku);

    variants.push({
      ...(pkg.variantId ? { id: pkg.variantId } : {}),
      pack_size: pkg.capacity.trim(),
      name: keepsUniversal
        ? pkg.capacity.trim()
        : `${pkg.capacity.trim()} (Retail WOP • ${pkgWord})`,
      sku,
      cost_price: cost,
      selling_price: sell,
      tax_rate: Number(pkg.tax_rate) || 18,
      opening_stock: openingStock,
    });

    tierPricingRecords[sku] = {
      ...(tierPricingRecords[sku] || {}),
      retail_price: sell,
    };
    tierPricingRecords[pkg.capacity.trim()] = {
      ...(tierPricingRecords[pkg.capacity.trim()] || {}),
      retail_price: sell,
    };
  }

  // 4. Reseller Packages
  for (const pkg of activeReseller) {
    const cost = Number(pkg.cost_price) || 0;
    const sell = Number(pkg.selling_price) || 0;
    const pkgType: PrePackedPackagingType = pkg.packagingType || "pouch";
    const pkgWord = pkgType === "bottle" ? "Bottle" : "Pouch";
    const sku = (
      pkg.sku.trim() || generateVariantSku(cleanBaseSku, "RSL", pkg.capacity, pkgType)
    ).toUpperCase();
    usedSkus.add(sku);
    const { openingStock } = claimStockForRow(pkg, "reseller");
    prePackedMeta[sku] = pkgType;

    variants.push({
      ...(pkg.variantId ? { id: pkg.variantId } : {}),
      pack_size: pkg.capacity.trim(),
      name: `${pkg.capacity.trim()} (Reseller WOP • ${pkgWord})`,
      sku,
      cost_price: cost,
      selling_price: sell,
      tax_rate: Number(pkg.tax_rate) || 18,
      opening_stock: openingStock,
    });

    tierPricingRecords[sku] = { reseller_price: sell };
    tierPricingRecords[pkg.capacity.trim()] = {
      ...(tierPricingRecords[pkg.capacity.trim()] || {}),
      reseller_price: sell,
    };
  }

  // 5. Unmatched Pre-Packed Stock rows (dedicated Pouch / Bottle ready stock on hand)
  for (let i = 0; i < activePrePacked.length; i++) {
    if (usedPrePackedIndices.has(i)) continue;
    const pp = activePrePacked[i];
    const ppQty = Math.max(0, Number(pp.quantity) || 0);
    if (ppQty <= 0 && !pp.variantId) continue;

    const ppCost = Number(pp.cost_price) || 0;
    const pkgTag = pp.packagingType === "bottle" ? "BTL" : "PCH";
    const pkgWord = pp.packagingType === "bottle" ? "Bottle" : "Pouch";

    let ppSku = pp.variantId && pp.sku?.trim()
      ? pp.sku.trim().toUpperCase()
      : `${cleanBaseSku}-STK-${pkgTag}-${cleanCapacitySlug(pp.capacity)}`.toUpperCase();

    if (!pp.variantId && usedSkus.has(ppSku)) {
      let suffix = 2;
      while (usedSkus.has(`${ppSku}-${suffix}`)) {
        suffix += 1;
      }
      ppSku = `${ppSku}-${suffix}`;
    }
    usedSkus.add(ppSku);
    prePackedMeta[ppSku] = pp.packagingType;

    variants.push({
      ...(pp.variantId ? { id: pp.variantId } : {}),
      pack_size: pp.capacity.trim(),
      name: `${pp.capacity.trim()} (Pre-Packed ${pkgWord})`,
      sku: ppSku,
      cost_price: ppCost,
      selling_price: ppCost,
      tax_rate: 18,
      opening_stock: ppQty,
    });
  }

  const tier_pricing = encodeTierPricing({
    tiers: tierPricingRecords,
    ...(Object.keys(prePackedMeta).length > 0 ? { pre_packed_meta: prePackedMeta } : {}),
    bulk_liquid: input.hasBulkLiquid
      ? {
          quantity_liters: Number(input.bulkLiquidLiters) || 0,
          cost_per_liter: Number(input.bulkLiquidCostPerLiter) || 0,
        }
      : undefined,
  });

  return { variants, tier_pricing };
}

/** Maps raw Supabase product, stock summary, and combo_pack_items rows into ProductEditorSourceProduct. */
export function mapProductRecordToEditorSource(params: {
  prod: any;
  stockRows?: any[] | null;
  comboRows?: any[] | null;
  comboQueryError?: unknown;
}): ProductEditorSourceProduct {
  const { prod, stockRows, comboRows, comboQueryError } = params;
  const rawVariants = (prod.product_variants || []) as any[];

  const stockByVarId = new Map<string, number>();
  for (const s of stockRows || []) {
    stockByVarId.set(s.product_variant_id, Number(s.total_quantity_on_hand) || 0);
  }

  let comboItems: ComboRecipeItem[] = [];
  if (!comboQueryError && Array.isArray(comboRows) && comboRows.length > 0) {
    comboItems = comboRows.map((r: any) => ({
      variant_id: r.component_variant_id,
      quantity: Number(r.quantity) || 1,
    }));
  } else {
    comboItems = parseComboRecipe(prod.image_url) || [];
  }

  const isCombo = comboItems.length > 0;

  return {
    id: prod.id,
    name: prod.name || "",
    sku: prod.sku || "",
    hsn: prod.hsn || "",
    description: prod.description || "",
    category_id: prod.category_id || "",
    category_name: (prod.categories as any)?.name || "Uncategorised",
    image_url: prod.image_url || null,
    is_combo: isCombo,
    combo_items: isCombo ? comboItems : undefined,
    variants: rawVariants.map((v) => ({
      id: v.id,
      name: v.name || v.pack_size || "Standard",
      sku: v.sku || "",
      pack_size: v.pack_size || "",
      cost_price: Number(v.cost_price) || 0,
      selling_price: Number(v.selling_price) || 0,
      tax_rate: v.tax_rates?.rate !== undefined ? Number(v.tax_rates.rate) : 18,
      current_stock: stockByVarId.get(v.id) ?? 0,
      reorder_level: Number(v.reorder_level) || 0,
    })),
  };
}
