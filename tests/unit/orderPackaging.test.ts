import { describe, expect, it } from "vitest";
import { calculateInvoice } from "@/lib/calculations/money";
import {
  applyPackagingChargeToInvoiceTotals,
  computeGeneralPackagingCharge,
  computeOrderTotalWithPackaging,
  formatDocumentNotes,
  formatNotesWithPackaging,
  parseOrderDocumentMetadata,
  parsePackagingChargeAndNotes,
  resolveLineStockSource,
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
});
