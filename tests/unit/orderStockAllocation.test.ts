import { describe, expect, it } from "vitest";
import {
  type AllocationBatchPoolItem,
  type AllocationVariantMeta,
  allocateOrderDeliveryStock,
  attachStockSourcePreferences,
} from "@/lib/orders/order-stock-allocation";

describe("order delivery stock allocation", () => {
  it("deducts from direct variant first, then sibling same-size packs, then bulk liquid liters", () => {
    const ws1L: AllocationVariantMeta = {
      id: "ws-1l",
      product_id: "prod-ll",
      sku: "TQR-LL-WS-1L",
      name: "1L (Wholesale WP)",
      pack_size: "1L",
      product_name: "Laundry Liquid",
    };
    const ret1L: AllocationVariantMeta = {
      id: "ret-1l",
      product_id: "prod-ll",
      sku: "TQR-LL-RET-1L",
      name: "1L (Retail WOP)",
      pack_size: "1L",
      product_name: "Laundry Liquid",
    };
    const ret5L: AllocationVariantMeta = {
      id: "ret-5l",
      product_id: "prod-ll",
      sku: "TQR-LL-RET-5L",
      name: "5L (Retail WOP)",
      pack_size: "5L",
      product_name: "Laundry Liquid",
    };
    const bulk: AllocationVariantMeta = {
      id: "bulk-ll",
      product_id: "prod-ll",
      sku: "TQR-LL-BULK-LOOSE",
      name: "Loose Refill (Bulk Liquid)",
      pack_size: "Loose Refill (L)",
      product_name: "Laundry Liquid",
    };

    const variantMetaById = new Map([ws1L, ret1L, ret5L, bulk].map((v) => [v.id, v]));
    const variantsByProductId = new Map([["prod-ll", [ws1L, ret1L, ret5L, bulk]]]);

    const batchesByVariant = new Map<string, AllocationBatchPoolItem[]>([
      ["ws-1l", [{ batch_id: "b-ws1", product_variant_id: "ws-1l", remaining: 3 }]],
      ["ret-1l", [{ batch_id: "b-ret1", product_variant_id: "ret-1l", remaining: 2 }]],
      ["bulk-ll", [{ batch_id: "b-bulk", product_variant_id: "bulk-ll", remaining: 20 }]],
    ]);

    // Order 7x 1L (Retail) + 2x 5L (Retail):
    // 1L takes: 2 direct (ret-1l) + 3 sibling (ws-1l) + 2L bulk (bulk-ll) = 7 packs
    // 5L takes: 10L from remaining 18L bulk (bulk-ll) = 2 packs, leaving 8L bulk
    const result = allocateOrderDeliveryStock({
      deductions: [
        { invoiceItemId: "oi-1", targetVariantId: "ret-1l", quantity: 7, isComboComponent: false },
        { invoiceItemId: "oi-2", targetVariantId: "ret-5l", quantity: 2, isComboComponent: false },
      ],
      variantMetaById,
      variantsByProductId,
      batchesByVariant,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.movements).toEqual([
      {
        invoiceItemId: "oi-1",
        targetVariantId: "ret-1l",
        actualVariantId: "ret-1l",
        batchId: "b-ret1",
        quantity: 2,
        isComboComponent: false,
        sourceKind: "direct",
      },
      {
        invoiceItemId: "oi-1",
        targetVariantId: "ret-1l",
        actualVariantId: "ws-1l",
        batchId: "b-ws1",
        quantity: 3,
        isComboComponent: false,
        sourceKind: "sibling_pack",
      },
      {
        invoiceItemId: "oi-1",
        targetVariantId: "ret-1l",
        actualVariantId: "bulk-ll",
        batchId: "b-bulk",
        quantity: 2,
        isComboComponent: false,
        sourceKind: "bulk_liquid",
      },
      {
        invoiceItemId: "oi-2",
        targetVariantId: "ret-5l",
        actualVariantId: "bulk-ll",
        batchId: "b-bulk",
        quantity: 10,
        isComboComponent: false,
        sourceKind: "bulk_liquid",
      },
    ]);
  });

  it("returns readable error when total direct, sibling, and bulk stock is insufficient", () => {
    const rsl25: AllocationVariantMeta = {
      id: "rsl-25l",
      product_id: "prod-ll",
      sku: "TQR-LL-RSL-25L",
      name: "25L (Reseller WOP)",
      pack_size: "25L",
      product_name: "Laundry Liquid",
    };
    const bulk: AllocationVariantMeta = {
      id: "bulk-ll",
      product_id: "prod-ll",
      sku: "TQR-LL-BULK-LOOSE",
      name: "Loose Refill (Bulk Liquid)",
      pack_size: "Loose Refill (L)",
      product_name: "Laundry Liquid",
    };

    const result = allocateOrderDeliveryStock({
      deductions: [
        { invoiceItemId: "oi-1", targetVariantId: "rsl-25l", quantity: 2, isComboComponent: false },
      ],
      variantMetaById: new Map([
        ["rsl-25l", rsl25],
        ["bulk-ll", bulk],
      ]),
      variantsByProductId: new Map([["prod-ll", [rsl25, bulk]]]),
      batchesByVariant: new Map([
        ["bulk-ll", [{ batch_id: "b-bulk", product_variant_id: "bulk-ll", remaining: 25 }]],
      ]),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('Laundry Liquid (25L)');
      expect(result.error).toContain("Short by 1 pack(s)");
    }
  });

  it("does not deduct sealed Bottle inventory to fulfill a Pouch order (and vice versa)", () => {
    const retPouch: AllocationVariantMeta = {
      id: "dw-ret-pch",
      product_id: "prod-dw",
      sku: "TQR-DW-250ML-RET-PCH",
      name: "250ml (Retail WOP • Pouch)",
      pack_size: "250ml",
      product_name: "Dish wash ( lemon )",
    };
    const wsBottle: AllocationVariantMeta = {
      id: "dw-ws-btl",
      product_id: "prod-dw",
      sku: "TQR-DW-250ML-WS-BTL",
      name: "250ml (Wholesale WP • Bottle)",
      pack_size: "250ml",
      product_name: "Dish wash ( lemon )",
    };

    const result = allocateOrderDeliveryStock({
      deductions: [
        { invoiceItemId: "oi-1", targetVariantId: "dw-ret-pch", quantity: 2, isComboComponent: false },
      ],
      variantMetaById: new Map([
        ["dw-ret-pch", retPouch],
        ["dw-ws-btl", wsBottle],
      ]),
      variantsByProductId: new Map([["prod-dw", [retPouch, wsBottle]]]),
      batchesByVariant: new Map([
        ["dw-ws-btl", [{ batch_id: "b-btl", product_variant_id: "dw-ws-btl", remaining: 10 }]],
      ]),
    });

    expect(result.ok).toBe(false);
  });

  it("honors explicit bulk vs ready_made stock sources on mixed ready-pouch and bulk-liquid products", () => {
    const ll1L: AllocationVariantMeta = {
      id: "ll-1l",
      product_id: "prod-ll",
      sku: "TQR-LL-1L-PCH",
      name: "1L (Pouch)",
      pack_size: "1L",
      product_name: "Laundry Liquid",
      packaging_type: "pouch",
    };
    const llBulk: AllocationVariantMeta = {
      id: "ll-bulk",
      product_id: "prod-ll",
      sku: "TQR-LL-BULK-LOOSE",
      name: "Loose Refill (Bulk Liquid)",
      pack_size: "Loose Refill (L)",
      product_name: "Laundry Liquid",
    };

    const variantMetaById = new Map([ll1L, llBulk].map((v) => [v.id, v]));
    const variantsByProductId = new Map([["prod-ll", [ll1L, llBulk]]]);

    // Case 1: Custom manual packaging ("bulk") deducts ONLY from Bulk Tank even when 6 ready pouches exist
    const bulkOnlyRes = allocateOrderDeliveryStock({
      deductions: [
        {
          invoiceItemId: "oi-bulk",
          targetVariantId: "ll-1l",
          quantity: 2,
          isComboComponent: false,
          preferredSource: "bulk",
        },
      ],
      variantMetaById,
      variantsByProductId,
      batchesByVariant: new Map([
        ["ll-1l", [{ batch_id: "b-1l", product_variant_id: "ll-1l", remaining: 6 }]],
        ["ll-bulk", [{ batch_id: "b-bulk", product_variant_id: "ll-bulk", remaining: 10 }]],
      ]),
    });
    expect(bulkOnlyRes.ok).toBe(true);
    if (bulkOnlyRes.ok) {
      expect(bulkOnlyRes.movements).toEqual([
        {
          invoiceItemId: "oi-bulk",
          targetVariantId: "ll-1l",
          actualVariantId: "ll-bulk",
          batchId: "b-bulk",
          quantity: 2,
          isComboComponent: false,
          sourceKind: "bulk_liquid",
        },
      ]);
    }

    // Case 2: Checked "ready_made" deducts ONLY from ready-made 1L pouch batch, leaving Bulk Tank untouched
    const readyOnlyRes = allocateOrderDeliveryStock({
      deductions: [
        {
          invoiceItemId: "oi-ready",
          targetVariantId: "ll-1l",
          quantity: 3,
          isComboComponent: false,
          preferredSource: "ready_made",
        },
      ],
      variantMetaById,
      variantsByProductId,
      batchesByVariant: new Map([
        ["ll-1l", [{ batch_id: "b-1l", product_variant_id: "ll-1l", remaining: 6 }]],
        ["ll-bulk", [{ batch_id: "b-bulk", product_variant_id: "ll-bulk", remaining: 10 }]],
      ]),
    });
    expect(readyOnlyRes.ok).toBe(true);
    if (readyOnlyRes.ok) {
      expect(readyOnlyRes.movements).toEqual([
        {
          invoiceItemId: "oi-ready",
          targetVariantId: "ll-1l",
          actualVariantId: "ll-1l",
          batchId: "b-1l",
          quantity: 3,
          isComboComponent: false,
          sourceKind: "direct",
        },
      ]);
    }

    // Case 3: "ready_made" fails clearly when requesting 8 ready-made pouches while only 6 exist (does not secretly eat Bulk Tank)
    const shortReadyRes = allocateOrderDeliveryStock({
      deductions: [
        {
          invoiceItemId: "oi-ready-short",
          targetVariantId: "ll-1l",
          quantity: 8,
          isComboComponent: false,
          preferredSource: "ready_made",
        },
      ],
      variantMetaById,
      variantsByProductId,
      batchesByVariant: new Map([
        ["ll-1l", [{ batch_id: "b-1l", product_variant_id: "ll-1l", remaining: 6 }]],
        ["ll-bulk", [{ batch_id: "b-bulk", product_variant_id: "ll-bulk", remaining: 50 }]],
      ]),
    });
    expect(shortReadyRes.ok).toBe(false);
    if (!shortReadyRes.ok) {
      expect(shortReadyRes.error).toContain("Insufficient ready-made stock");
    }

    // Case 4: attachStockSourcePreferences preserves combo components as undefined/auto
    const attached = attachStockSourcePreferences(
      [
        { invoiceItemId: "oi-1", targetVariantId: "ll-1l", quantity: 1, isComboComponent: false },
        { invoiceItemId: "oi-2", targetVariantId: "ll-1l", quantity: 1, isComboComponent: true },
      ],
      [
        { id: "oi-1", product_variant_id: "ll-1l" },
        { id: "oi-2", product_variant_id: "cmb-1" },
      ],
      { "oi-1": "bulk", "oi-2": "ready_made" }
    );
    expect(attached[0].preferredSource).toBe("bulk");
    expect(attached[1].preferredSource).toBeUndefined();
  });
});
