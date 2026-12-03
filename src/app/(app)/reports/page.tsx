"use client";

import { useState, useEffect } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { TopHeader } from "@/components/layout/TopHeader";
import { formatINR } from "@/lib/formatting/currency";
import { toIstYMD, toLocalYMD } from "@/lib/formatting/dates";
import { MobileSalesAnalyzing } from "@/components/dashboard/MobileSalesAnalyzing";
import { createClient } from "@/lib/supabase/client";
import {
  computeFinancialReportMetrics,
  type CitySalesRow,
  type InventoryUnitBreakdownRow,
  type ReportCatalogVariantMeta,
  type ReportInvoiceRow,
  type ReportStockMovementRow,
  type TopProductLine,
} from "@/lib/reports/report-metrics";
import {
  resolveEffectiveInvoiceDate,
  resolveEffectivePaymentDate,
} from "@/lib/orders/order-packaging";
import type { RawExpenseDbRow } from "@/lib/expenses/expense-record";

const BUSINESS_ID = "00000000-0000-0000-0000-000000000001";

function getCurrentFiscalRange() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  return {
    startDate: `${startYear}-04-01`,
    endDate: `${endYear}-03-31`,
    label: `FY ${startYear}-${String(endYear).slice(-2)}`,
  };
}

export default function ReportsPage() {
  const [period, setPeriod] = useState<"this_month" | "last_month" | "year">("this_month");
  const [loading, setLoading] = useState(true);

  const [revenue, setRevenue] = useState(0);
  const [grossProfit, setGrossProfit] = useState(0);
  const [grossMarginPct, setGrossMarginPct] = useState(0);
  const [operatingExpenses, setOperatingExpenses] = useState(0);
  const [netProfit, setNetProfit] = useState(0);
  const [netMarginPct, setNetMarginPct] = useState(0);
  const [totalCollections, setTotalCollections] = useState(0);
  const [totalOutstanding, setTotalOutstanding] = useState(0);
  const [totalBillsCount, setTotalBillsCount] = useState(0);
  const [dispatchedCount, setDispatchedCount] = useState(0);
  const [deliveredCount, setDeliveredCount] = useState(0);
  const [topProducts, setTopProducts] = useState<TopProductLine[]>([]);
  const [inventoryBreakdown, setInventoryBreakdown] = useState<InventoryUnitBreakdownRow[]>([]);
  const [salesByCity, setSalesByCity] = useState<CitySalesRow[]>([]);

  const fyInfo = getCurrentFiscalRange();

  useEffect(() => {
    async function fetchReportsData() {
      try {
        setLoading(true);
        const supabase = createClient();

        const now = new Date();
        let startDate: string;
        let endDate: string;

        if (period === "this_month") {
          startDate = toLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1));
          endDate = toLocalYMD(new Date(now.getFullYear(), now.getMonth() + 1, 0));
        } else if (period === "last_month") {
          startDate = toLocalYMD(new Date(now.getFullYear(), now.getMonth() - 1, 1));
          endDate = toLocalYMD(new Date(now.getFullYear(), now.getMonth(), 0));
        } else {
          startDate = fyInfo.startDate;
          endDate = fyInfo.endDate;
        }

        const [sY, sM, sD] = startDate.split("-").map(Number);
        const [eY, eM, eD] = endDate.split("-").map(Number);
        const startIso = new Date(sY, sM - 1, sD, 0, 0, 0, 0).toISOString();
        const endIso = new Date(eY, eM - 1, eD, 23, 59, 59, 999).toISOString();

        const [
          { data: invData },
          { data: expData },
          { data: payData },
          { data: ordData },
          { data: movData },
          { data: catVarData },
        ] = await Promise.all([
          supabase
            .from("invoices")
            .select(
              "id, grand_total, status, invoice_date, created_at, notes, order_id, orders(created_at, notes), customers(name, city), invoice_items(id, product_variant_id, description, quantity, line_total, product_variants(id, name, pack_size, sku, cost_price, products(id, name, image_url)), invoice_item_batches(quantity_allocated, cost_per_unit, batches(cost_per_unit)))"
            )
            .eq("business_id", BUSINESS_ID)
            .neq("status", "cancelled")
            .order("created_at", { ascending: false }),
          supabase
            .from("expenses")
            .select("id, amount, expense_date, paid_by, description, vendor")
            .eq("business_id", BUSINESS_ID)
            .gte("expense_date", startDate)
            .lte("expense_date", endDate),
          supabase
            .from("payments")
            .select(
              "id, amount, payment_date, created_at, payment_allocations(invoices(invoice_date, notes, orders(notes)))"
            )
            .eq("business_id", BUSINESS_ID),
          supabase
            .from("orders")
            .select("id, status, created_at")
            .eq("business_id", BUSINESS_ID)
            .gte("created_at", startIso)
            .lte("created_at", endIso),
          supabase
            .from("stock_movements")
            .select(
              "product_variant_id, movement_type, quantity, reference_type, reference_id, created_at, product_variants(id, name, pack_size, sku, products(name, image_url))"
            )
            .eq("business_id", BUSINESS_ID),
          supabase
            .from("product_variants")
            .select("id, name, pack_size, sku, cost_price, products(name, image_url)")
            .eq("business_id", BUSINESS_ID),
        ]);

        const syncedDocDateById = new Map<string, string>();
        const filteredInvoices = ((invData || []) as any[])
          .map((inv) => {
            const effInvDate = resolveEffectiveInvoiceDate(inv);
            syncedDocDateById.set(inv.id, effInvDate);
            if (inv.order_id && inv.orders?.notes) {
              syncedDocDateById.set(inv.order_id, effInvDate);
            }
            return { ...inv, invoice_date: effInvDate };
          })
          .filter(
            (inv) => inv.invoice_date >= startDate && inv.invoice_date <= endDate
          );

        const filteredPayments = ((payData || []) as any[]).filter((pay) => {
          const effPayDate = resolveEffectivePaymentDate(pay);
          return effPayDate >= startDate && effPayDate <= endDate;
        });

        const filteredMovements = ((movData || []) as any[]).filter((mv) => {
          const syncedDocDate = mv.reference_id
            ? syncedDocDateById.get(mv.reference_id)
            : undefined;
          const effMovDate = syncedDocDate || toIstYMD(mv.created_at);
          return effMovDate >= startDate && effMovDate <= endDate;
        });

        const computed = computeFinancialReportMetrics({
          invoices: filteredInvoices as unknown as ReportInvoiceRow[],
          expenses: (expData || []) as unknown as RawExpenseDbRow[],
          payments: filteredPayments as Array<{ amount?: number | string | null }>,
          orders: (ordData || []) as Array<{ status?: string | null }>,
          stockMovements: filteredMovements as unknown as ReportStockMovementRow[],
          catalogVariants: (catVarData || []) as unknown as ReportCatalogVariantMeta[],
        });

        setRevenue(computed.revenue);
        setGrossProfit(computed.grossProfit);
        setGrossMarginPct(computed.grossMarginPct);
        setOperatingExpenses(computed.operatingExpenses);
        setNetProfit(computed.netProfit);
        setNetMarginPct(computed.netMarginPct);
        setTotalCollections(computed.totalCollections);
        setTotalOutstanding(computed.totalOutstanding);
        setTotalBillsCount(computed.totalBillsCount);
        setDispatchedCount(computed.dispatchedCount);
        setDeliveredCount(computed.deliveredCount);
        setTopProducts(computed.topProducts);
        setInventoryBreakdown(computed.inventoryBreakdown);
        setSalesByCity(computed.salesByCity);
      } catch (err) {
        console.warn("Error fetching reports data:", err);
      } finally {
        setLoading(false);
      }
    }

    fetchReportsData();
  }, [period, fyInfo.endDate, fyInfo.startDate]);

  const handleExportCSV = () => {
    const sanitize = (val: string | number) => {
      const s = String(val);
      if (/^[=+\-@]/.test(s)) {
        return `"'${s}"`;
      }
      return `"${s.replace(/"/g, '""')}"`;
    };

    let csv = "\uFEFF";
    csv += "Top Selling Product Lines\r\n";
    csv += "Product Name,Billed Units,Total Sales (INR),Revenue Share (%)\r\n";
    for (const p of topProducts) {
      csv += `${sanitize(p.name)},${sanitize(p.units)},${sanitize(p.sales)},${sanitize(p.share)}\r\n`;
    }

    csv += "\r\nInventory Units Sold & Deducted\r\n";
    csv += "Product Variant,Direct Sold,Combo Sold,Total Sold,Adjustments,Net Inventory Deducted\r\n";
    for (const row of inventoryBreakdown) {
      csv += `${sanitize(row.label)},${sanitize(row.directUnits)},${sanitize(row.comboUnits)},${sanitize(row.totalSoldUnits)},${sanitize(row.adjustmentNetDeducted)},${sanitize(row.netDeductedUnits)}\r\n`;
    }

    csv += "\r\nSales by Territory\r\n";
    csv += "City,Number of Sales,Units Sold,Total Sales (INR),Revenue Share (%)\r\n";
    for (const c of salesByCity) {
      csv += `${sanitize(c.city)},${sanitize(c.salesCount)},${sanitize(c.unitsSold)},${sanitize(c.sales)},${sanitize(c.percentage)}\r\n`;
    }

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const todayStamp = new Date().toISOString().split("T")[0];
    link.setAttribute("download", `TAZQOR_Sales_Report_${period}_${todayStamp}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    toast.success("CSV report exported!");
  };

  const maxNetDeducted = Math.max(
    1,
    ...inventoryBreakdown.map((r) => Math.max(0, r.netDeductedUnits))
  );

  const periodControls = (
    <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
      <div className="flex items-center gap-1 p-1 bg-white/55 backdrop-blur-md rounded-full border border-white/70 shadow-sm w-full sm:w-fit">
        {(
          [
            { key: "this_month", label: "This Month" },
            { key: "last_month", label: "Last Month" },
            { key: "year", label: fyInfo.label },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setPeriod(tab.key)}
            className={`flex-1 sm:flex-initial px-3.5 sm:px-4 min-h-[40px] flex items-center justify-center text-xs font-light rounded-full transition-all cursor-pointer whitespace-nowrap ${
              period === tab.key
                ? "bg-black text-white font-normal shadow-sm"
                : "text-neutral-700 hover:text-black"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={handleExportCSV}
        className="flex items-center justify-center gap-2 h-10 px-5 rounded-full bg-black text-white text-xs sm:text-sm font-normal shadow-md hover:scale-105 active:scale-95 transition-all cursor-pointer"
      >
        <Download className="w-4 h-4 text-[#E0FE52]" />
        <span>Export CSV</span>
      </button>
    </div>
  );

  const reportBreakdownsSection = (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Product Sales + Inventory Stock Deduction Reconciliation */}
      <div className="lg:col-span-8 bg-white/55 backdrop-blur-xl rounded-[28px] p-5 sm:p-6 border border-white/65 shadow-none space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/50">
          <h3 className="text-sm font-normal text-neutral-900">
            Top selling product lines
          </h3>
          <span className="text-xs font-light text-neutral-400">
            Ranked by revenue contribution
          </span>
        </div>

        {topProducts.length === 0 ? (
          <div className="py-8 text-center text-xs text-neutral-500">
            No finalized invoice items in this period yet.
          </div>
        ) : (
          <div className="space-y-4">
            {topProducts.map((p) => (
              <div key={p.key} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between text-xs gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-normal text-neutral-900">{p.name}</span>
                    {p.isCombo && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-black/[0.06] text-neutral-700 whitespace-nowrap shrink-0">
                        Combo Pack
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0 ml-auto">
                    <span className="font-light text-neutral-500">
                      {p.units} {p.isCombo ? (p.units === 1 ? "pack" : "packs") : p.units === 1 ? "unit" : "units"}
                    </span>
                    <span className="font-semibold text-neutral-900">{formatINR(p.sales)}</span>
                  </div>
                </div>
                <div className="h-1.5 w-full bg-black/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-neutral-900 rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(5, p.share))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Inventory Units Sold & Deducted (Direct + Combo + Adjustments) */}
        <div className="pt-4 border-t border-white/50 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-medium text-neutral-900">
              Inventory units sold &amp; deducted (includes combo items)
            </h4>
            <span className="text-[11px] font-light text-neutral-500">
              Matches stock deducted from batches
            </span>
          </div>

          {inventoryBreakdown.length === 0 ? (
            <p className="text-xs text-neutral-400 font-light py-2">
              No stock deductions recorded in this period.
            </p>
          ) : (
            <div className="space-y-3">
              {inventoryBreakdown.map((row) => {
                const widthPct = Math.min(
                  100,
                  Math.max(5, Math.round((Math.max(0, row.netDeductedUnits) / maxNetDeducted) * 100))
                );
                const detailParts: string[] = [];
                if (row.directUnits > 0) detailParts.push(`${row.directUnits} direct`);
                if (row.comboUnits > 0) detailParts.push(`${row.comboUnits} in combos`);
                if (row.adjustmentNetDeducted !== 0) {
                  detailParts.push(
                    row.adjustmentNetDeducted > 0
                      ? `+${row.adjustmentNetDeducted} adj out`
                      : `${row.adjustmentNetDeducted} adj in`
                  );
                }

                return (
                  <div key={row.variantId} className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-normal text-neutral-900">{row.label}</span>
                        {detailParts.length > 0 && (
                          <span className="ml-2 text-[11px] text-neutral-500 font-light">
                            ({detailParts.join(" · ")})
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0 ml-auto">
                        <span className="text-[11px] text-neutral-600 font-light">
                          {row.totalSoldUnits} sold
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-black/[0.06] text-neutral-900 text-[11px] font-medium">
                          {row.netDeductedUnits} deducted
                        </span>
                      </div>
                    </div>
                    <div className="h-1.5 w-full bg-black/10 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-neutral-700 rounded-full transition-all duration-500"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Regional Territory Breakdown */}
      <div className="lg:col-span-4 bg-white/55 backdrop-blur-xl rounded-[28px] p-5 sm:p-6 border border-white/65 shadow-none flex flex-col justify-between gap-4">
        <div>
          <div className="pb-3 border-b border-white/50 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-normal text-neutral-900">
                Sales by territory
              </h3>
              <span className="text-xs font-light text-neutral-400">Regional markets</span>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-black/[0.06] text-neutral-700 text-[11px] font-medium whitespace-nowrap shrink-0">
              {totalBillsCount} {totalBillsCount === 1 ? "sale" : "sales"}
            </span>
          </div>

          {salesByCity.length === 0 ? (
            <div className="py-10 text-center text-xs text-neutral-500">
              No regional sales recorded in this period.
            </div>
          ) : (
            <div className="space-y-4 mt-4">
              {salesByCity.map((c) => (
                <div key={c.city} className="space-y-2">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="font-normal text-neutral-900 truncate">{c.city}</span>
                      <span className="text-[11px] font-light text-neutral-500 whitespace-nowrap shrink-0">
                        {c.salesCount} {c.salesCount === 1 ? "sale" : "sales"} ({c.percentage}%)
                      </span>
                    </div>
                    <span className="font-semibold text-neutral-900 shrink-0">
                      {formatINR(c.sales)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-black/10 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#D7FF00] rounded-full transition-all duration-500"
                      style={{ width: `${Math.min(100, Math.max(5, c.percentage))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-white/50 text-[11px] font-light text-neutral-500 flex flex-wrap items-center justify-between gap-2">
          <span>
            Collections: <strong className="font-semibold text-neutral-900">{formatINR(totalCollections)}</strong>
          </span>
          <span>
            Outstanding: <strong className="font-semibold text-neutral-900">{formatINR(totalOutstanding)}</strong>
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen pb-12">
      {/* Mobile "Sales Analyzing" Screen + Detailed Period Reports */}
      <div className="md:hidden pt-2 px-1 space-y-4">
        <MobileSalesAnalyzing
          grossProfit={grossProfit}
          netProfit={netProfit}
          grossMarginPct={grossMarginPct}
          netMarginPct={netMarginPct}
          dispatchedCount={dispatchedCount}
          deliveredCount={deliveredCount}
        />

        <div className="space-y-4 px-1">
          {periodControls}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[22px] p-4">
              <span className="text-[11px] font-light text-neutral-500 block">
                Total invoiced revenue
              </span>
              <div className="text-xl font-semibold text-neutral-900 mt-1 tracking-tight">
                {loading ? "—" : formatINR(revenue)}
              </div>
            </div>
            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[22px] p-4">
              <span className="text-[11px] font-light text-neutral-500 block">
                Operating expenses
              </span>
              <div className="text-xl font-semibold text-neutral-900 mt-1 tracking-tight">
                {loading ? "—" : formatINR(operatingExpenses)}
              </div>
            </div>
          </div>
          {reportBreakdownsSection}
        </div>
      </div>

      <div className="hidden md:block">
        <TopHeader title="Financial Reports" />

        <div className="space-y-6 pt-2">
          {/* Controls Bar */}
          {periodControls}

          {/* Financial Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none flex flex-col justify-between">
              <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                Total invoiced revenue
              </span>
              <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight">
                {loading ? "—" : formatINR(revenue)}
              </div>
              <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-0.5 truncate">
                From {totalBillsCount} finalized {totalBillsCount === 1 ? "bill" : "bills"}
              </p>
            </div>

            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none flex flex-col justify-between">
              <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                Gross profit ({grossMarginPct}%)
              </span>
              <div className="flex items-center gap-1.5 mt-1">
                <span className="w-2 h-2 rounded-full bg-[#D7FF00]" />
                <span className="text-2xl sm:text-3xl font-semibold text-neutral-900 tracking-tight">
                  {loading ? "—" : formatINR(grossProfit)}
                </span>
              </div>
              <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-0.5 truncate">
                Revenue minus batch costs
              </p>
            </div>

            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none flex flex-col justify-between">
              <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                Operating expenses
              </span>
              <div className="flex items-center gap-1.5 mt-1">
                <span className="w-2 h-2 rounded-full bg-rose-400" />
                <span className="text-2xl sm:text-3xl font-semibold text-neutral-900 tracking-tight">
                  {loading ? "—" : formatINR(operatingExpenses)}
                </span>
              </div>
              <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-0.5 truncate">
                Logistics, materials, packing
              </p>
            </div>

            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none flex flex-col justify-between">
              <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                Net profit ({netMarginPct}%)
              </span>
              <div className="flex items-center gap-1.5 mt-1">
                <span
                  className={`w-2 h-2 rounded-full ${
                    netProfit < 0 ? "bg-rose-500" : "bg-emerald-500"
                  }`}
                />
                <span className="text-2xl sm:text-3xl font-semibold text-neutral-900 tracking-tight">
                  {loading ? "—" : formatINR(netProfit)}
                </span>
              </div>
              <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-0.5 truncate">
                {netProfit < 0 ? "Net loss after expenses" : "Gross margin minus expenses"}
              </p>
            </div>
          </div>

          {reportBreakdownsSection}
        </div>
      </div>
    </div>
  );
}
