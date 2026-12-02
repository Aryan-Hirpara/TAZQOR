export const TIER_PRICING_PREFIX = "tier-pricing:v1:";

export type PrePackedPackagingType = "pouch" | "bottle";

export interface TierPriceItem {
  wholesale_price?: number;
  reseller_price?: number;
  retail_price?: number;
}

export interface TierPricingData {
  tiers: Record<string, TierPriceItem>; // key can be SKU or packSize
  bulk_liquid?: {
    quantity_liters?: number;
    cost_per_liter?: number;
    retail_selling_price?: number;
    wholesale_selling_price?: number;
  };
  /** Maps uppercase variant SKUs with ready-made stock to "pouch" or "bottle". */
  pre_packed_meta?: Record<string, PrePackedPackagingType>;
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
