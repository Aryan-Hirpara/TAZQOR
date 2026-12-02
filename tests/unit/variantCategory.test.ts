import { describe, expect, it } from "vitest";
import {
  type CategoryVariantLike,
  arePackagingTypesCompatible,
  computeEffectiveVariantStock,
  computeStockAvailabilityBySource,
  filterVariantsForCustomerCategory,
  findMatchingVariantForCategory,
  formatVariantPackDisplay,
  getCategoryVariantCostPrice,
  getCategoryVariantSellingPrice,
  getLineStockAndCostForSource,
  getVariantCategory,
  isInternalStockVariant,
  isPhysicalReadyVariant,
  parsePackLiters,
  resolveDefaultLineStockSource,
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

  it("filters and prices unified physical variants TQR-[PROD]-[SIZE]-[PCH|BTL] across customer categories", () => {
    const ll1L: CategoryVariantLike = {
      id: "ll-1l",
      product_id: "prod-ll",
      name: "1L (Pouch)",
      pack_size: "1L",
      sku: "TQR-LL-1L-PCH",
      cost_price: 46.8,
      selling_price: 62,
      wholesale_price: 58,
      wholesale_cost: 50.3,
      retail_price: 62,
      retail_cost: 46.8,
      reseller_price: 62,
      reseller_cost: 46.8,
      current_stock: 6,
      packaging_type: "pouch",
    };
    const ll10L: CategoryVariantLike = {
      id: "ll-10l",
      product_id: "prod-ll",
      name: "10L (Pouch)",
      pack_size: "10L",
      sku: "TQR-LL-10L-PCH",
      cost_price: 468,
      selling_price: 538,
      retail_price: 538,
      retail_cost: 468,
      current_stock: 0,
      packaging_type: "pouch",
    };
    const ll25L: CategoryVariantLike = {
      id: "ll-25l",
      product_id: "prod-ll",
      name: "25L (Pouch)",
      pack_size: "25L",
      sku: "TQR-LL-25L-PCH",
      cost_price: 1170,
      selling_price: 1300,
      reseller_price: 1300,
      reseller_cost: 1170,
      current_stock: 0,
      packaging_type: "pouch",
    };
    const dw250: CategoryVariantLike = {
      id: "dw-250",
      product_id: "prod-dw",
      name: "250ml (Bottle)",
      pack_size: "250ml",
      sku: "TQR-DW-250ML-BTL",
      cost_price: 26.78,
      selling_price: 45,
      retail_price: 45,
      retail_cost: 26.78,
      current_stock: 4,
      packaging_type: "bottle",
    };

    const catalog = [ll1L, ll10L, ll25L, dw250];

    expect(filterVariantsForCustomerCategory(catalog, "wholesaler").map((v) => v.sku)).toEqual([
      "TQR-LL-1L-PCH",
    ]);
    expect(filterVariantsForCustomerCategory(catalog, "retailer").map((v) => v.sku)).toEqual([
      "TQR-LL-1L-PCH",
      "TQR-LL-10L-PCH",
      "TQR-DW-250ML-BTL",
    ]);
    expect(filterVariantsForCustomerCategory(catalog, "reseller").map((v) => v.sku)).toEqual([
      "TQR-LL-1L-PCH",
      "TQR-LL-25L-PCH",
    ]);

    expect(getCategoryVariantSellingPrice(ll1L, "wholesaler")).toBe(58);
    expect(getCategoryVariantCostPrice(ll1L, "wholesaler")).toBe(50.3);
    expect(getCategoryVariantSellingPrice(ll1L, "retailer")).toBe(62);
    expect(getCategoryVariantCostPrice(ll1L, "retailer")).toBe(46.8);

    // Switching category keeps the SAME physical 1L Pouch variant ID
    expect(findMatchingVariantForCategory(ll1L, catalog, "retailer")?.id).toBe("ll-1l");
    // Switching a Retailer-only 10L pack to Wholesaler falls back to Wholesale-eligible 1L pack
    expect(findMatchingVariantForCategory(ll10L, catalog, "wholesaler")?.id).toBe("ll-1l");
  });

  it("distinguishes physical ready-made stock variants from bulk-only category rate entries and resolves dynamic stock sources", () => {
    const bulkTank: CategoryVariantLike = {
      id: "ll-bulk",
      product_id: "prod-ll",
      name: "Loose Refill (Bulk Liquid)",
      pack_size: "Loose Refill (L)",
      sku: "TQR-LL-BULK-LOOSE",
      cost_price: 46.8,
      selling_price: 46.8,
      current_stock: 20,
    };
    const ll1L: CategoryVariantLike = {
      id: "ll-1l",
      product_id: "prod-ll",
      name: "1L (Pouch)",
      pack_size: "1L",
      sku: "TQR-LL-1L-PCH",
      cost_price: 50.3,
      selling_price: 62,
      wholesale_price: 58,
      wholesale_cost: 50.3,
      retail_price: 62,
      retail_cost: 46.8,
      reseller_price: 62,
      reseller_cost: 46.8,
      current_stock: 6,
      packaging_type: "pouch",
      is_pre_packed: true,
      has_batches: true,
    };
    const ll5L: CategoryVariantLike = {
      id: "ll-5l",
      product_id: "prod-ll",
      name: "5L (Pouch)",
      pack_size: "5L",
      sku: "TQR-LL-5L-PCH",
      cost_price: 234,
      selling_price: 287,
      wholesale_price: 285,
      wholesale_cost: 237.5,
      retail_price: 287,
      retail_cost: 234,
      current_stock: 0,
      packaging_type: "pouch",
      is_pre_packed: false,
      has_batches: false,
    };
    const dwBottle: CategoryVariantLike = {
      id: "dw-btl",
      product_id: "prod-dw",
      name: "250ml (Bottle)",
      pack_size: "250ml",
      sku: "TQR-DW-250ML-BTL",
      cost_price: 26.78,
      selling_price: 45,
      retail_price: 45,
      retail_cost: 26.78,
      current_stock: 4,
      packaging_type: "bottle",
    };

    const catalog = [bulkTank, ll1L, ll5L, dwBottle];

    expect(isPhysicalReadyVariant(ll1L)).toBe(true);
    expect(isPhysicalReadyVariant(dwBottle)).toBe(true);
    expect(isPhysicalReadyVariant(ll5L)).toBe(false); // Pure category rate entry (0 pouches)
    expect(isPhysicalReadyVariant(bulkTank)).toBe(false); // Internal bulk tank

    const avail1L = computeStockAvailabilityBySource(ll1L, catalog);
    expect(avail1L.readyMadeStock).toBe(6);
    expect(avail1L.bulkLiters).toBe(20);
    expect(avail1L.convertibleFromBulk).toBe(20);
    expect(avail1L.supportsReadyMadeToggle).toBe(true);

    const avail5L = computeStockAvailabilityBySource(ll5L, catalog);
    expect(avail5L.readyMadeStock).toBe(0);
    expect(avail5L.convertibleFromBulk).toBe(4);
    expect(avail5L.supportsReadyMadeToggle).toBe(false);

    // Defaults: Wholesaler 1L -> ready_made; Retailer 1L -> bulk (even with packaging);
    // 5L -> bulk; Dish Wash Bottle without bulk tank -> ready_made
    expect(
      resolveDefaultLineStockSource({ variant: ll1L, allCatalogVariants: catalog, customerCategory: "wholesaler" })
    ).toBe("ready_made");
    expect(
      resolveDefaultLineStockSource({ variant: ll1L, allCatalogVariants: catalog, customerCategory: "retailer" })
    ).toBe("bulk");
    expect(
      resolveDefaultLineStockSource({ variant: ll5L, allCatalogVariants: catalog, customerCategory: "wholesaler" })
    ).toBe("bulk");
    expect(
      resolveDefaultLineStockSource({ variant: dwBottle, allCatalogVariants: catalog, customerCategory: "retailer" })
    ).toBe("ready_made");

    // Cost and available units match selected stock source strictly
    const readyCheck = getLineStockAndCostForSource({
      variant: ll1L,
      allCatalogVariants: catalog,
      customerCategory: "retailer",
      stockSource: "ready_made",
    });
    expect(readyCheck.availableUnits).toBe(6);
    expect(readyCheck.costPrice).toBe(50.3);

    const bulkCheck = getLineStockAndCostForSource({
      variant: ll1L,
      allCatalogVariants: catalog,
      customerCategory: "retailer",
      stockSource: "bulk",
    });
    expect(bulkCheck.availableUnits).toBe(20);
    expect(bulkCheck.costPrice).toBe(46.8);
  });
});
