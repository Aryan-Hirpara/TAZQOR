import { describe, expect, it } from "vitest";
import { encodeComboRecipe } from "@/lib/products/combo-pack";
import { encodeTierPricing, parseTierPricing } from "@/lib/products/tier-pricing";
import {
  buildStandardProductPayload,
  generatePhysicalVariantSku,
  generateVariantSku,
  hydrateProductFormState,
  type ProductEditorSourceProduct,
} from "@/lib/products/product-editor";

describe("product editor hydration and payload assembly", () => {
  it("hydrates a legacy universal product like Dish Wash into Section 1B pre-packed stock and preserves universal SKU", () => {
    const legacyDishWash: ProductEditorSourceProduct = {
      id: "prod-dw",
      name: "Dish wash ( lemon )",
      sku: "TQR-DW",
      hsn: "3402",
      description: "Concentrated dish wash",
      category_id: "cat-dw",
      image_url: null,
      variants: [
        {
          id: "var-dw-250",
          name: "250ml",
          sku: "TQR-DW-250M",
          pack_size: "250ml",
          cost_price: 26.78,
          selling_price: 45,
          tax_rate: 18,
          current_stock: 4,
        },
      ],
    };

    const hydrated = hydrateProductFormState(legacyDishWash);
    expect(hydrated.entryMode).toBe("single");
    expect(hydrated.hasBulkLiquid).toBe(false);
    expect(hydrated.prePackedPackages).toHaveLength(1);
    expect(hydrated.prePackedPackages[0]).toMatchObject({
      variantId: "var-dw-250",
      capacity: "250ml",
      quantity: 4,
      cost_price: 26.78,
    });
    expect(hydrated.retailerPackages).toHaveLength(1);
    expect(hydrated.retailerPackages[0].preserveUniversal).toBe(true);

    // Edit stock from 4 -> 15 and enable 50L bulk tank + add 1L Wholesale package
    hydrated.prePackedPackages[0].quantity = 15;
    hydrated.hasBulkLiquid = true;
    hydrated.bulkLiquidLiters = 50;
    hydrated.bulkLiquidCostPerLiter = 40;
    hydrated.wholesalerPackages.push({
      id: "ws-new",
      packagingType: "bottle",
      capacity: "1 Liter",
      sku: generatePhysicalVariantSku(hydrated.sku, "1 Liter", "bottle"),
      cost_price: 45,
      selling_price: 60,
    });

    const payload = buildStandardProductPayload({
      baseSku: hydrated.sku,
      hasBulkLiquid: hydrated.hasBulkLiquid,
      bulkLiquidVariantId: hydrated.bulkLiquidVariantId,
      bulkLiquidLiters: hydrated.bulkLiquidLiters,
      bulkLiquidCostPerLiter: hydrated.bulkLiquidCostPerLiter,
      prePackedPackages: hydrated.prePackedPackages,
      wholesalerPackages: hydrated.wholesalerPackages,
      retailerPackages: hydrated.retailerPackages,
      resellerPackages: hydrated.resellerPackages,
    });

    const parsedPkgMeta = parseTierPricing(payload.tier_pricing);
    expect(parsedPkgMeta?.tiers["TQR-DW-1L-BTL"]?.is_pre_packed).toBeUndefined();
    expect(parsedPkgMeta?.tiers["TQR-DW-250M"]).toBeUndefined(); // universal SKU keeps null tier metadata unless configured

    const bulk = payload.variants.find((v) => v.sku === "TQR-DW-BULK-LOOSE");
    expect(bulk?.opening_stock).toBe(50);
    expect(bulk?.cost_price).toBe(40);

    const legacyVar = payload.variants.find((v) => v.id === "var-dw-250");
    expect(legacyVar?.sku).toBe("TQR-DW-250M");
    expect(legacyVar?.name).toBe("250ml"); // universal preserved!
    expect(legacyVar?.opening_stock).toBe(15);

    const newWs = payload.variants.find((v) => v.sku === "TQR-DW-1L-BTL");
    expect(newWs?.name).toBe("1 Liter (Bottle)");
    expect(newWs?.selling_price).toBe(60);
  });

  it("hydrates a structured 2-section product (Laundry Liquid) across bulk liquid, pre-packed stock, and all 3 tiers", () => {
    const ll: ProductEditorSourceProduct = {
      id: "prod-ll",
      name: "Laundry Liquid ( lavender )",
      sku: "TQR-LL",
      hsn: "",
      description: "",
      category_id: "cat-ll",
      image_url: encodeTierPricing({
        tiers: { "TQR-LL-WS-1L": { wholesale_price: 58 } },
        bulk_liquid: { quantity_liters: 20, cost_per_liter: 46.8 },
      }),
      variants: [
        {
          id: "v-bulk",
          name: "Loose Refill (Bulk Liquid)",
          sku: "TQR-LL-BULK-LOOSE",
          pack_size: "Loose Refill (L)",
          cost_price: 46.8,
          selling_price: 46.8,
          tax_rate: 18,
          current_stock: 20,
        },
        {
          id: "v-ws-1l",
          name: "1L (Wholesale WP)",
          sku: "TQR-LL-WS-1L",
          pack_size: "1L",
          cost_price: 50.3,
          selling_price: 58,
          tax_rate: 18,
          current_stock: 6,
        },
        {
          id: "v-ret-5l",
          name: "5L (Retail WOP)",
          sku: "TQR-LL-RET-5L",
          pack_size: "5L",
          cost_price: 234,
          selling_price: 287,
          tax_rate: 18,
          current_stock: 0,
        },
        {
          id: "v-rsl-25l",
          name: "25L (Reseller WOP)",
          sku: "TQR-LL-RSL-25L",
          pack_size: "25L",
          cost_price: 1170,
          selling_price: 1300,
          tax_rate: 18,
          current_stock: 0,
        },
      ],
    };

    const hydrated = hydrateProductFormState(ll);
    expect(hydrated.hasBulkLiquid).toBe(true);
    expect(hydrated.bulkLiquidVariantId).toBe("v-bulk");
    expect(hydrated.bulkLiquidLiters).toBe(20);
    expect(hydrated.bulkLiquidCostPerLiter).toBe(46.8);
    expect(hydrated.prePackedPackages).toHaveLength(1);
    expect(hydrated.prePackedPackages[0]).toMatchObject({
      variantId: "v-ws-1l",
      capacity: "1L",
      quantity: 6,
    });
    expect(hydrated.wholesalerPackages.map((r) => r.sku)).toEqual(["TQR-LL-WS-1L"]);
    expect(hydrated.retailerPackages.map((r) => r.sku)).toEqual(["TQR-LL-RET-5L"]);
    expect(hydrated.resellerPackages.map((r) => r.sku)).toEqual(["TQR-LL-RSL-25L"]);
  });

  it("hydrates combo packs cleanly and strips auto-generated Includes header", () => {
    const combo: ProductEditorSourceProduct = {
      id: "prod-cmb",
      name: "TC-WP-LS-DW",
      sku: "TQR-TWLD",
      hsn: "3402",
      description: "Includes: 1x Toilet cleaner + 1x Dish wash\nBest value combo",
      category_id: "cat-combo",
      is_combo: true,
      image_url: encodeComboRecipe([
        { variant_id: "v-tc", quantity: 1 },
        { variant_id: "v-dw", quantity: 1 },
      ]),
      variants: [
        {
          id: "v-cmb-1",
          name: "750 ml (2 items)",
          sku: "TQR-TWLD",
          pack_size: "750 ml (2 items)",
          cost_price: 61.28,
          selling_price: 200,
          tax_rate: 18,
          current_stock: 4,
        },
      ],
    };

    const hydrated = hydrateProductFormState(combo);
    expect(hydrated.entryMode).toBe("combo");
    expect(hydrated.comboCount).toBe(2);
    expect(hydrated.comboSlots).toEqual([
      { variantId: "v-tc", quantity: 1 },
      { variantId: "v-dw", quantity: 1 },
    ]);
    expect(hydrated.comboSellingPrice).toBe(200);
    expect(hydrated.description).toBe("Best value combo");
  });

  it("categorizes pre-packed inventory into Pouch and Bottle and supports both side by side", () => {
    const dishWashSource: ProductEditorSourceProduct = {
      id: "prod-dw",
      name: "Dish wash ( lemon )",
      sku: "TQR-DW",
      hsn: "",
      description: "",
      category_id: "cat-dw",
      category_name: "Dish Wash",
      image_url: encodeTierPricing({
        tiers: { "TQR-DW-250M": { retail_price: 45 } },
        pre_packed_meta: { "TQR-DW-250M": "bottle" },
      }),
      variants: [
        {
          id: "var-dw-250",
          name: "250ml",
          sku: "TQR-DW-250M",
          pack_size: "250ml",
          cost_price: 26.78,
          selling_price: 45,
          tax_rate: 18,
          current_stock: 4,
        },
      ],
    };

    const hydrated = hydrateProductFormState(dishWashSource);
    expect(hydrated.prePackedPackages).toHaveLength(1);
    expect(hydrated.prePackedPackages[0].packagingType).toBe("bottle");

    // User keeps 250ml Bottle (Qty 4) and adds 250ml Pouch (Qty 10) simultaneously
    hydrated.prePackedPackages.push({
      id: "pp-new-pouch",
      packagingType: "pouch",
      capacity: "250ml",
      quantity: 10,
      cost_price: 22.5,
    });

    const payload = buildStandardProductPayload({
      baseSku: hydrated.sku,
      hasBulkLiquid: hydrated.hasBulkLiquid,
      bulkLiquidVariantId: hydrated.bulkLiquidVariantId,
      bulkLiquidLiters: hydrated.bulkLiquidLiters,
      bulkLiquidCostPerLiter: hydrated.bulkLiquidCostPerLiter,
      prePackedPackages: hydrated.prePackedPackages,
      wholesalerPackages: hydrated.wholesalerPackages,
      retailerPackages: hydrated.retailerPackages,
      resellerPackages: hydrated.resellerPackages,
    });

    const bottleVar = payload.variants.find((v) => v.sku === "TQR-DW-250M");
    const pouchVar = payload.variants.find((v) => v.sku === "TQR-DW-STK-PCH-250ML");
    expect(bottleVar?.opening_stock).toBe(4);
    expect(pouchVar).toMatchObject({
      pack_size: "250ml",
      name: "250ml (Pre-Packed Pouch)",
      cost_price: 22.5,
      opening_stock: 10,
    });

    const parsedMeta = parseTierPricing(payload.tier_pricing);
    expect(parsedMeta?.pre_packed_meta).toMatchObject({
      "TQR-DW-250M": "bottle",
      "TQR-DW-STK-PCH-250ML": "pouch",
    });

    // Re-hydrating splits Pouch and Bottle cleanly back into both buckets
    const rehydrated = hydrateProductFormState({
      ...dishWashSource,
      image_url: payload.tier_pricing,
      variants: [
        ...dishWashSource.variants,
        {
          id: "var-dw-pouch",
          name: pouchVar!.name,
          sku: pouchVar!.sku,
          pack_size: pouchVar!.pack_size,
          cost_price: pouchVar!.cost_price,
          selling_price: pouchVar!.selling_price,
          tax_rate: 18,
          current_stock: 10,
        },
      ],
    });
    expect(rehydrated.prePackedPackages.map((r) => [r.packagingType, r.capacity, r.quantity])).toEqual([
      ["bottle", "250ml", 4],
      ["pouch", "250ml", 10],
    ]);
    // Dedicated -STK-PCH- internal row must stay out of Section 2 customer pricing tabs
    expect(rehydrated.retailerPackages.map((r) => r.sku)).toEqual(["TQR-DW-250M"]);
  });

  it("prevents existing Retail WOP variants from swallowing a newly added Bottle row on Laundry Liquid", () => {
    const llSource: ProductEditorSourceProduct = {
      id: "prod-ll",
      name: "Laundry Liquid ( lavender )",
      sku: "TQR-LL",
      hsn: "",
      description: "",
      category_id: "cat-ll",
      category_name: "Laundry Liquid",
      image_url: null,
      variants: [
        {
          id: "v-ws-1l",
          name: "1L (Wholesale WP)",
          sku: "TQR-LL-WS-1L",
          pack_size: "1L",
          cost_price: 50.3,
          selling_price: 58,
          tax_rate: 18,
          current_stock: 6,
        },
        {
          id: "v-ret-1l",
          name: "1L (Retail WOP)",
          sku: "TQR-LL-RET-1L",
          pack_size: "1L",
          cost_price: 46.8,
          selling_price: 62,
          tax_rate: 18,
          current_stock: 0,
        },
      ],
    };

    const hydrated = hydrateProductFormState(llSource);
    expect(hydrated.prePackedPackages[0].packagingType).toBe("pouch");

    hydrated.prePackedPackages.push({
      id: "pp-ll-btl",
      packagingType: "bottle",
      capacity: "1L",
      quantity: 8,
      cost_price: 55,
    });

    const payload = buildStandardProductPayload({
      baseSku: hydrated.sku,
      hasBulkLiquid: false,
      bulkLiquidLiters: "",
      bulkLiquidCostPerLiter: "",
      prePackedPackages: hydrated.prePackedPackages,
      wholesalerPackages: hydrated.wholesalerPackages,
      retailerPackages: hydrated.retailerPackages,
      resellerPackages: hydrated.resellerPackages,
    });

    const consolidated1LPouch = payload.variants.find((v) => v.pack_size === "1L" && v.id === "v-ws-1l");
    const newBottle = payload.variants.find((v) => v.sku === "TQR-LL-STK-BTL-1L");
    expect(consolidated1LPouch?.opening_stock).toBe(6);
    expect(newBottle).toMatchObject({
      pack_size: "1L",
      name: "1L (Pre-Packed Bottle)",
      cost_price: 55,
      opening_stock: 8,
    });
  });

  it("unifies Section 2 Pouch and Bottle pricing into shared physical SKUs across Wholesaler, Retailer, and Reseller", () => {
    expect(generatePhysicalVariantSku("TQR-WP", "1L", "bottle")).toBe("TQR-WP-1L-BTL");
    expect(generatePhysicalVariantSku("TQR-LL", "1L", "pouch")).toBe("TQR-LL-1L-PCH");
    expect(generatePhysicalVariantSku("TQR-DW", "250ml", "bottle")).toBe("TQR-DW-250ML-BTL");
    expect(generateVariantSku("TQR-WP", "RET", "1L", "bottle")).toBe("TQR-WP-1L-RET-BTL");

    const payload = buildStandardProductPayload({
      baseSku: "TQR-DW",
      hasBulkLiquid: false,
      bulkLiquidLiters: "",
      bulkLiquidCostPerLiter: "",
      prePackedPackages: [
        {
          id: "pp-pouch",
          packagingType: "pouch",
          capacity: "250ml",
          quantity: 12,
          cost_price: 22,
        },
        {
          id: "pp-bottle",
          packagingType: "bottle",
          capacity: "250ml",
          quantity: 5,
          cost_price: 26.78,
        },
      ],
      wholesalerPackages: [
        {
          id: "ws-pch",
          packagingType: "pouch",
          capacity: "250ml",
          sku: "",
          cost_price: 24,
          selling_price: 34,
        },
        {
          id: "ws-btl",
          packagingType: "bottle",
          capacity: "250ml",
          sku: "",
          cost_price: 29,
          selling_price: 40,
        },
      ],
      retailerPackages: [
        {
          id: "ret-pch",
          packagingType: "pouch",
          capacity: "250ml",
          sku: "",
          cost_price: 22,
          selling_price: 38,
        },
        {
          id: "ret-btl",
          packagingType: "bottle",
          capacity: "250ml",
          sku: "",
          cost_price: 26.78,
          selling_price: 45,
        },
      ],
      resellerPackages: [
        {
          id: "rsl-pch",
          packagingType: "pouch",
          capacity: "250ml",
          sku: "",
          cost_price: 22,
          selling_price: 36,
        },
        {
          id: "rsl-btl",
          packagingType: "bottle",
          capacity: "250ml",
          sku: "",
          cost_price: 26.78,
          selling_price: 42,
        },
      ],
    });

    // Produces ONLY 2 physical inventory variants (one Pouch, one Bottle) — zero customer duplication!
    const skus = payload.variants.map((v) => v.sku);
    expect(skus).toEqual(["TQR-DW-250ML-PCH", "TQR-DW-250ML-BTL"]);

    const pouchVar = payload.variants.find((v) => v.sku === "TQR-DW-250ML-PCH");
    const bottleVar = payload.variants.find((v) => v.sku === "TQR-DW-250ML-BTL");
    expect(pouchVar).toMatchObject({
      name: "250ml (Pouch)",
      opening_stock: 12,
      cost_price: 22,
      selling_price: 38,
    });
    expect(bottleVar).toMatchObject({
      name: "250ml (Bottle)",
      opening_stock: 5,
      cost_price: 26.78,
      selling_price: 45,
    });

    const parsedMeta = parseTierPricing(payload.tier_pricing);
    expect(parsedMeta?.pre_packed_meta).toMatchObject({
      "TQR-DW-250ML-PCH": "pouch",
      "TQR-DW-250ML-BTL": "bottle",
    });
    expect(parsedMeta?.tiers["TQR-DW-250ML-PCH"]).toMatchObject({
      packaging_type: "pouch",
      wholesale_price: 34,
      wholesale_cost: 24,
      retail_price: 38,
      retail_cost: 22,
      reseller_price: 36,
      reseller_cost: 22,
    });
    expect(parsedMeta?.tiers["TQR-DW-250ML-BTL"]).toMatchObject({
      packaging_type: "bottle",
      wholesale_price: 40,
      wholesale_cost: 29,
      retail_price: 45,
      retail_cost: 26.78,
      reseller_price: 42,
      reseller_cost: 26.78,
    });

    // Rehydrating back restores both Pouch and Bottle entries cleanly across all 3 customer tiers with shared SKUs
    const rehydrated = hydrateProductFormState({
      id: "prod-dw",
      name: "Dish wash ( lemon )",
      sku: "TQR-DW",
      hsn: "",
      description: "",
      category_id: "cat-dw",
      image_url: payload.tier_pricing,
      variants: payload.variants.map((v, i) => ({
        id: `v-${i}`,
        name: v.name,
        sku: v.sku,
        pack_size: v.pack_size,
        cost_price: v.cost_price,
        selling_price: v.selling_price,
        tax_rate: v.tax_rate,
        current_stock: v.opening_stock,
      })),
    });

    expect(rehydrated.prePackedPackages.map((r) => [r.sku, r.packagingType, r.quantity])).toEqual([
      ["TQR-DW-250ML-PCH", "pouch", 12],
      ["TQR-DW-250ML-BTL", "bottle", 5],
    ]);
    expect(rehydrated.wholesalerPackages.map((r) => [r.sku, r.packagingType, r.selling_price, r.cost_price])).toEqual([
      ["TQR-DW-250ML-PCH", "pouch", 34, 24],
      ["TQR-DW-250ML-BTL", "bottle", 40, 29],
    ]);
    expect(rehydrated.retailerPackages.map((r) => [r.sku, r.packagingType, r.selling_price, r.cost_price])).toEqual([
      ["TQR-DW-250ML-PCH", "pouch", 38, 22],
      ["TQR-DW-250ML-BTL", "bottle", 45, 26.78],
    ]);
    expect(rehydrated.resellerPackages.map((r) => [r.sku, r.packagingType, r.selling_price, r.cost_price])).toEqual([
      ["TQR-DW-250ML-PCH", "pouch", 36, 22],
      ["TQR-DW-250ML-BTL", "bottle", 42, 26.78],
    ]);
  });
});
