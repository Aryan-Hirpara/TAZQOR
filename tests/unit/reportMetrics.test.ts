import { describe, expect, it } from "vitest";
import { encodeComboRecipe } from "@/lib/products/combo-pack";
import {
  computeFinancialReportMetrics,
  formatProductVariantLabel,
  normalizeReportCityName,
  type ReportCatalogVariantMeta,
  type ReportInvoiceRow,
  type ReportStockMovementRow,
} from "@/lib/reports/report-metrics";

describe("financial report metrics and inventory reconciliation", () => {
  const catalogVariants: ReportCatalogVariantMeta[] = [
    {
      id: "v-tc",
      name: "500ml",
      pack_size: "500ml",
      sku: "TQR-TC-500M",
      products: { name: "Toilet cleaner" },
    },
    {
      id: "v-dw",
      name: "250ml",
      pack_size: "250ml",
      sku: "TQR-DW-250M",
      products: { name: "Dish wash ( lemon )" },
    },
    {
      id: "v-wp",
      name: "1L",
      pack_size: "1L",
      sku: "TQR-WP-1L",
      products: { name: "White Phenyl ( kapur )" },
    },
    {
      id: "v-ls",
      name: "250ml",
      pack_size: "250ml",
      sku: "TQR-LS-250M",
      products: { name: "Liquid soap ( lavender )" },
    },
    {
      id: "v-cmb",
      name: "2 L (4 items)",
      pack_size: "2 L (4 items)",
      sku: "TQR-TWLD-CMB-2L",
      products: {
        name: "TC-WP-LS-DW",
        image_url: encodeComboRecipe([
          { variant_id: "v-tc", quantity: 1 },
          { variant_id: "v-wp", quantity: 1 },
          { variant_id: "v-ls", quantity: 1 },
          { variant_id: "v-dw", quantity: 1 },
        ]),
      },
    },
  ];

  it("never falls back to 'Product' when invoice_items.description is null and aggregates city sales counts", () => {
    const invoices: ReportInvoiceRow[] = [
      {
        id: "inv-1",
        grand_total: 1000,
        status: "finalized",
        customers: { name: "A", city: "junagadh" },
        invoice_items: [
          {
            product_variant_id: "v-cmb",
            description: null,
            quantity: 5,
            line_total: 1000,
            product_variants: {
              ...catalogVariants[4],
              cost_price: 124.93,
            },
          },
        ],
      },
      {
        id: "inv-2",
        grand_total: 260,
        status: "finalized",
        customers: { name: "B", city: "JUNAGADH" },
        invoice_items: [
          {
            product_variant_id: "v-tc",
            description: null,
            quantity: 2,
            line_total: 120,
            product_variants: { ...catalogVariants[0], cost_price: 34.5 },
          },
          {
            product_variant_id: "v-wp",
            description: "White Phenyl ( kapur ) (1L)",
            quantity: 1,
            line_total: 60,
            product_variants: { ...catalogVariants[2], cost_price: 30.95 },
          },
          {
            product_variant_id: "v-dw",
            description: "Dish wash ( lemon ) (250ml)",
            quantity: 2,
            line_total: 80,
            product_variants: { ...catalogVariants[1], cost_price: 26.78 },
          },
        ],
      },
      {
        id: "inv-3",
        grand_total: 200,
        status: "finalized",
        customers: { name: "C", city: " Surat " },
        invoice_items: [
          {
            product_variant_id: "v-cmb",
            description: "TC-WP-LS-DW (2 L (4 items))",
            quantity: 1,
            line_total: 200,
            product_variants: {
              ...catalogVariants[4],
              cost_price: 124.93,
            },
          },
        ],
      },
    ];

    const stockMovements: ReportStockMovementRow[] = [
      { product_variant_id: "v-tc", movement_type: "sale_out", quantity: 8 },
      { product_variant_id: "v-tc", movement_type: "adjustment_out", quantity: 3 },
      { product_variant_id: "v-dw", movement_type: "sale_out", quantity: 8 },
      { product_variant_id: "v-wp", movement_type: "sale_out", quantity: 7 },
      { product_variant_id: "v-wp", movement_type: "adjustment_in", quantity: 2 },
      { product_variant_id: "v-ls", movement_type: "sale_out", quantity: 6 },
    ];

    const result = computeFinancialReportMetrics({
      invoices,
      expenses: [{ id: "e1", amount: 1500, expense_date: "2026-11-01" }],
      payments: [{ amount: 1260 }],
      orders: [{ status: "delivered" }, { status: "dispatched" }],
      stockMovements,
      catalogVariants,
    });

    expect(result.topProducts.some((p) => p.name === "Product")).toBe(false);
    expect(result.topProducts).toEqual([
      {
        key: "v-cmb",
        name: "TC-WP-LS-DW (2 L (4 items))",
        units: 6,
        sales: 1200,
        share: 82.2,
        isCombo: true,
      },
      {
        key: "v-tc",
        name: "Toilet cleaner (500ml)",
        units: 2,
        sales: 120,
        share: 8.2,
        isCombo: false,
      },
      {
        key: "v-dw",
        name: "Dish wash ( lemon ) (250ml)",
        units: 2,
        sales: 80,
        share: 5.5,
        isCombo: false,
      },
      {
        key: "v-wp",
        name: "White Phenyl ( kapur ) (1L)",
        units: 1,
        sales: 60,
        share: 4.1,
        isCombo: false,
      },
    ]);

    // Check inventory stock breakdown reconciles direct + combo + adjustments
    const tcRow = result.inventoryBreakdown.find((r) => r.variantId === "v-tc");
    expect(tcRow).toMatchObject({
      directUnits: 2,
      comboUnits: 6,
      totalSoldUnits: 8,
      adjustmentNetDeducted: 3,
      netDeductedUnits: 11,
    });
    const lsRow = result.inventoryBreakdown.find((r) => r.variantId === "v-ls");
    expect(lsRow).toMatchObject({
      directUnits: 0,
      comboUnits: 6,
      totalSoldUnits: 6,
      netDeductedUnits: 6,
    });

    // City normalization & sales counts
    expect(result.salesByCity).toEqual([
      { city: "Junagadh", sales: 1260, salesCount: 2, unitsSold: 10, percentage: 86.3 },
      { city: "Surat", sales: 200, salesCount: 1, unitsSold: 1, percentage: 13.7 },
    ]);

    // Signed netProfit (loss when operating expenses > gross profit)
    expect(result.grossProfit).toBeGreaterThan(0);
    expect(result.netProfit).toBeLessThan(0);
  });

  it("normalizes multi-word city casing cleanly", () => {
    expect(normalizeReportCityName("  new  delhi ")).toBe("New Delhi");
    expect(normalizeReportCityName("")).toBe("Unspecified");
    expect(formatProductVariantLabel(null, null)).toBe("Product");
  });

  it("prioritizes allocation cost_per_unit over batch cost_per_unit for pass-through bulk packaging COGS", () => {
    const metrics = computeFinancialReportMetrics({
      invoices: [
        {
          id: "inv-bulk-pkg",
          status: "finalized",
          grand_total: 152, // 2 x (Rs 62 base + Rs 14 pkg) = Rs 152
          invoice_items: [
            {
              id: "ii-1",
              product_variant_id: "v-1l",
              quantity: 2,
              line_total: 152,
              product_variants: {
                id: "v-1l",
                pack_size: "1L",
                cost_price: 50.3,
                products: { id: "p-ll", name: "Laundry Liquid" },
              },
              invoice_item_batches: [
                {
                  quantity_allocated: 2, // 2 L from bulk tank
                  cost_per_unit: 60.8, // 46.80/L + (28 / 2 L) pass-through pkg
                  batches: { cost_per_unit: 46.8 },
                },
              ],
            },
          ],
        },
      ],
      expenses: [],
      payments: [],
      orders: [],
      stockMovements: [],
      catalogVariants: [],
    });

    // COGS = 2 * 60.80 = 121.60; Sales = 152; Profit = 30.40 (= 2 * (62 - 46.80), zero profit/loss on Rs 28 pkg!)
    expect(metrics.totalCogs).toBeCloseTo(121.6, 2);
    expect(metrics.grossProfit).toBeCloseTo(30.4, 2);
  });
});
