import { describe, expect, it } from "vitest";
import { encodeComboRecipe } from "@/lib/products/combo-pack";
import { encodeTierPricing } from "@/lib/products/tier-pricing";
import {
  buildStandardProductPayload,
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
      capacity: "1 Liter",
      sku: "TQR-DW-WS-1L",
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

    const bulk = payload.variants.find((v) => v.sku === "TQR-DW-BULK-LOOSE");
    expect(bulk?.opening_stock).toBe(50);
    expect(bulk?.cost_price).toBe(40);

    const legacyVar = payload.variants.find((v) => v.id === "var-dw-250");
    expect(legacyVar?.sku).toBe("TQR-DW-250M");
    expect(legacyVar?.name).toBe("250ml"); // universal preserved!
    expect(legacyVar?.opening_stock).toBe(15);

    const newWs = payload.variants.find((v) => v.sku === "TQR-DW-WS-1L");
    expect(newWs?.name).toBe("1 Liter (Wholesale WP)");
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
});
