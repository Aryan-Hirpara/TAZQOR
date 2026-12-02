import { parseComboRecipe } from "@/lib/products/combo-pack";
import { parseExpenseRow, RawExpenseDbRow } from "@/lib/expenses/expense-record";

export interface ReportInvoiceBatchRow {
  quantity_allocated?: number | string | null;
  cost_per_unit?: number | string | null;
  batches?: {
    cost_per_unit?: number | string | null;
  } | null;
}

export interface ReportInvoiceVariantMeta {
  id?: string | null;
  name?: string | null;
  pack_size?: string | null;
  sku?: string | null;
  cost_price?: number | string | null;
  products?: {
    id?: string | null;
    name?: string | null;
    image_url?: string | null;
  } | null;
}

export interface ReportInvoiceItemRow {
  id?: string;
  product_variant_id?: string | null;
  description?: string | null;
  quantity?: number | string | null;
  line_total?: number | string | null;
  product_variants?: ReportInvoiceVariantMeta | null;
  invoice_item_batches?: ReportInvoiceBatchRow[] | null;
}

export interface ReportInvoiceRow {
  id: string;
  grand_total?: number | string | null;
  status?: string | null;
  invoice_date?: string | null;
  created_at?: string | null;
  customers?: {
    name?: string | null;
    city?: string | null;
  } | null;
  invoice_items?: ReportInvoiceItemRow[] | null;
}

export interface ReportStockMovementRow {
  product_variant_id?: string | null;
  movement_type?: string | null;
  quantity?: number | string | null;
  reference_type?: string | null;
  created_at?: string | null;
  product_variants?: {
    id?: string | null;
    name?: string | null;
    pack_size?: string | null;
    sku?: string | null;
    products?: {
      name?: string | null;
      image_url?: string | null;
    } | null;
  } | null;
}

export interface ReportCatalogVariantMeta {
  id: string;
  name?: string | null;
  pack_size?: string | null;
  sku?: string | null;
  cost_price?: number | string | null;
  products?: {
    name?: string | null;
    image_url?: string | null;
  } | null;
}

export interface TopProductLine {
  key: string;
  name: string;
  sales: number;
  units: number;
  share: number;
  isCombo: boolean;
}

export interface InventoryUnitBreakdownRow {
  variantId: string;
  label: string;
  directUnits: number;
  comboUnits: number;
  totalSoldUnits: number;
  saleMovementUnits: number;
  adjustmentNetDeducted: number;
  netDeductedUnits: number;
}

export interface CitySalesRow {
  city: string;
  sales: number;
  salesCount: number;
  unitsSold: number;
  percentage: number;
}

export interface FinancialReportSummary {
  revenue: number;
  totalCogs: number;
  grossProfit: number;
  grossMarginPct: number;
  operatingExpenses: number;
  netProfit: number;
  netMarginPct: number;
  totalCollections: number;
  totalOutstanding: number;
  totalBillsCount: number;
  dispatchedCount: number;
  deliveredCount: number;
  topProducts: TopProductLine[];
  inventoryBreakdown: InventoryUnitBreakdownRow[];
  salesByCity: CitySalesRow[];
}

