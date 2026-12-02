import { describe, expect, it } from "vitest";
import {
  type CategoryVariantLike,
  arePackagingTypesCompatible,
  computeEffectiveVariantStock,
  filterVariantsForCustomerCategory,
  findMatchingVariantForCategory,
  formatVariantPackDisplay,
  getCategoryVariantSellingPrice,
  getVariantCategory,
  isInternalStockVariant,
  parsePackLiters,
  resolveVariantPackagingType,
  supportsGeneralPackaging,
} from "@/lib/products/variant-category";

const LAUNDRY_VARIANTS: CategoryVariantLike[] = [
  {
    id: "bulk-1",
    product_id: "prod-ll",
    name: "Loose Refill (Bulk Liquid)",
    pack_size: "Loose Refill (L)",
    sku: "TQR-LL-BULK-LOOSE",
    cost_price: 46.8,
    selling_price: 46.8,
    current_stock: 20,
  },
  {
    id: "ws-1l",
    product_id: "prod-ll",
    name: "1L (Wholesale WP)",
    pack_size: "1L",
    sku: "TQR-LL-WS-1L",
    cost_price: 50.3,
    selling_price: 58,
    current_stock: 6,
  },
  {
    id: "ws-5l",
    product_id: "prod-ll",
    name: "5L (Wholesale WP)",
    pack_size: "5L",
    sku: "TQR-LL-WS-5L",
    cost_price: 237.5,
    selling_price: 285,
    current_stock: 0,
  },
  {
    id: "ret-1l",
    product_id: "prod-ll",
    name: "1L (Retail WOP)",
    pack_size: "1L",
    sku: "TQR-LL-RET-1L",
    cost_price: 46.8,
    selling_price: 62,
    current_stock: 0,
  },
  {
    id: "ret-5l",
    product_id: "prod-ll",
    name: "5L (Retail WOP)",
    pack_size: "5L",
    sku: "TQR-LL-RET-5L",
    cost_price: 234,
    selling_price: 287,
    current_stock: 0,
  },
  {
    id: "rsl-25l",
    product_id: "prod-ll",
    name: "25L (Reseller WOP)",
    pack_size: "25L",
    sku: "TQR-LL-RSL-25L",
    cost_price: 1170,
    selling_price: 1300,
    current_stock: 0,
  },
  {
    id: "dw-250",
    product_id: "prod-dw",
    name: "250ml",
    pack_size: "250ml",
    sku: "TQR-DW-250M",
    cost_price: 26.78,
    selling_price: 45,
    current_stock: 4,
  },
  {
    id: "cmb-1",
    product_id: "prod-cmb",
    name: "2 L (4 items)",
    pack_size: "2 L (4 items)",
    sku: "TQR-TWLD-CMB-2L",
    cost_price: 124.93,
    selling_price: 200,
    current_stock: 4,
    is_combo: true,
  },
];

