"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Edit2, FileText, Image as ImageIcon, PieChart, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { TopHeader } from "@/components/layout/TopHeader";
import { StyledSelect } from "@/components/ui/StyledSelect";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ExpenseFormModal } from "@/components/expenses/ExpenseFormModal";
import {
  EXPENSE_PAYER_BAR_CLASSES,
  ExpensePayerBadges,
} from "@/components/expenses/ExpensePayerBadges";
import { ExpenseBillModal } from "@/components/expenses/ExpenseBillModal";
import { formatINR } from "@/lib/formatting/currency";
import {
  EXPENSE_PAYERS,
  type ExpenseRecord,
} from "@/lib/expenses/expense-record";
import {
  computeExpenseDistributionSummary,
  filterExpensesByCriteria,
  getExpenseMonthOptions,
} from "@/lib/expenses/expense-summary";

export default function ExpensesPage() {
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedMonth, setSelectedMonth] = useState<string>("all");
  const [selectedPayer, setSelectedPayer] = useState<string>("all");

  const [editingExpense, setEditingExpense] = useState<ExpenseRecord | null>(null);
  const [viewingBillExpense, setViewingBillExpense] = useState<ExpenseRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/expenses", { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (active && res.ok && Array.isArray(json.expenses)) {
          setExpenses(json.expenses as ExpenseRecord[]);
        }
      } catch (err) {
        console.warn("Expenses fetch error:", err);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/expenses/${encodeURIComponent(deleteTarget.id)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "Failed to delete expense");
      }
      setExpenses((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      toast.success(`Deleted "${deleteTarget.expense_name}"`);
      setDeleteTarget(null);
    } catch (err: unknown) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete expense");
    } finally {
      setDeleting(false);
    }
  };

  const monthOptions = getExpenseMonthOptions(expenses);
  const effectiveSelectedMonth =
    selectedMonth === "all" || monthOptions.some((m) => m.value === selectedMonth)
      ? selectedMonth
      : "all";

  const summary = computeExpenseDistributionSummary(expenses, effectiveSelectedMonth);

  const filteredExpenses = filterExpensesByCriteria(expenses, {
    selectedMonth: effectiveSelectedMonth,
    selectedPayer,
    search,
  });

  return (
    <div className="min-h-screen pb-12">
      <TopHeader title="Business Expenses" />

      <div className="space-y-6 pt-2">
        {/* Month Filter & Overview Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-medium text-neutral-800">
              Expenses Overview &amp; Distribution
            </h2>
            <p className="text-[11px] font-light text-neutral-500">
              All-time total business spend and payer breakdown, or switch by month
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
              id="expenses-month-filter"
              aria-label="Filter expenses by month"
              value={effectiveSelectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              wrapperClassName="w-full sm:w-56 shrink-0"
              className="h-10 py-0 pl-4 text-xs bg-white/75 backdrop-blur-md border-white/80 text-neutral-800"
            >
              <option value="all">
                All Time ({expenses.length} {expenses.length === 1 ? "bill" : "bills"})
              </option>
              {monthOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} ({opt.count} {opt.count === 1 ? "bill" : "bills"})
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
                  ? "Total business expenses (All time)"
                  : `Total expenses (${summary.selectedMonthLabel})`}
              </span>
              <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight">
                {formatINR(summary.scopedTotal)}
              </div>
            </div>
            <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-1.5">
              {effectiveSelectedMonth === "all"
                ? `Across all ${summary.allTimeCount} ${summary.allTimeCount === 1 ? "bill" : "bills"} · This month: ${formatINR(summary.currentMonthTotal)}`
                : `All-time business spend: ${formatINR(summary.allTimeTotal)} (${summary.allTimeCount} ${summary.allTimeCount === 1 ? "bill" : "bills"})`}
            </p>
          </div>

          <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none min-w-0 flex flex-col justify-between">
            <div>
              <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                Expenses distribution (
                {effectiveSelectedMonth === "all" ? "All time" : summary.selectedMonthLabel})
              </span>
              <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight truncate">
                {summary.topPayer
                  ? `${summary.topPayer.payer} (${summary.topPayer.percentage}%)`
                  : "No expenses yet"}
              </div>
              {summary.scopedTotal > 0 && (
                <div
                  className="h-2 w-full rounded-full overflow-hidden bg-black/5 flex gap-0.5 mt-2"
                  aria-label="Expense distribution bar by payer"
                >
                  {summary.payerDistribution
                    .filter((item) => item.amount > 0)
                    .map((item) => (
                      <div
                        key={item.payer}
                        title={`${item.payer}: ${formatINR(item.amount)} (${item.percentage}%)`}
                        style={{ width: `${Math.max(4, item.percentage)}%` }}
                        className={`h-full ${EXPENSE_PAYER_BAR_CLASSES[item.payer]} transition-all duration-300`}
                      />
                    ))}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] sm:text-[11px] font-light text-neutral-600 mt-1.5">
              {summary.payerDistribution.map((item) => (
                <span key={item.payer} className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${EXPENSE_PAYER_BAR_CLASSES[item.payer]}`}
                    aria-hidden="true"
                  />
                  <span>
                    {item.payer} {formatINR(item.amount)}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none flex items-center justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                {effectiveSelectedMonth === "all"
                  ? "Logged records (All time)"
                  : `Logged records (${summary.selectedMonthLabel})`}
              </span>
              <p className="text-sm font-normal text-neutral-900 mt-0.5">
                {summary.scopedCount} Expense {summary.scopedCount === 1 ? "Bill" : "Bills"}
              </p>
              <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-0.5">
                {filteredExpenses.length !== summary.scopedCount
                  ? `Showing ${filteredExpenses.length} filtered bills`
                  : "Applied to net profit"}
              </p>
            </div>
            <Link
              href="/expenses/new"
              className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-black text-white text-xs font-normal shadow-md hover:scale-105 active:scale-95 transition-all shrink-0"
            >
              <Plus className="w-3.5 h-3.5 text-[#E0FE52]" aria-hidden="true" />
              <span>Add Expense</span>
            </Link>
          </div>
        </div>

        {/* Action & Filter Bar */}
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          <search className="flex flex-col sm:flex-row flex-1 items-stretch sm:items-center gap-2.5 max-w-2xl min-w-0">
            <div className="relative flex-1 min-w-0 sm:min-w-[200px]">
              <Search
                className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400 z-10 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search expenses by name, vendor, or notes"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search expense name, vendor, or notes..."
                className="w-full h-11 pl-10 pr-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-white/70 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F732] shadow-sm transition-all"
              />
            </div>

            <StyledSelect
              value={selectedPayer}
              onChange={(e) => setSelectedPayer(e.target.value)}
              aria-label="Filter expenses by who paid"
              wrapperClassName="w-full sm:w-48 shrink-0"
              className="h-11 py-0 pl-4 text-xs bg-white/60 backdrop-blur-md rounded-full border border-white/70 text-neutral-700 font-light focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F732] shadow-sm"
            >
              <option value="all">Who Paid: All</option>
              {EXPENSE_PAYERS.map((payer) => (
                <option key={payer} value={payer}>
                  {payer}
                </option>
              ))}
              <option value="Split">Split Payments</option>
            </StyledSelect>
          </search>

          <Link
            href="/expenses/new"
            className="hidden md:flex items-center justify-center gap-2 h-11 px-5 rounded-full bg-black text-white text-xs sm:text-sm font-normal shadow-sm hover:scale-105 active:scale-95 transition-all shrink-0"
          >
            <Plus className="w-4 h-4 text-[#E0FE52]" aria-hidden="true" />
            <span>Add Expense</span>
          </Link>
        </div>

        {/* Expenses List / Table */}
        <div className="bg-white/55 backdrop-blur-xl rounded-[28px] border border-white/65 overflow-hidden shadow-none">
          {/* Mobile Expense Cards */}
          <div className="md:hidden p-3 space-y-2.5">
            {loading ? (
              <div className="py-10 text-center text-xs text-neutral-500">
                Loading expenses...
              </div>
            ) : filteredExpenses.length === 0 ? (
              <div className="py-10 text-center text-xs text-neutral-500">
                {expenses.length === 0
                  ? "No expenses recorded yet."
                  : "No expenses match the selected month, payer, or search."}
              </div>
            ) : (
              filteredExpenses.map((exp) => (
                <div
                  key={`m-${exp.id}`}
                  className="rounded-2xl bg-white/70 border border-white/90 p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] font-light text-neutral-500 block">
                        {exp.date}
                      </span>
                      <p className="text-sm font-medium text-neutral-900 mt-0.5">
                        {exp.expense_name}
                      </p>
                      {exp.description && (
                        <p className="text-[11px] font-light text-neutral-500 mt-0.5">
                          {exp.description}
                        </p>
                      )}
                    </div>
                    <span className="font-semibold text-sm text-rose-600 whitespace-nowrap shrink-0">
                      {formatINR(exp.amount)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <ExpensePayerBadges expense={exp} compact />
                    <span className="text-neutral-600 font-light">
                      {exp.payment_method}{exp.vendor ? ` • ${exp.vendor}` : ""}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1.5 border-t border-black/5">
                    {exp.receipt_url && (
                      <button
                        type="button"
                        onClick={() => setViewingBillExpense(exp)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white border border-black/10 text-[11px] font-medium text-neutral-800 cursor-pointer"
                      >
                        {exp.bill_kind === "pdf" ? (
                          <FileText className="w-3 h-3 text-rose-600" aria-hidden="true" />
                        ) : (
                          <ImageIcon className="w-3 h-3 text-neutral-700" aria-hidden="true" />
                        )}
                        <span>View Bill</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingExpense(exp)}
                      aria-label={`Edit ${exp.expense_name}`}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white border border-black/10 text-[11px] font-medium text-neutral-800 cursor-pointer"
                    >
                      <Edit2 className="w-3 h-3" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteError(null);
                        setDeleteTarget(exp);
                      }}
                      aria-label={`Delete ${exp.expense_name}`}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-rose-50 border border-rose-200/70 text-[11px] font-medium text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div
            className="hidden md:block table-wrapper"
            tabIndex={0}
            role="region"
            aria-label="Expenses table container"
          >
            <table className="w-full text-left text-xs min-w-[760px]">
              <thead className="bg-white/40 border-b border-white/60 text-neutral-500 font-normal">
                <tr>
                  <th scope="col" className="py-4 px-6 font-normal whitespace-nowrap">
                    Date
                  </th>
                  <th scope="col" className="py-4 px-4 font-normal">
                    Expense Name
                  </th>
                  <th scope="col" className="py-4 px-4 font-normal whitespace-nowrap">
                    Paid By
                  </th>
                  <th scope="col" className="py-4 px-4 font-normal">
                    Vendor
                  </th>
                  <th scope="col" className="py-4 px-4 font-normal whitespace-nowrap">
                    Payment Method
                  </th>
                  <th scope="col" className="py-4 px-4 font-normal whitespace-nowrap">
                    Bill
                  </th>
                  <th scope="col" className="py-4 px-4 text-right font-normal whitespace-nowrap">
                    Amount
                  </th>
                  <th scope="col" className="py-4 px-6 text-right font-normal whitespace-nowrap">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/40">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-xs text-neutral-500">
                      Loading expenses...
                    </td>
                  </tr>
                ) : filteredExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-xs text-neutral-500">
                      {expenses.length === 0
                        ? "No expenses recorded yet."
                        : "No expenses match the selected month, payer, or search."}
                    </td>
                  </tr>
                ) : (
                  filteredExpenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-white/40 transition-colors">
                      <td className="py-4 px-6 font-normal text-neutral-600 whitespace-nowrap">
                        {exp.date}
                      </td>
                      <td className="py-4 px-4 max-w-[260px]">
                        <div className="font-medium text-neutral-900 truncate">
                          {exp.expense_name}
                        </div>
                        {exp.description && (
                          <div className="text-[11px] font-light text-neutral-500 truncate mt-0.5">
                            {exp.description}
                          </div>
                        )}
                      </td>
                      <td className="py-4 px-4">
                        <ExpensePayerBadges expense={exp} />
                      </td>
                      <td className="py-4 px-4 font-normal text-neutral-700">
                        {exp.vendor || "—"}
                      </td>
                      <td className="py-4 px-4 text-neutral-600 font-light whitespace-nowrap">
                        {exp.payment_method}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap">
                        {exp.receipt_url ? (
                          <button
                            type="button"
                            onClick={() => setViewingBillExpense(exp)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/80 hover:bg-white border border-black/10 text-[11px] font-medium text-neutral-800 transition-colors cursor-pointer"
                          >
                            {exp.bill_kind === "pdf" ? (
                              <FileText className="w-3 h-3 text-rose-600" aria-hidden="true" />
                            ) : (
                              <ImageIcon className="w-3 h-3 text-neutral-700" aria-hidden="true" />
                            )}
                            <span>View Bill</span>
                          </button>
                        ) : (
                          <span className="text-neutral-400">—</span>
                        )}
                      </td>
                      <td className="py-4 px-4 text-right font-medium text-rose-600 text-sm whitespace-nowrap">
                        {formatINR(exp.amount)}
                      </td>
                      <td className="py-4 px-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingExpense(exp)}
                            aria-label={`Edit ${exp.expense_name}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/80 hover:bg-white border border-black/10 text-[11px] font-medium text-neutral-800 transition-colors cursor-pointer"
                          >
                            <Edit2 className="w-3 h-3" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(exp);
                            }}
                            aria-label={`Delete ${exp.expense_name}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 hover:bg-rose-100 border border-rose-200/70 text-[11px] font-medium text-rose-600 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            <span>Delete</span>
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

      {/* Edit Expense Modal */}
      <ExpenseFormModal
        open={Boolean(editingExpense)}
        mode="edit"
        expense={editingExpense}
        onClose={() => setEditingExpense(null)}
        onSuccess={(updated) => {
          setExpenses((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
          toast.success(`Updated "${updated.expense_name}"`);
          setEditingExpense(null);
        }}
      />

      {/* Bill Preview Modal */}
      <ExpenseBillModal
        expense={viewingBillExpense}
        onClose={() => setViewingBillExpense(null)}
      />

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete "${deleteTarget?.expense_name || "Expense"}"?`}
        description="This permanently deletes the expense record and any uploaded bill file from Supabase."
        confirmLabel="Delete Expense"
        tone="danger"
        loading={deleting}
        error={deleteError}
        onConfirm={handleConfirmDelete}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
