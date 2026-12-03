"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Plus,
  Search,
  CreditCard,
  Receipt,
  PieChart,
  Edit2,
  AlertCircle,
} from "lucide-react";
import { TopHeader } from "@/components/layout/TopHeader";
import { StyledSelect } from "@/components/ui/StyledSelect";
import {
  PaymentCollectorModal,
  type EditablePaymentTarget,
} from "@/components/payments/PaymentCollectorModal";
import { formatINR } from "@/lib/formatting/currency";
import { formatDate } from "@/lib/formatting/dates";
import {
  computePaymentDistributionSummary,
  filterPaymentsByCriteria,
  getPaymentMonthOptions,
  PAYMENT_COLLECTORS,
  type PaymentCollectorStatus,
} from "@/lib/payments/payment-collector";
import type { NormalizedPaymentRow } from "@/app/api/payments/route";

const COLLECTOR_BADGE_CLASSES: Record<PaymentCollectorStatus, string> = {
  Aryan: "bg-neutral-900 text-[#E0FE52] border-neutral-900",
  Yug: "bg-sky-50 text-sky-800 border-sky-200/80",
  "Business Bank": "bg-emerald-50 text-emerald-800 border-emerald-200/80",
  Other: "bg-white/80 text-neutral-800 border-black/10",
  Unassigned: "bg-amber-50 text-amber-800 border-amber-200/80",
};

const COLLECTOR_BAR_CLASSES: Record<PaymentCollectorStatus, string> = {
  Aryan: "bg-neutral-900",
  Yug: "bg-sky-500",
  "Business Bank": "bg-emerald-500",
  Other: "bg-neutral-400",
  Unassigned: "bg-amber-400",
};

