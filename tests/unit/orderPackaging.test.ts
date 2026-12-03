import { describe, expect, it } from "vitest";
import { calculateInvoice } from "@/lib/calculations/money";
import {
  applyPackagingChargeToInvoiceTotals,
  computeEffectiveAllocUnitCost,
  computeGeneralPackagingCharge,
  computeOrderTotalWithPackaging,
  computeUnitPriceWithLinePackaging,
  deriveBaseUnitPriceFromOverride,
  formatDocumentNotes,
  formatNotesWithPackaging,
  parseOrderDocumentMetadata,
  parsePackagingChargeAndNotes,
  recalculateLinePriceForPackaging,
  resolveEffectiveInvoiceDate,
  resolveEffectivePaymentDate,
  resolveLinePackagingTotal,
  resolveLineStockSource,
  resolveLoadedLinePackaging,
  resolveShiftedDueDate,
} from "@/lib/orders/order-packaging";

describe("order-level general packaging for Retailer and Reseller", () => {
  it("applies general packaging charge once for Retailer and Reseller when taken, never for Wholesaler", () => {
    expect(
      computeGeneralPackagingCharge({
        category: "retailer",
        takePackaging: false,
        packagingCharge: 50,
      })
    ).toBe(0);

    expect(
      computeGeneralPackagingCharge({
        category: "retailer",
        takePackaging: true,
        packagingCharge: 50,
      })
    ).toBe(50);

    expect(
      computeGeneralPackagingCharge({
        category: "reseller",
        takePackaging: true,
        packagingCharge: 75.5,
      })
    ).toBe(75.5);

    expect(
      computeGeneralPackagingCharge({
        category: "wholesaler",
        takePackaging: true,
        packagingCharge: 50,
      })
    ).toBe(0);
  });

  it("encodes and parses packaging metadata from notes while keeping user notes clean", () => {
    const encodedWithNotes = formatNotesWithPackaging(45, "Deliver before 2 PM");
    expect(encodedWithNotes).toBe("[Packaging: 45.00]\nDeliver before 2 PM");
    expect(parsePackagingChargeAndNotes(encodedWithNotes)).toEqual({
      packagingCharge: 45,
      cleanNotes: "Deliver before 2 PM",
    });

    const encodedOnlyPkg = formatNotesWithPackaging(60, "");
    expect(encodedOnlyPkg).toBe("[Packaging: 60.00]");
    expect(parsePackagingChargeAndNotes(encodedOnlyPkg)).toEqual({
      packagingCharge: 60,
      cleanNotes: undefined,
    });

    // Re-encoding strips previous tag rather than duplicating
    expect(formatNotesWithPackaging(0, encodedWithNotes)).toBe("Deliver before 2 PM");
    expect(formatNotesWithPackaging(80, encodedWithNotes)).toBe(
      "[Packaging: 80.00]\nDeliver before 2 PM"
    );
  });

  it("computes order total cleanly across multiple products plus one general packaging cost", () => {
    const res = computeOrderTotalWithPackaging(
      [
        { quantity: 2, unit_price: 62 },
        { quantity: 1, unit_price: 287 },
      ],
      formatNotesWithPackaging(40, "Gate 2 delivery")
    );

    expect(res.productsSubtotal).toBe(411);
    expect(res.packagingCharge).toBe(40);
    expect(res.totalAmount).toBe(451);
    expect(res.cleanNotes).toBe("Gate 2 delivery");
  });

  it("applies general packaging charge onto Non-GST and GST invoice calculations safely", () => {
    const nonGstBase = calculateInvoice(
      [
        { quantity: 2, unitPrice: 62, discountPercent: 0, taxRatePercent: 0 },
        { quantity: 1, unitPrice: 287, discountPercent: 0, taxRatePercent: 0 },
      ],
      true
    );
    const nonGstWithPkg = applyPackagingChargeToInvoiceTotals(nonGstBase, 40, true);
    expect(nonGstWithPkg.productsSubtotal).toBe(411);
    expect(nonGstWithPkg.packagingCharge).toBe(40);
    expect(nonGstWithPkg.subtotal).toBe(451);
    expect(nonGstWithPkg.grandTotal).toBe(451);

    const gstBase = calculateInvoice(
      [{ quantity: 1, unitPrice: 287, discountPercent: 0, taxRatePercent: 18 }],
      true
    );
    const gstWithPkg = applyPackagingChargeToInvoiceTotals(gstBase, 40, true);
    // Items subtotal 287 + 18% GST (51.66) + general pkg 40 = 378.66 -> round to 379
    expect(gstWithPkg.productsSubtotal).toBe(287);
    expect(gstWithPkg.packagingCharge).toBe(40);
    expect(gstWithPkg.subtotal).toBe(327);
    expect(gstWithPkg.taxTotal).toBe(51.66);
    expect(gstWithPkg.roundOff).toBe(0.34);
    expect(gstWithPkg.grandTotal).toBe(379);
  });

  it("encodes and parses line-item stock source overrides alongside packaging charge without leaking raw headers", () => {
    const encoded = formatDocumentNotes({
      packagingCharge: 25,
      stockSources: { "oi-1": "bulk", "oi-2": "ready_made", "#0:v1": "bulk" },
      rawNotes: "Deliver at back gate",
    });
    expect(encoded).toContain("[Packaging: 25.00]");
    expect(encoded).toContain("[StockSource:");

    const parsedMeta = parseOrderDocumentMetadata(encoded);
    expect(parsedMeta.packagingCharge).toBe(25);
    expect(parsedMeta.stockSources).toEqual({
      "oi-1": "bulk",
      "oi-2": "ready_made",
      "#0:v1": "bulk",
    });
    expect(parsedMeta.cleanNotes).toBe("Deliver at back gate");

    expect(parsePackagingChargeAndNotes(encoded)).toEqual({
      packagingCharge: 25,
      cleanNotes: "Deliver at back gate",
    });

    expect(resolveLineStockSource(parsedMeta.stockSources, "oi-1", 0, "v1")).toBe("bulk");
    expect(resolveLineStockSource(parsedMeta.stockSources, "oi-2", 1, "v2")).toBe("ready_made");
    expect(resolveLineStockSource(parsedMeta.stockSources, "oi-999", 0, "v1")).toBe("bulk");
    expect(resolveLineStockSource(parsedMeta.stockSources, "oi-999", 5, "v9")).toBe("auto");

    // formatNotesWithPackaging preserves existing stockSources when updating charge
    const reWrapped = formatNotesWithPackaging(40, encoded);
    const reparsed = parseOrderDocumentMetadata(reWrapped);
    expect(reparsed.packagingCharge).toBe(40);
    expect(reparsed.stockSources["oi-1"]).toBe("bulk");
    expect(reparsed.cleanNotes).toBe("Deliver at back gate");
  });

  it("encodes, resolves, and converts per-row manual packaging into unit selling price cleanly", () => {
    // 1) Mixed 2-row Retailer order:
    // Row 0: 2 x 1L Laundry Liquid Fresh Pack with Rs 28 manual packaging -> +14/unit -> Rs 76.00 (line Rs 152.00)
    // Row 1: 1 x 5L Laundry Liquid Loose with Rs 0 packaging -> untouched Rs 287.00
    const row0Calc = recalculateLinePriceForPackaging({
      baseUnitPrice: 62,
      quantity: 2,
      packagingMode: "fresh_bulk",
      linePackagingTotal: 28,
      customerCategory: "retailer",
    });
    expect(row0Calc).toEqual({ activePackagingTotal: 28, unitPrice: 76 });

    const row1Calc = recalculateLinePriceForPackaging({
      baseUnitPrice: 287,
      quantity: 1,
      packagingMode: "loose",
      linePackagingTotal: 28, // Ignored automatically in "loose" mode
      customerCategory: "retailer",
    });
    expect(row1Calc).toEqual({ activePackagingTotal: 0, unitPrice: 287 });

    // Wholesaler never adds manual per-row packaging
    expect(
      recalculateLinePriceForPackaging({
        baseUnitPrice: 58,
        quantity: 2,
        packagingMode: "fresh_bulk",
        linePackagingTotal: 28,
        customerCategory: "wholesaler",
      })
    ).toEqual({ activePackagingTotal: 0, unitPrice: 58 });

    // Back-computing loose base price when unit_price is manually overridden
    expect(
      deriveBaseUnitPriceFromOverride({
        enteredUnitPrice: 80,
        quantity: 2,
        packagingMode: "fresh_bulk",
        linePackagingTotal: 28,
        customerCategory: "retailer",
      })
    ).toBe(66);

    // Notes serialization preserves [LinePkg], [StockSource], and clean user notes
    const encoded = formatDocumentNotes({
      packagingCharge: 0,
      stockSources: { "oi-0": "bulk", "oi-1": "bulk", "#0:v-1l": "bulk" },
      linePackagingTotals: { "oi-0": 28, "#0:v-1l": 28 },
      rawNotes: "Customer brought own 5L can",
    });
    expect(encoded).toContain("[LinePkg:");
    expect(encoded).toContain("[StockSource:");
    expect(encoded).not.toContain("[Packaging:");

    const parsed = parseOrderDocumentMetadata(encoded);
    expect(parsed.packagingCharge).toBe(0);
    expect(parsed.linePackagingTotals).toEqual({ "oi-0": 28, "#0:v-1l": 28 });
    expect(parsed.cleanNotes).toBe("Customer brought own 5L can");

    expect(resolveLinePackagingTotal(parsed.linePackagingTotals, "oi-0", 0, "v-1l")).toBe(28);
    expect(resolveLinePackagingTotal(parsed.linePackagingTotals, "oi-new", 0, "v-1l")).toBe(28);
    expect(resolveLinePackagingTotal(parsed.linePackagingTotals, "oi-1", 1, "v-5l")).toBe(0);

    // Loading saved order back into Invoice UI restores base unit price + mode + line packaging
    const loadedRow0 = resolveLoadedLinePackaging({
      linePackagingTotals: parsed.linePackagingTotals,
      itemId: "oi-0",
      index: 0,
      variantId: "v-1l",
      resolvedStockSource: "bulk",
      savedUnitPrice: 76,
      quantity: 2,
      customerCategory: "retailer",
      canUseBulk: true,
    });
    expect(loadedRow0).toEqual({
      packagingMode: "fresh_bulk",
      linePackagingTotal: 28,
      baseUnitPrice: 62,
      unitPrice: 76,
    });

    // Direct price helper
    expect(computeUnitPriceWithLinePackaging(62, 6, 21)).toBe(65.5);
  });

  it("adds pass-through packaging to Bulk Tank COGS without double-counting Ready-Made batches", () => {
    // Ready-made 1L Pouch batch ALREADY holds Rs 50.30 packed cost -> must stay Rs 50.30
    expect(
      computeEffectiveAllocUnitCost({
        batchCostPerUnit: 50.3,
        linePackagingTotal: 21,
        totalAllocatedQtyForLine: 6,
        isFromReadyMadeBatch: true,
      })
    ).toBe(50.3);

    // Bulk Tank 1L Fresh Pack: 2 packs = 2 L bulk @ Rs 46.80/L + Rs 28 manual bottles -> Rs 60.80/L COGS
    expect(
      computeEffectiveAllocUnitCost({
        batchCostPerUnit: 46.8,
        linePackagingTotal: 28,
        totalAllocatedQtyForLine: 2,
        isFromReadyMadeBatch: false,
      })
    ).toBe(60.8);

    // Bulk Tank 5L Fresh Pack: 2 packs = 10 L bulk @ Rs 46.80/L + Rs 20 bottles -> Rs 48.80/L (10 * 48.80 = 488 = 468 + 20)
    expect(
      computeEffectiveAllocUnitCost({
        batchCostPerUnit: 46.8,
        linePackagingTotal: 20,
        totalAllocatedQtyForLine: 10,
        isFromReadyMadeBatch: false,
      })
    ).toBe(48.8);
  });

  it("synchronizes order date across finalized invoice, due date, and same-day payment records", () => {
    const encoded = formatDocumentNotes({
      packagingCharge: 0,
      stockSources: { "oi-1": "ready_made" },
      linePackagingTotals: { "oi-1": 15 },
      syncedInvoiceDate: "2026-12-01",
      rawNotes: "Backdated delivery",
    });
    expect(encoded).toContain("[SyncedDate: 2026-12-01]");

    const parsed = parseOrderDocumentMetadata(encoded);
    expect(parsed.syncedInvoiceDate).toBe("2026-12-01");
    expect(parsed.cleanNotes).toBe("Backdated delivery");
    expect(parsePackagingChargeAndNotes(encoded).cleanNotes).toBe("Backdated delivery");

    expect(
      resolveEffectiveInvoiceDate({
        invoice_date: "2026-12-03",
        created_at: "2026-12-03T10:00:00Z",
        orders: { notes: encoded },
      })
    ).toBe("2026-12-01");

    expect(resolveShiftedDueDate("2026-12-18", "2026-12-03", "2026-12-01")).toBe("2026-12-16");

    // Same-day settlement payment shifts along with synced invoice date; separate late payment stays unchanged
    expect(
      resolveEffectivePaymentDate({
        payment_date: "2026-12-03",
        payment_allocations: [
          {
            invoices: {
              invoice_date: "2026-12-03",
              orders: { notes: encoded },
            },
          },
        ],
      })
    ).toBe("2026-12-01");

    expect(
      resolveEffectivePaymentDate({
        payment_date: "2026-12-05",
        payment_allocations: [
          {
            invoices: {
              invoice_date: "2026-12-03",
              orders: { notes: encoded },
            },
          },
        ],
      })
    ).toBe("2026-12-05");
  });
});
