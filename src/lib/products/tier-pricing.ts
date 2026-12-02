export const TIER_PRICING_PREFIX = "tier-pricing:v1:";

export type PrePackedPackagingType = "pouch" | "bottle";

export interface TierPriceItem {
  wholesale_price?: number;
  wholesale_cost?: number;
  reseller_price?: number;
  reseller_cost?: number;
  retail_price?: number;
  retail_cost?: number;
  packaging_type?: PrePackedPackagingType;
  is_pre_packed?: boolean;
}

export interface TierPricingData {
  tiers: Record<string, TierPriceItem>; // key can be SKU (preferred) or legacy packSize
  bulk_liquid?: {
    quantity_liters?: number;
    cost_per_liter?: number;
    retail_selling_price?: number;
    wholesale_selling_price?: number;
  };
  /** Maps uppercase variant SKUs to "pouch" or "bottle". */
  pre_packed_meta?: Record<string, PrePackedPackagingType>;
}

/** Looks up TierPriceItem cleanly by uppercase/exact SKU first, then legacy pack size or name. */
export function resolveTierPriceItem(
  tierPricing: TierPricingData | null | undefined,
  variant: { sku?: string | null; pack_size?: string | null; name?: string | null }
): TierPriceItem | undefined {
  if (!tierPricing?.tiers) return undefined;
  const skuRaw = (variant.sku || "").trim();
  const skuUpper = skuRaw.toUpperCase();
  if (skuUpper && tierPricing.tiers[skuUpper]) return tierPricing.tiers[skuUpper];
  if (skuRaw && tierPricing.tiers[skuRaw]) return tierPricing.tiers[skuRaw];

  if (skuUpper && /(?:^|-)STK(?:$|-)/.test(skuUpper)) {
    return undefined;
  }

  const skuPkg: PrePackedPackagingType | undefined =
    skuUpper && /(?:^|-)PCH(?:$|-)/.test(skuUpper)
      ? "pouch"
      : skuUpper && /(?:^|-)BTL(?:$|-)/.test(skuUpper)
        ? "bottle"
        : undefined;

  const pack = (variant.pack_size || "").trim();
  if (pack && tierPricing.tiers[pack]) {
    const candidate = tierPricing.tiers[pack];
    if (!skuPkg || !candidate.packaging_type || candidate.packaging_type === skuPkg) {
      return candidate;
    }
  }
  const name = (variant.name || "").trim();
  if (name && tierPricing.tiers[name]) {
    const candidate = tierPricing.tiers[name];
    if (!skuPkg || !candidate.packaging_type || candidate.packaging_type === skuPkg) {
      return candidate;
    }
  }
  return undefined;
}

export function encodeTierPricing(data: TierPricingData): string {
  return `${TIER_PRICING_PREFIX}${JSON.stringify(data)}`;
}

export function parseTierPricing(raw: string | null | undefined): TierPricingData | null {
  if (!raw || !raw.startsWith(TIER_PRICING_PREFIX)) return null;
  try {
    const jsonStr = raw.slice(TIER_PRICING_PREFIX.length);
    const parsed = JSON.parse(jsonStr);
    if (parsed && typeof parsed === "object") {
      return parsed as TierPricingData;
    }
  } catch {
    // Ignore invalid json
  }
  return null;
}