export default function PaymentsPage() {
  const [payments, setPayments] = useState<NormalizedPaymentRow[]>([]);
  const [totalAdvances, setTotalAdvances] = useState(0);
  const [businessName, setBusinessName] = useState("");
  const [businessEmail, setBusinessEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedMonth, setSelectedMonth] = useState("all");
  const [selectedMethod, setSelectedMethod] = useState("all");
  const [selectedCollector, setSelectedCollector] = useState("all");
  const [printPayment, setPrintPayment] = useState<NormalizedPaymentRow | null>(null);
  const [editingPayment, setEditingPayment] = useState<EditablePaymentTarget | null>(null);

  const fetchPayments = useCallback(async () => {
    try {
      const res = await fetch("/api/payments", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (res.ok && json) {
        setPayments(Array.isArray(json.payments) ? json.payments : []);
        setTotalAdvances(Number(json.totalAdvances) || 0);
        setBusinessName(json.businessName || "");
        setBusinessEmail(json.businessEmail || "");
      }
    } catch (e) {
      console.warn("Could not load payments", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/payments", { cache: "no-store" });
        const json = await res.json().catch(() => null);
        if (active && res.ok && json) {
          setPayments(Array.isArray(json.payments) ? json.payments : []);
          setTotalAdvances(Number(json.totalAdvances) || 0);
          setBusinessName(json.businessName || "");
          setBusinessEmail(json.businessEmail || "");
        }
      } catch (e) {
        console.warn("Could not load payments", e);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const monthOptions = getPaymentMonthOptions(payments);
  const effectiveSelectedMonth =
    selectedMonth === "all" || monthOptions.some((m) => m.value === selectedMonth)
      ? selectedMonth
      : "all";

  const summary = computePaymentDistributionSummary(payments, effectiveSelectedMonth);

  const filteredPayments = filterPaymentsByCriteria(payments, {
    selectedMonth: effectiveSelectedMonth,
    selectedMethod,
    selectedCollector,
    search,
  });

  const handlePrintReceipt = (p: NormalizedPaymentRow) => {
    setPrintPayment(p);
    setTimeout(() => {
      const printArea = document.getElementById("receipt-print-area");
      if (!printArea) return;
      const html = printArea.innerHTML;
      const win = window.open("", "_blank", "width=400,height=600");
      if (!win) return;
      win.document.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <title>Receipt</title>
            <style>
              * { margin:0; padding:0; box-sizing:border-box; font-family: sans-serif; }
              body { padding: 24px; color: #111; }
              .r-header { text-align:center; border-bottom:2px solid #111; padding-bottom:12px; margin-bottom:16px; }
              .r-header h1 { font-size:20px; font-weight:700; letter-spacing:2px; }
              .r-header p { font-size:11px; color:#666; margin-top:4px; }
              .r-row { display:flex; justify-content:space-between; margin:8px 0; font-size:13px; gap:12px; }
              .r-row span:first-child { color:#555; }
              .r-row span:last-child { font-weight:600; text-align:right; }
              .r-amount { text-align:center; border:2px solid #111; border-radius:8px; padding:12px; margin:16px 0; }
              .r-amount .label { font-size:11px; color:#555; margin-bottom:4px; }
              .r-amount .value { font-size:28px; font-weight:700; }
              .r-footer { text-align:center; margin-top:20px; padding-top:12px; border-top:1px dashed #aaa; font-size:10px; color:#888; }
              @media print { body { padding:12px; } }
            </style>
          </head>
          <body>${html}</body>
        </html>
      `);
      win.document.close();
      win.focus();
      win.print();
      win.close();
      setPrintPayment(null);
    }, 100);
  };

  return (
    <div className="min-h-screen pb-12">
      <TopHeader title="Payment Collections" />

      <div className="space-y-6 pt-2">
        {/* Overview & Distribution Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-medium text-neutral-800">
              Collections Overview &amp; Partner Tracking
            </h2>
            <p className="text-[11px] font-light text-neutral-500">
              All-time collected payments by partner, filterable by month or collector
            </p>
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
            <Link
              href="/distribution"
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-full bg-white/80 text-neutral-900 border border-black/10 text-xs font-medium hover:bg-black hover:text-white transition-all whitespace-nowrap"
            >
              <PieChart className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Distribution Page</span>
            </Link>

            <StyledSelect
              id="payments-month-filter"
              aria-label="Filter payments by month"
              value={effectiveSelectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              wrapperClassName="w-full sm:w-56 shrink-0"
              className="h-10 py-0 pl-4 text-xs bg-white/75 backdrop-blur-md border-white/80 text-neutral-800"
            >
              <option value="all">
                All Time ({payments.length} {payments.length === 1 ? "receipt" : "receipts"})
              </option>
              {monthOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} ({opt.count})
                </option>
              ))}
            </StyledSelect>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
          <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none min-w-0 flex flex-col justify-between">
            <div>
              <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                {effectiveSelectedMonth === "all"
                  ? "Total collections (All time)"
                  : `Total collections (${summary.selectedMonthLabel})`}
              </span>
              <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight">
                {formatINR(summary.scopedTotal)}
              </div>
            </div>
            <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-1.5">
              {effectiveSelectedMonth === "all"
                ? `Across ${summary.allTimeCount} receipts · This month: ${formatINR(summary.currentMonthTotal)}`
                : `All-time collected: ${formatINR(summary.allTimeTotal)} (${summary.allTimeCount} receipts)`}
            </p>
          </div>

          <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none min-w-0 flex flex-col justify-between">
            <div>
              <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                Collected by (
                {effectiveSelectedMonth === "all" ? "All time" : summary.selectedMonthLabel})
              </span>
              <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight truncate">
                {summary.topPartner
                  ? `${summary.topPartner.collector} (${summary.topPartner.percentage}%)`
                  : summary.unassignedCount > 0
                  ? `${summary.unassignedCount} Unassigned`
                  : "No payments yet"}
              </div>
              {summary.scopedTotal > 0 && (
                <div
                  className="h-2 w-full rounded-full overflow-hidden bg-black/5 flex gap-0.5 mt-2"
                  aria-label="Payment collection distribution bar by collector"
                >
                  {summary.fullDistribution
                    .filter((item) => item.amount > 0)
                    .map((item) => (
                      <div
                        key={item.collector}
                        title={`${item.collector}: ${formatINR(item.amount)} (${item.percentage}%)`}
                        style={{ width: `${Math.max(4, item.percentage)}%` }}
                        className={`h-full ${COLLECTOR_BAR_CLASSES[item.collector]} transition-all duration-300`}
                      />
                    ))}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] sm:text-[11px] font-light text-neutral-600 mt-1.5">
              {summary.fullDistribution
                .filter((item) => item.collector !== "Unassigned" || item.amount > 0)
                .map((item) => (
                  <span key={item.collector} className="inline-flex items-center gap-1 whitespace-nowrap">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${COLLECTOR_BAR_CLASSES[item.collector]}`}
                      aria-hidden="true"
                    />
                    <span>
                      {item.collector} {formatINR(item.amount)}
                    </span>
                  </span>
                ))}
            </div>
          </div>

          <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none flex items-center justify-between gap-3 min-w-0">
            <div className="min-w-0 space-y-1">
              <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                Advances &amp; Tagging
              </span>
              <div className="text-lg font-semibold text-neutral-900">
                {formatINR(totalAdvances)}
              </div>
              {summary.unassignedCount > 0 ? (
                <button
                  type="button"
                  onClick={() => setSelectedCollector("Unassigned")}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 hover:underline cursor-pointer"
                >
                  <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>{summary.unassignedCount} old receipt(s) unassigned</span>
                </button>
              ) : (
                <p className="text-[10px] sm:text-[11px] font-light text-neutral-500">
                  All receipts tagged by collector
                </p>
              )}
            </div>
            <Link
              href="/customers"
              className="px-4 min-h-[44px] flex items-center justify-center rounded-full bg-white/75 text-neutral-800 text-xs font-normal border border-white/80 hover:bg-black hover:text-white transition-all shadow-sm cursor-pointer shrink-0"
            >
              Ledger
            </Link>
          </div>
        </div>

        {/* Action & Filter Bar */}
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <search className="flex flex-col sm:flex-row flex-1 items-stretch sm:items-center gap-2.5 max-w-3xl min-w-0">
            <div className="relative flex-1 min-w-0 sm:min-w-[200px]">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400 z-10 pointer-events-none" />
              <input
                type="search"
                aria-label="Search payments by receipt, customer, order, bill, or collector"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search customer, order #, bill #, or collector..."
                className="w-full h-10 pl-10 pr-4 text-xs bg-white/65 backdrop-blur-md rounded-full border border-white/70 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#E0FE52] shadow-sm transition-all"
              />
            </div>

            <StyledSelect
              aria-label="Filter by collector"
              value={selectedCollector}
              onChange={(e) => setSelectedCollector(e.target.value)}
              wrapperClassName="w-full sm:w-48 shrink-0"
              className="h-10 py-0 pl-4 text-xs bg-white/65 backdrop-blur-md rounded-full border border-white/70 text-neutral-700 font-light focus:outline-none focus:ring-2 focus:ring-[#E0FE52] shadow-sm"
            >
              <option value="all">Collected By: All</option>
              {PAYMENT_COLLECTORS.map((person) => (
                <option key={person} value={person}>
                  {person}
                </option>
              ))}
              <option value="Unassigned">
                Unassigned ({summary.collectorCounts.Unassigned})
              </option>
            </StyledSelect>

            <StyledSelect
              aria-label="Filter payment method"
              value={selectedMethod}
              onChange={(e) => setSelectedMethod(e.target.value)}
              wrapperClassName="w-full sm:w-44 shrink-0"
              className="h-10 py-0 pl-4 text-xs bg-white/65 backdrop-blur-md rounded-full border border-white/70 text-neutral-700 font-light focus:outline-none focus:ring-2 focus:ring-[#E0FE52] shadow-sm"
            >
              <option value="all">All Methods</option>
              <option value="upi">UPI</option>
              <option value="bank_transfer">Bank Transfer / NEFT</option>
              <option value="cash">Cash</option>
              <option value="cheque">Cheque</option>
            </StyledSelect>
          </search>

          <Link
            href="/payments/new"
            className="flex items-center justify-center gap-2 h-10 px-5 rounded-full bg-black text-white text-xs sm:text-sm font-normal shadow-sm hover:scale-105 active:scale-95 transition-all shrink-0"
          >
            <Plus className="w-4 h-4 text-[#E0FE52]" />
            <span>Record Payment</span>
          </Link>
        </div>

        {/* Payments List / Table */}
        <div className="bg-white/55 backdrop-blur-xl rounded-[28px] border border-white/65 overflow-hidden shadow-none">
          {/* Mobile Payment Cards */}
          <div className="md:hidden p-3 space-y-2.5">
            {loading ? (
              <div className="py-10 text-center text-xs text-neutral-500">
                Loading payments...
              </div>
            ) : filteredPayments.length === 0 ? (
              <div className="py-10 text-center text-xs text-neutral-500">
                {payments.length === 0
                  ? "No payments recorded yet."
                  : "No payments match the selected filters."}
              </div>
            ) : (
              filteredPayments.map((p) => (
                <div
                  key={`m-${p.id}`}
                  className="rounded-2xl bg-white/70 border border-white/90 p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-medium text-neutral-600">
                          {p.id.length > 12 ? `RCPT-${p.id.slice(0, 6).toUpperCase()}` : p.id}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                            COLLECTOR_BADGE_CLASSES[p.collected_by]
                          }`}
                        >
                          {p.collected_by === "Unassigned" ? "Unassigned" : p.collected_by}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-neutral-900 mt-0.5 truncate">
                        {p.customer_name}
                      </p>
                    </div>
                    <span className="font-semibold text-sm text-neutral-950 whitespace-nowrap shrink-0">
                      +{formatINR(p.amount)}
                    </span>
                  </div>

                  <div className="space-y-0.5 text-[11px] text-neutral-600">
                    <div className="flex items-center gap-1.5 capitalize">
                      <CreditCard className="w-3 h-3 text-neutral-500 shrink-0" />
                      <span>{p.method.replace("_", " ")}</span>
                      <span>•</span>
                      <span>{formatDate(p.payment_date)}</span>
                    </div>
                    <p className="text-[11px] text-neutral-500 font-light truncate">
                      {p.order_id && p.order_number ? (
                        <Link href={`/orders/${p.order_id}`} className="underline text-neutral-700">
                          {p.order_number}
                        </Link>
                      ) : null}
                      {p.order_number ? " • " : ""}
                      {p.allocated_to}
                      {p.reference && p.reference !== "—" ? ` • ${p.reference}` : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1.5 border-t border-black/5">
                    <button
                      type="button"
                      onClick={() => setEditingPayment(p)}
                      className="inline-flex items-center justify-center gap-1 px-3 h-9 rounded-full bg-white text-neutral-800 text-xs font-medium border border-black/10 cursor-pointer"
                    >
                      <Edit2 className="w-3 h-3" aria-hidden="true" />
                      <span>
                        {p.collected_by === "Unassigned" ? "Assign Collector" : "Edit / Split"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePrintReceipt(p)}
                      className="inline-flex items-center justify-center gap-1 px-3 h-9 rounded-full bg-white text-neutral-800 text-xs font-medium border border-black/10 cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>Receipt</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="hidden md:block table-wrapper">
            <table className="w-full text-left text-xs min-w-[860px]">
              <thead className="bg-white/40 border-b border-white/60 text-neutral-500 font-normal">
                <tr>
                  <th className="py-4 px-6">Receipt #</th>
                  <th className="py-4 px-4">Customer</th>
                  <th className="py-4 px-4">Order / Bill</th>
                  <th className="py-4 px-4">Collected By</th>
                  <th className="py-4 px-4">Date</th>
                  <th className="py-4 px-4">Method &amp; Ref</th>
                  <th className="py-4 px-4 text-right">Amount Received</th>
                  <th className="py-4 px-6 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/50">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-xs text-neutral-500">
                      Loading payments...
                    </td>
                  </tr>
                ) : filteredPayments.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-xs text-neutral-500">
                      {payments.length === 0
                        ? "No payments recorded yet."
                        : "No payments match the selected filters."}
                    </td>
                  </tr>
                ) : (
                  filteredPayments.map((p) => (
                    <tr key={p.id} className="hover:bg-white/40 transition-colors">
                      <td className="py-4 px-6 font-mono font-medium text-neutral-900 whitespace-nowrap">
                        {p.id.length > 12 ? `RCPT-${p.id.slice(0, 6).toUpperCase()}` : p.id}
                      </td>

                      <td className="py-4 px-4 font-normal text-neutral-900">
                        {p.customer_name}
                      </td>

                      <td className="py-4 px-4 text-neutral-600 font-light">
                        {p.order_id && p.order_number ? (
                          <Link
                            href={`/orders/${p.order_id}`}
                            className="font-mono text-[11px] font-medium text-neutral-900 hover:underline block"
                          >
                            {p.order_number}
                          </Link>
                        ) : null}
                        <span className="text-[11px] text-neutral-500">{p.allocated_to}</span>
                      </td>

                      <td className="py-4 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                            COLLECTOR_BADGE_CLASSES[p.collected_by]
                          }`}
                        >
                          {p.collected_by}
                        </span>
                      </td>

                      <td className="py-4 px-4 text-neutral-600 font-light whitespace-nowrap">
                        {formatDate(p.payment_date)}
                      </td>

                      <td className="py-4 px-4">
                        <div className="flex items-center gap-1.5 font-light capitalize text-[11px] text-neutral-800">
                          <CreditCard className="w-3.5 h-3.5 text-neutral-500" />
                          <span>{p.method.replace("_", " ")}</span>
                        </div>
                        <div className="text-[11px] font-mono text-neutral-500 mt-0.5">
                          {p.reference}
                        </div>
                      </td>

                      <td className="py-4 px-4 text-right font-medium text-sm text-neutral-950 whitespace-nowrap">
                        +{formatINR(p.amount)}
                      </td>

                      <td className="py-4 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingPayment(p)}
                            className="inline-flex items-center justify-center gap-1 px-3 h-9 rounded-full bg-white/80 hover:bg-black hover:text-white border border-black/10 text-[11px] font-medium text-neutral-800 transition-all cursor-pointer"
                          >
                            <Edit2 className="w-3 h-3" aria-hidden="true" />
                            <span>
                              {p.collected_by === "Unassigned" ? "Assign" : "Edit / Split"}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePrintReceipt(p)}
                            className="inline-flex items-center justify-center gap-1 px-3 h-9 rounded-full bg-white/70 text-neutral-800 text-[11px] font-medium hover:bg-black hover:text-white transition-all cursor-pointer border border-black/10"
                          >
                            <Receipt className="w-3 h-3" />
                            <span>Receipt</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Assign Collector / Split Modal */}
      <PaymentCollectorModal
        open={Boolean(editingPayment)}
        payment={editingPayment}
        onClose={() => setEditingPayment(null)}
        onSuccess={() => fetchPayments()}
      />

      {/* Hidden receipt print area */}
      {printPayment && (
        <div id="receipt-print-area" style={{ position: "absolute", left: "-9999px", top: 0 }}>
          <div className="r-header">
            <h1>{businessName || "TAZQOR"}</h1>
            <p>Payment Receipt</p>
          </div>
          <div className="r-amount">
            <div className="label">Amount Received</div>
            <div className="value">
              ₹{printPayment.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </div>
          </div>
          <div className="r-row"><span>Customer</span><span>{printPayment.customer_name}</span></div>
          <div className="r-row">
            <span>Receipt #</span>
            <span>
              {printPayment.id.length > 12
                ? `RCPT-${printPayment.id.slice(0, 6).toUpperCase()}`
                : printPayment.id}
            </span>
          </div>
          {printPayment.order_number && (
            <div className="r-row"><span>Order #</span><span>{printPayment.order_number}</span></div>
          )}
          <div className="r-row"><span>Date</span><span>{printPayment.payment_date}</span></div>
          <div className="r-row"><span>Method</span><span>{printPayment.method.replace("_", " ").toUpperCase()}</span></div>
          <div className="r-row"><span>Collected By</span><span>{printPayment.collected_by}</span></div>
          <div className="r-row"><span>Reference</span><span>{printPayment.reference}</span></div>
          <div className="r-row"><span>Allocated To</span><span>{printPayment.allocated_to}</span></div>
          <div className="r-footer">
            <p>Thank you for your payment!</p>
            {(businessName || businessEmail) && (
              <p>{[businessName, businessEmail].filter(Boolean).join(" — ")}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