export function normalizeReportCityName(raw: string | null | undefined): string {
  const cleaned = String(raw || "").trim().replace(/\s+/g, " ");
  if (!cleaned) return "Unspecified";
  return cleaned
    .split(" ")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

export function formatProductVariantLabel(
  variant?: {
    name?: string | null;
    pack_size?: string | null;
    sku?: string | null;
    products?: { name?: string | null } | null;
  } | null,
  fallbackDescription?: string | null
): string {
  const prodName = (variant?.products?.name || "").trim();
  const packOrVar = (variant?.pack_size || variant?.name || "").trim();
  if (prodName && packOrVar) {
    return `${prodName} (${packOrVar})`;
  }
  if (prodName) {
    return prodName;
  }
  const desc = (fallbackDescription || "").trim();
  if (desc) return desc;
  return packOrVar || "Product";
}

export function computeFinancialReportMetrics(input: {
  invoices: ReportInvoiceRow[];
  expenses: RawExpenseDbRow[];
  payments: Array<{ amount?: number | string | null }>;
  orders: Array<{ status?: string | null }>;
  stockMovements: ReportStockMovementRow[];
  catalogVariants: ReportCatalogVariantMeta[];
}): FinancialReportSummary {
  const validInvoices = (input.invoices || []).filter(
    (i) => i.status !== "cancelled" && i.status !== "draft"
  );

  const revenue = validInvoices.reduce(
    (sum, inv) => sum + (Number(inv.grand_total) || 0),
    0
  );

  const catalogById = new Map<string, ReportCatalogVariantMeta>();
  for (const cv of input.catalogVariants || []) {
    if (cv?.id) catalogById.set(cv.id, cv);
  }

  let cogsSum = 0;
  const prodMap = new Map<
    string,
    { name: string; units: number; sales: number; isCombo: boolean }
  >();
  const soldUnitsMap = new Map<
    string,
    { label: string; directUnits: number; comboUnits: number }
  >();
  const cityMap = new Map<
    string,
    { sales: number; salesCount: number; unitsSold: number }
  >();

  const ensureSoldBucket = (
    variantId: string,
    labelMeta?: ReportCatalogVariantMeta | ReportInvoiceVariantMeta | null
  ) => {
    let bucket = soldUnitsMap.get(variantId);
    if (!bucket) {
      const catMeta = catalogById.get(variantId) || labelMeta;
      bucket = {
        label: formatProductVariantLabel(catMeta),
        directUnits: 0,
        comboUnits: 0,
      };
      soldUnitsMap.set(variantId, bucket);
    }
    return bucket;
  };

  for (const inv of validInvoices) {
    const items = inv.invoice_items || [];
    let invUnits = 0;

    for (const it of items) {
      const pv = it.product_variants || (it.product_variant_id ? catalogById.get(it.product_variant_id) : null);
      const comboRecipe = parseComboRecipe(pv?.products?.image_url);
      const isCombo = Boolean(comboRecipe && comboRecipe.length > 0);
      const qty = Number(it.quantity) || 0;
      const lineTotal = Number(it.line_total) || 0;
      invUnits += qty;

      const label = formatProductVariantLabel(pv, it.description);
      const mapKey = it.product_variant_id || label;
      const existingLine = prodMap.get(mapKey);
      if (existingLine) {
        existingLine.units += qty;
        existingLine.sales += lineTotal;
      } else {
        prodMap.set(mapKey, {
          name: label,
          units: qty,
          sales: lineTotal,
          isCombo,
        });
      }

      if (isCombo && comboRecipe) {
        for (const comp of comboRecipe) {
          const compQty = (Number(comp.quantity) || 1) * qty;
          const b = ensureSoldBucket(comp.variant_id);
          b.comboUnits += compQty;
        }
      } else if (it.product_variant_id) {
        const b = ensureSoldBucket(it.product_variant_id, pv);
        b.directUnits += qty;
      }

      const batchesAlloc = it.invoice_item_batches || [];
      if (batchesAlloc.length > 0) {
        for (const ba of batchesAlloc) {
          const allocQty = Number(ba.quantity_allocated) || 0;
          const unitCost =
            Number(ba.cost_per_unit) ||
            Number(ba.batches?.cost_per_unit) ||
            Number(pv?.cost_price) ||
            0;
          cogsSum += allocQty * unitCost;
        }
      } else {
        const fallbackCost = Number(pv?.cost_price) || 0;
        cogsSum += qty * fallbackCost;
      }
    }

    const city = normalizeReportCityName(inv.customers?.city);
    const cityEntry = cityMap.get(city) || {
      sales: 0,
      salesCount: 0,
      unitsSold: 0,
    };
    cityEntry.sales += Number(inv.grand_total) || 0;
    cityEntry.salesCount += 1;
    cityEntry.unitsSold += invUnits;
    cityMap.set(city, cityEntry);
  }

  // Track exact period inventory deductions from stock_movements
  const movementStats = new Map<
    string,
    { label: string; saleOutNet: number; adjOutNet: number }
  >();
  for (const m of input.stockMovements || []) {
    const vid = m.product_variant_id;
    if (!vid) continue;
    const catMeta = catalogById.get(vid) || m.product_variants;
    const existing = movementStats.get(vid) || {
      label: formatProductVariantLabel(catMeta),
      saleOutNet: 0,
      adjOutNet: 0,
    };
    const q = Number(m.quantity) || 0;
    const mType = String(m.movement_type || "");
    if (mType === "sale_out") {
      existing.saleOutNet += q;
    } else if (mType === "sales_return_in") {
      existing.saleOutNet -= q;
    } else if (
      mType === "adjustment_out" ||
      mType === "damage_out" ||
      mType === "expiry_out"
    ) {
      existing.adjOutNet += q;
    } else if (mType === "adjustment_in") {
      existing.adjOutNet -= q;
    }
    movementStats.set(vid, existing);
  }

  const allVariantIds = new Set<string>([
    ...soldUnitsMap.keys(),
    ...movementStats.keys(),
  ]);

  const inventoryBreakdown: InventoryUnitBreakdownRow[] = [];
  for (const vid of allVariantIds) {
    const sold = soldUnitsMap.get(vid);
    const mov = movementStats.get(vid);
    const label = sold?.label || mov?.label || "Product";
    const directUnits = Number((sold?.directUnits || 0).toFixed(3));
    const comboUnits = Number((sold?.comboUnits || 0).toFixed(3));
    const totalSoldUnits = Number((directUnits + comboUnits).toFixed(3));
    const saleMovementUnits = Number(
      ((mov ? mov.saleOutNet : totalSoldUnits) || 0).toFixed(3)
    );
    const adjustmentNetDeducted = Number((mov?.adjOutNet || 0).toFixed(3));
    const netDeductedUnits = Number(
      ((mov ? mov.saleOutNet + mov.adjOutNet : totalSoldUnits) || 0).toFixed(3)
    );

    if (totalSoldUnits === 0 && saleMovementUnits === 0 && adjustmentNetDeducted === 0) {
      continue;
    }

    inventoryBreakdown.push({
      variantId: vid,
      label,
      directUnits,
      comboUnits,
      totalSoldUnits,
      saleMovementUnits,
      adjustmentNetDeducted,
      netDeductedUnits,
    });
  }
  inventoryBreakdown.sort(
    (a, b) =>
      b.netDeductedUnits - a.netDeductedUnits || b.totalSoldUnits - a.totalSoldUnits
  );

  const totalProdSales =
    Array.from(prodMap.values()).reduce((s, p) => s + p.sales, 0) || revenue || 1;
  const topProducts: TopProductLine[] = Array.from(prodMap.entries())
    .map(([key, data]) => ({
      key,
      name: data.name,
      sales: data.sales,
      units: Number(data.units.toFixed(3)),
      share: Number(((data.sales / totalProdSales) * 100).toFixed(1)),
      isCombo: data.isCombo,
    }))
    .sort((a, b) => b.sales - a.sales || b.units - a.units);

  const totalCitySales =
    Array.from(cityMap.values()).reduce((s, c) => s + c.sales, 0) || revenue || 1;
  const salesByCity: CitySalesRow[] = Array.from(cityMap.entries())
    .map(([city, data]) => ({
      city,
      sales: data.sales,
      salesCount: data.salesCount,
      unitsSold: Number(data.unitsSold.toFixed(3)),
      percentage: Number(((data.sales / totalCitySales) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.sales - a.sales || b.salesCount - a.salesCount);

  const operatingExpenses = (input.expenses || []).reduce(
    (sum, e) => sum + (Number(parseExpenseRow(e).amount) || 0),
    0
  );
  const totalCollections = (input.payments || []).reduce(
    (sum, p) => sum + (Number(p.amount) || 0),
    0
  );

  const dispatchedCount = (input.orders || []).filter(
    (o) => o.status === "dispatched"
  ).length;
  const deliveredCount = (input.orders || []).filter(
    (o) => o.status === "delivered"
  ).length;

  const grossProfit = revenue - cogsSum;
  const grossMarginPct =
    revenue > 0 ? Number(((grossProfit / revenue) * 100).toFixed(1)) : 0;
  const netProfit = grossProfit - operatingExpenses;
  const netMarginPct =
    revenue > 0 ? Number(((netProfit / revenue) * 100).toFixed(1)) : 0;
  const totalOutstanding = Math.max(0, revenue - totalCollections);

  return {
    revenue,
    totalCogs: cogsSum,
    grossProfit,
    grossMarginPct,
    operatingExpenses,
    netProfit,
    netMarginPct,
    totalCollections,
    totalOutstanding,
    totalBillsCount: validInvoices.length,
    dispatchedCount,
    deliveredCount,
    topProducts,
    inventoryBreakdown,
    salesByCity,
  };
}