describe("variant category filtering and pricing", () => {
  it("classifies internal stock, category variants, and universal products cleanly", () => {
    expect(isInternalStockVariant(LAUNDRY_VARIANTS[0])).toBe(true);
    expect(getVariantCategory(LAUNDRY_VARIANTS[1])).toBe("wholesaler");
    expect(getVariantCategory(LAUNDRY_VARIANTS[3])).toBe("retailer");
    expect(getVariantCategory(LAUNDRY_VARIANTS[5])).toBe("reseller");
    expect(getVariantCategory(LAUNDRY_VARIANTS[6])).toBe("universal");
  });

  it("filters eligible products for each customer category and hides internal bulk tank", () => {
    const ws = filterVariantsForCustomerCategory(LAUNDRY_VARIANTS, "wholesaler");
    expect(ws.map((v) => v.id)).toEqual(["ws-1l", "ws-5l", "dw-250", "cmb-1"]);

    const ret = filterVariantsForCustomerCategory(LAUNDRY_VARIANTS, "retailer");
    expect(ret.map((v) => v.id)).toEqual(["ret-1l", "ret-5l", "dw-250", "cmb-1"]);

    const rsl = filterVariantsForCustomerCategory(LAUNDRY_VARIANTS, "reseller");
    expect(rsl.map((v) => v.id)).toEqual(["rsl-25l", "dw-250", "cmb-1"]);
  });

  it("maps matching pack sizes and prices when customer switches category", () => {
    const ret5L = findMatchingVariantForCategory(LAUNDRY_VARIANTS[2], LAUNDRY_VARIANTS, "retailer");
    expect(ret5L?.id).toBe("ret-5l");
    expect(getCategoryVariantSellingPrice(ret5L!, "retailer")).toBe(287);

    // Falls back to reseller's available pack on the same product when 5L isn't configured
    const rslMatch = findMatchingVariantForCategory(LAUNDRY_VARIANTS[2], LAUNDRY_VARIANTS, "reseller");
    expect(rslMatch?.id).toBe("rsl-25l");
    expect(getCategoryVariantSellingPrice(rslMatch!, "reseller")).toBe(1300);

    // Universal product stays selected seamlessly
    const universalMatch = findMatchingVariantForCategory(
      LAUNDRY_VARIANTS[6],
      LAUNDRY_VARIANTS,
      "reseller"
    );
    expect(universalMatch?.id).toBe("dw-250");
  });

  it("parses liquid pack liters accurately and ignores combos", () => {
    expect(parsePackLiters("500ml")).toBe(0.5);
    expect(parsePackLiters("1 Liter")).toBe(1);
    expect(parsePackLiters("5 Liters Can")).toBe(5);
    expect(parsePackLiters("2 L (4 items)", { isCombo: true })).toBeNull();
  });

  it("computes effective stock combining own batches, matching same-size sibling packs, and bulk liters", () => {
    // RET-1L has 0 direct stock, 6 sibling 1L packs on WS-1L, and 20L in bulk tank -> 26 units
    const ret1LStock = computeEffectiveVariantStock(LAUNDRY_VARIANTS[3], LAUNDRY_VARIANTS);
    expect(ret1LStock.ownStock).toBe(0);
    expect(ret1LStock.siblingPackStock).toBe(6);
    expect(ret1LStock.convertibleFromBulk).toBe(20);
    expect(ret1LStock.availableUnits).toBe(26);

    // RET-5L has 0 direct, 0 5L sibling, 20L bulk / 5L = 4 packs
    const ret5LStock = computeEffectiveVariantStock(LAUNDRY_VARIANTS[4], LAUNDRY_VARIANTS);
    expect(ret5LStock.availableUnits).toBe(4);
  });

  it("identifies categories supporting general order-level packaging (Retailer and Reseller)", () => {
    expect(supportsGeneralPackaging("retailer")).toBe(true);
    expect(supportsGeneralPackaging("reseller")).toBe(true);
    expect(supportsGeneralPackaging("wholesaler")).toBe(false);
  });

  it("recognizes Pouch and Bottle internal variants and pre-packed metadata", () => {
    const pouchInternal = {
      id: "stk-pch",
      product_id: "prod-dw",
      name: "250ml (Pre-Packed Pouch)",
      pack_size: "250ml",
      sku: "TQR-DW-STK-PCH-250ML",
      cost_price: 22,
      selling_price: 22,
      current_stock: 10,
    };
    const bottleInternal = {
      id: "stk-btl",
      product_id: "prod-ll",
      name: "1L (Pre-Packed Bottle)",
      pack_size: "1L",
      sku: "TQR-LL-STK-BTL-1L",
      cost_price: 55,
      selling_price: 55,
      current_stock: 5,
    };

    expect(isInternalStockVariant(pouchInternal)).toBe(true);
    expect(isInternalStockVariant(bottleInternal)).toBe(true);
    expect(resolveVariantPackagingType(pouchInternal)).toBe("pouch");
    expect(resolveVariantPackagingType(bottleInternal)).toBe("bottle");
    expect(
      resolveVariantPackagingType(LAUNDRY_VARIANTS[6], { "TQR-DW-250M": "bottle" })
    ).toBe("bottle");
  });

  it("handles 4-part TQR-[PROD]-[SIZE]-[CUST]-[PKG] SKUs and isolates Pouch vs Bottle stock", () => {
    const retPouch: CategoryVariantLike = {
      id: "dw-ret-pch",
      product_id: "prod-dw",
      name: "250ml (Retail WOP • Pouch)",
      pack_size: "250ml",
      sku: "TQR-DW-250ML-RET-PCH",
      cost_price: 22,
      selling_price: 38,
      current_stock: 0,
    };
    const wsPouch: CategoryVariantLike = {
      id: "dw-ws-pch",
      product_id: "prod-dw",
      name: "250ml (Wholesale WP • Pouch)",
      pack_size: "250ml",
      sku: "TQR-DW-250ML-WS-PCH",
      cost_price: 22,
      selling_price: 34,
      current_stock: 10,
    };
    const retBottle: CategoryVariantLike = {
      id: "dw-ret-btl",
      product_id: "prod-dw",
      name: "250ml (Retail WOP • Bottle)",
      pack_size: "250ml",
      sku: "TQR-DW-250ML-RET-BTL",
      cost_price: 26.78,
      selling_price: 45,
      current_stock: 4,
    };

    expect(getVariantCategory(retPouch)).toBe("retailer");
    expect(getVariantCategory(wsPouch)).toBe("wholesaler");
    expect(resolveVariantPackagingType(retPouch)).toBe("pouch");
    expect(resolveVariantPackagingType(retBottle)).toBe("bottle");
    expect(arePackagingTypesCompatible(retPouch, wsPouch)).toBe(true);
    expect(arePackagingTypesCompatible(retPouch, retBottle)).toBe(false);
    expect(formatVariantPackDisplay(retPouch)).toBe("250ml • Pouch");
    expect(formatVariantPackDisplay(retBottle)).toBe("250ml • Bottle");

    // Retailer 250ml Pouch shares Wholesaler 250ml Pouch (10), NOT Bottle (4)
    const pouchStock = computeEffectiveVariantStock(retPouch, [retPouch, wsPouch, retBottle]);
    expect(pouchStock.availableUnits).toBe(10);

    // Bottle does NOT borrow Pouch stock
    const bottleStock = computeEffectiveVariantStock(retBottle, [retPouch, wsPouch, retBottle]);
    expect(bottleStock.availableUnits).toBe(4);

    // Switching category prefers matching packaging (Pouch -> Pouch)
    const switchedToWs = findMatchingVariantForCategory(
      retPouch,
      [retBottle, wsPouch, { ...wsPouch, id: "dw-ws-btl", sku: "TQR-DW-250ML-WS-BTL", name: "250ml (Wholesale WP • Bottle)" }],
      "wholesaler"
    );
    expect(switchedToWs?.id).toBe("dw-ws-pch");
  });
});
