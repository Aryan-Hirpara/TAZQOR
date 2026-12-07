"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowUpRight,
  Building2,
  ChevronDown,
  Edit2,
  FileSpreadsheet,
  History,
  PieChart,
  PlusCircle,
  Receipt,
  Search,
  Trash2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { TopHeader } from "@/components/layout/TopHeader";
import { StyledSelect } from "@/components/ui/StyledSelect";
import {
  PaymentCollectorModal,
  type EditablePaymentTarget,
} from "@/components/payments/PaymentCollectorModal";
import {
  FundTransferModal,
  type FundTransferPreset,
} from "@/components/funds/FundTransferModal";
import { ExpenseFormModal } from "@/components/expenses/ExpenseFormModal";
import {
  EXPENSE_PAYER_BAR_CLASSES,
  ExpensePayerBadges,
} from "@/components/expenses/ExpensePayerBadges";
import { formatINR } from "@/lib/formatting/currency";
import {
  extractMonthOptionsFromDates,
  formatDate,
} from "@/lib/formatting/dates";
import { round2 } from "@/lib/calculations/money";
import {
  computePaymentDistributionSummary,
  type PaymentCollectorStatus,
} from "@/lib/payments/payment-collector";
import type { NormalizedPaymentRow } from "@/app/api/payments/route";
import {
  formatExpensePayersLabel,
  getExpensePayerSplits,
  type ExpenseRecord,
} from "@/lib/expenses/expense-record";
import { computeExpenseDistributionSummary } from "@/lib/expenses/expense-summary";
import {
  buildMonthlyBankStatement,
  computeFundBalances,
  type FundTransferRecord,
} from "@/lib/funds/fund-ledger";

const COLLECTOR_BAR_CLASSES: Record<PaymentCollectorStatus, string> = {
  Aryan: "bg-neutral-900",
  Yug: "bg-sky-500",
  "Business Bank": "bg-emerald-500",
  Other: "bg-neutral-400",
  Unassigned: "bg-amber-400",
};

const TRANSFER_TYPE_LABELS: Record<FundTransferRecord["transfer_type"], string> = {
  deposit_to_bank: "Cash Deposit",
  fetch_from_bank: "Expense Withdrawal",
  partner_transfer: "Partner Settlement",
  capital_to_bank: "Capital Added",
};

interface OrderCollectionRow {
  key: string;
  order_id: string | null;
  order_number: string | null;
  bill_label: string;
  customer_name: string;
  latest_date: string;
  totals: Record<PaymentCollectorStatus, number>;
  total: number;
  payments: NormalizedPaymentRow[];
}

export default function DistributionPage() {
  const [payments, setPayments] = useState<NormalizedPaymentRow[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [transfers, setTransfers] = useState<FundTransferRecord[]>([]);
  const [fundTableReady, setFundTableReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState<string>("all");
  const [showBankStatement, setShowBankStatement] = useState(false);
  const [statementTab, setStatementTab] = useState<"passbook" | "entries">("passbook");
  const [showOrderHistory, setShowOrderHistory] = useState(false);
  const [showExpenseHistory, setShowExpenseHistory] = useState(false);
  const [orderSearch, setOrderSearch] = useState("");
  const [expenseSearch, setExpenseSearch] = useState("");
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [editingPayment, setEditingPayment] = useState<EditablePaymentTarget | null>(null);
  const [fundModalOpen, setFundModalOpen] = useState(false);
  const [fundModalPreset, setFundModalPreset] = useState<FundTransferPreset | null>(null);
  const [deletingTransferId, setDeletingTransferId] = useState<string | null>(null);
  const [expenseModal, setExpenseModal] = useState<{
    open: boolean;
    mode: "create" | "edit";
    expense: ExpenseRecord | null;
  }>({ open: false, mode: "create", expense: null });

  const loadData = useCallback(async () => {
    try {
      const [payRes, expRes, trRes] = await Promise.all([
        fetch("/api/payments", { cache: "no-store" }),
        fetch("/api/expenses", { cache: "no-store" }),
        fetch("/api/fund-transfers", { cache: "no-store" }),
      ]);
      const [payJson, expJson, trJson] = await Promise.all([
        payRes.json().catch(() => null),
        expRes.json().catch(() => null),
        trRes.json().catch(() => null),
      ]);

      if (payRes.ok && Array.isArray(payJson?.payments)) {
        setPayments(payJson.payments as NormalizedPaymentRow[]);
      }
      if (expRes.ok && Array.isArray(expJson?.expenses)) {
        setExpenses(expJson.expenses as ExpenseRecord[]);
      }
      if (trRes.ok && Array.isArray(trJson?.transfers)) {
        setTransfers(trJson.transfers as FundTransferRecord[]);
        setFundTableReady(trJson.tableReady !== false);
      }
    } catch (err) {
      console.warn("Could not load distribution data", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [payRes, expRes, trRes] = await Promise.all([
          fetch("/api/payments", { cache: "no-store" }),
          fetch("/api/expenses", { cache: "no-store" }),
          fetch("/api/fund-transfers", { cache: "no-store" }),
        ]);
        const [payJson, expJson, trJson] = await Promise.all([
          payRes.json().catch(() => null),
          expRes.json().catch(() => null),
          trRes.json().catch(() => null),
        ]);
        if (!active) return;

        if (payRes.ok && Array.isArray(payJson?.payments)) {
          setPayments(payJson.payments as NormalizedPaymentRow[]);
        }
        if (expRes.ok && Array.isArray(expJson?.expenses)) {
          setExpenses(expJson.expenses as ExpenseRecord[]);
        }
        if (trRes.ok && Array.isArray(trJson?.transfers)) {
          setTransfers(trJson.transfers as FundTransferRecord[]);
          setFundTableReady(trJson.tableReady !== false);
        }
      } catch (err) {
        console.warn("Could not load distribution data", err);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const monthOptions = useMemo(() => {
    return extractMonthOptionsFromDates([
      ...payments.map((p) => p.payment_date),
      ...expenses.map((e) => e.date),
      ...transfers.map((t) => t.transfer_date),
    ]);
  }, [payments, expenses, transfers]);

  const effectiveSelectedMonth =
    selectedMonth === "all" || monthOptions.some((m) => m.value === selectedMonth)
      ? selectedMonth
      : "all";

  const paymentSummary = useMemo(
    () => computePaymentDistributionSummary(payments, effectiveSelectedMonth),
    [payments, effectiveSelectedMonth]
  );

  const expenseSummary = useMemo(
    () => computeExpenseDistributionSummary(expenses, effectiveSelectedMonth),
    [expenses, effectiveSelectedMonth]
  );

  const fundBalances = useMemo(
    () => computeFundBalances(payments, expenses, transfers),
    [payments, expenses, transfers]
  );

  const monthlyStatement = useMemo(
    () => buildMonthlyBankStatement(payments, expenses, transfers, effectiveSelectedMonth),
    [payments, expenses, transfers, effectiveSelectedMonth]
  );

  const scopedFundTransfers = useMemo(() => {
    const list =
      effectiveSelectedMonth === "all"
        ? transfers
        : transfers.filter((t) => t.transfer_date?.startsWith(effectiveSelectedMonth));
    return [...list].sort((a, b) => {
      if (a.transfer_date !== b.transfer_date) {
        return b.transfer_date.localeCompare(a.transfer_date);
      }
      return (b.created_at || "").localeCompare(a.created_at || "");
    });
  }, [transfers, effectiveSelectedMonth]);

  const openFundModal = (preset: FundTransferPreset | null) => {
    setFundModalPreset(preset);
    setFundModalOpen(true);
  };

  const handleDeleteTransfer = async (id: string) => {
    if (deletingTransferId) return;
    setDeletingTransferId(id);
    try {
      const res = await fetch(`/api/fund-transfers/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || "Could not remove fund entry.");
      }
      toast.success("Fund entry removed.");
      await loadData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Could not remove fund entry.");
    } finally {
      setDeletingTransferId(null);
    }
  };

  // Scoped order-wise collection breakdown
  const orderCollectionRows = useMemo(() => {
    const scoped =
      effectiveSelectedMonth === "all"
        ? payments
        : payments.filter((p) => p.payment_date?.startsWith(effectiveSelectedMonth));

    const map = new Map<string, OrderCollectionRow>();
    for (const p of scoped) {
      const key = p.order_id
        ? `order:${p.order_id}`
        : p.invoice_id
        ? `inv:${p.invoice_id}`
        : `pay:${p.id}`;

      const existing = map.get(key) || {
        key,
        order_id: p.order_id,
        order_number: p.order_number,
        bill_label: p.allocated_to || "On-account / Advance",
        customer_name: p.customer_name,
        latest_date: p.payment_date,
        totals: { Aryan: 0, Yug: 0, "Business Bank": 0, Other: 0, Unassigned: 0 },
        total: 0,
        payments: [],
      };

      existing.totals[p.collected_by] = round2(existing.totals[p.collected_by] + p.amount);
      existing.total = round2(existing.total + p.amount);
      if (p.payment_date > existing.latest_date) {
        existing.latest_date = p.payment_date;
      }
      if (!existing.order_number && p.order_number) {
        existing.order_number = p.order_number;
      }
      existing.payments.push(p);
      map.set(key, existing);
    }

    const q = orderSearch.trim().toLowerCase();
    return Array.from(map.values())
      .filter((row) => {
        if (onlyUnassigned && row.totals.Unassigned <= 0) return false;
        if (!q) return true;
        return (
          (row.order_number || "").toLowerCase().includes(q) ||
          row.bill_label.toLowerCase().includes(q) ||
          row.customer_name.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.latest_date.localeCompare(a.latest_date));
  }, [payments, effectiveSelectedMonth, orderSearch, onlyUnassigned]);

  const scopedExpensesCount = expenseSummary.scopedCount;

  const filteredExpensesHistory = useMemo(() => {
    const q = expenseSearch.trim().toLowerCase();
    return expenses.filter((e) => {
      if (effectiveSelectedMonth !== "all" && !e.date?.startsWith(effectiveSelectedMonth)) {
        return false;
      }
      if (!q) return true;
      const splitLabel = formatExpensePayersLabel(e).toLowerCase();
      return (
        e.expense_name.toLowerCase().includes(q) ||
        e.vendor.toLowerCase().includes(q) ||
        e.paid_by.toLowerCase().includes(q) ||
        splitLabel.includes(q) ||
        getExpensePayerSplits(e).some((s) => s.payer.toLowerCase().includes(q)) ||
        e.payment_method.toLowerCase().includes(q)
      );
    });
  }, [expenses, effectiveSelectedMonth, expenseSearch]);

  const paymentTiles =
    paymentSummary.unassignedCount > 0
      ? paymentSummary.fullDistribution
      : paymentSummary.partnerDistribution;

  return (
    <div className="min-h-screen pb-12">
      <TopHeader
        title="Payment & Expense Distribution"
        subtitle="Track how much each partner collected from orders alongside business expenses"
      />

      <div className="space-y-6 pt-2">
        {/* Shared Period Filter Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-medium text-neutral-800 flex items-center gap-2">
              <PieChart className="w-4 h-4 text-neutral-700 shrink-0" aria-hidden="true" />
              <span>Partner Distribution Overview</span>
            </h2>
            <p className="text-[11px] font-light text-neutral-500 mt-0.5">
              Payment collections and expenses are tracked independently (All-Time or month-wise)
            </p>
          </div>

          <div className="w-full sm:w-64 shrink-0">
            <StyledSelect
              id="distribution-month-filter"
              aria-label="Filter distribution by month"
              value={effectiveSelectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="h-10 py-0 pl-4 text-xs bg-white/75 backdrop-blur-md border-white/80 text-neutral-800"
            >
              <option value="all">
                All Time ({payments.length} collections · {expenses.length} expenses)
              </option>
              {monthOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </StyledSelect>
          </div>
        </div>

        {/* ── Section 0: Business Bank & Cash Balance ──────────────────────────── */}
        <section aria-labelledby="bank-ledger-heading" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-black text-[#E0FE52] flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <h3 id="bank-ledger-heading" className="text-sm font-semibold text-neutral-900">
                  Business Bank &amp; Cash Balance
                </h3>
                <p className="text-[11px] font-light text-neutral-500">
                  Live bank balance, cash left to deposit &amp; 50/50 expense settlement
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={showBankStatement}
                aria-controls="monthly-bank-statement"
                onClick={() => setShowBankStatement((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full border text-xs font-medium transition-all cursor-pointer ${
                  showBankStatement
                    ? "bg-black text-white border-black"
                    : "bg-white/75 backdrop-blur-md text-neutral-800 border-white/80 hover:bg-white"
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {showBankStatement
                    ? "Hide Statement"
                    : `Show Statement (${monthlyStatement.entryCount + scopedFundTransfers.length})`}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${showBankStatement ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                onClick={() =>
                  openFundModal({
                    transfer_type: "deposit_to_bank",
                    from_party:
                      fundBalances.partners.Aryan.undepositedCollectedCash > 0
                        ? "Aryan"
                        : fundBalances.partners.Yug.undepositedCollectedCash > 0
                        ? "Yug"
                        : "Aryan",
                    to_party: "Business Bank",
                    amount:
                      fundBalances.partners.Aryan.undepositedCollectedCash ||
                      fundBalances.partners.Yug.undepositedCollectedCash ||
                      undefined,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full bg-black text-white text-xs font-medium hover:bg-neutral-800 transition-all cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5 text-[#E0FE52]" aria-hidden="true" />
                <span>Bank Entry</span>
              </button>
            </div>
          </div>

          {!fundTableReady && (
            <div className="rounded-2xl bg-amber-50/90 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-medium">Fund Ledger migration pending in Supabase</p>
                <p className="text-[11px] font-light text-amber-800 mt-0.5">
                  Run <code className="font-mono bg-white/70 px-1.5 py-0.5 rounded">supabase/migrations/20240024_business_bank_and_fund_transfers.sql</code> in your Supabase SQL Editor to store cash deposits, withdrawals, and partner settlements.
                </p>
              </div>
            </div>
          )}

          {/* Core TAZQOR KPI Grid: Bank Balance + Pending Cash Deposits */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none min-w-0 flex flex-col justify-between">
              <div>
                <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                  Business Bank Balance
                </span>
                <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight">
                  {loading ? "—" : formatINR(fundBalances.bank.balance)}
                </div>
              </div>
              <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-1.5">
                {fundBalances.partners.Aryan.undepositedCollectedCash +
                  fundBalances.partners.Yug.undepositedCollectedCash >
                0
                  ? `Will be ${formatINR(fundBalances.bank.projectedBalanceAfterDeposits)} after pending deposits`
                  : `Inflows ${formatINR(fundBalances.bank.totalInflows)} · Outflows ${formatINR(fundBalances.bank.totalOutflows)}`}
              </p>
            </div>

            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none min-w-0 flex flex-col justify-between sm:col-span-2">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-light text-neutral-500">
                    Pending Sales Cash to Deposit
                  </span>
                  <span className="text-[11px] font-light text-neutral-500">
                    {fundBalances.partners.Aryan.undepositedCollectedCash +
                      fundBalances.partners.Yug.undepositedCollectedCash >
                    0
                      ? "Cash collected by partners"
                      : "All sales cash banked"}
                  </span>
                </div>
                <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight">
                  {loading
                    ? "—"
                    : formatINR(
                        round2(
                          fundBalances.partners.Aryan.undepositedCollectedCash +
                            fundBalances.partners.Yug.undepositedCollectedCash
                        )
                      )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-3">
                {/* Aryan Deposit Tile (Sales Collection Only — No Expense Confusion) */}
                <div className="rounded-xl bg-white/75 border border-white/90 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-neutral-600">
                      <span className="w-2 h-2 rounded-full bg-neutral-900 shrink-0" aria-hidden="true" />
                      <span className="truncate">Aryan pending deposit</span>
                    </div>
                    <div className="text-sm font-semibold text-neutral-900 mt-0.5">
                      {loading
                        ? "—"
                        : formatINR(fundBalances.partners.Aryan.undepositedCollectedCash)}
                    </div>
                    <div className="text-[10px] font-light text-neutral-500">
                      Collected {formatINR(fundBalances.partners.Aryan.collected)} · Deposited{" "}
                      {formatINR(fundBalances.partners.Aryan.depositedToBank)}
                    </div>
                  </div>
                  {fundBalances.partners.Aryan.undepositedCollectedCash > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        openFundModal({
                          transfer_type: "deposit_to_bank",
                          from_party: "Aryan",
                          to_party: "Business Bank",
                          amount: fundBalances.partners.Aryan.undepositedCollectedCash,
                        })
                      }
                      className="px-3 h-8 rounded-full bg-black text-white text-[11px] font-medium hover:bg-neutral-800 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      Deposit {formatINR(fundBalances.partners.Aryan.undepositedCollectedCash)}
                    </button>
                  ) : (
                    <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[10px] font-medium shrink-0">
                      All Banked
                    </span>
                  )}
                </div>

                {/* Yug Deposit Tile (Sales Collection Only) */}
                <div className="rounded-xl bg-white/75 border border-white/90 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] text-neutral-600">
                      <span className="w-2 h-2 rounded-full bg-sky-500 shrink-0" aria-hidden="true" />
                      <span className="truncate">Yug pending deposit</span>
                    </div>
                    <div className="text-sm font-semibold text-neutral-900 mt-0.5">
                      {loading
                        ? "—"
                        : formatINR(fundBalances.partners.Yug.undepositedCollectedCash)}
                    </div>
                    <div className="text-[10px] font-light text-neutral-500">
                      Collected {formatINR(fundBalances.partners.Yug.collected)} · Deposited{" "}
                      {formatINR(fundBalances.partners.Yug.depositedToBank)}
                    </div>
                  </div>
                  {fundBalances.partners.Yug.undepositedCollectedCash > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        openFundModal({
                          transfer_type: "deposit_to_bank",
                          from_party: "Yug",
                          to_party: "Business Bank",
                          amount: fundBalances.partners.Yug.undepositedCollectedCash,
                        })
                      }
                      className="px-3 h-8 rounded-full bg-white text-neutral-900 border border-black/15 text-[11px] font-medium hover:bg-black hover:text-white transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      Deposit {formatINR(fundBalances.partners.Yug.undepositedCollectedCash)}
                    </button>
                  ) : (
                    <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[10px] font-medium shrink-0">
                      All Banked
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 50/50 Partner Expense Settlement Row */}
          <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-white/85 border border-black/10 text-neutral-800 flex items-center justify-center shrink-0">
                <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-neutral-900">
                  50/50 Expense Settlement
                </div>
                <p className="text-[11px] font-light text-neutral-600">
                  Aryan net spent{" "}
                  <strong className="font-medium text-neutral-900">
                    {formatINR(fundBalances.partners.Aryan.netExpenseFunded)}
                  </strong>{" "}
                  · Yug net spent{" "}
                  <strong className="font-medium text-neutral-900">
                    {formatINR(fundBalances.partners.Yug.netExpenseFunded)}
                  </strong>{" "}
                  · Equal 50% share:{" "}
                  <strong className="font-medium text-neutral-900">
                    {formatINR(fundBalances.expenseEqualizer.equalSharePerPartner)}
                  </strong>{" "}
                  each
                  {fundBalances.bank.expensesPaidDirectly > 0
                    ? ` (${formatINR(fundBalances.bank.expensesPaidDirectly)} paid directly by Bank)`
                    : ""}
                </p>
              </div>
            </div>

            {fundBalances.expenseEqualizer.isSettled || !fundBalances.expenseEqualizer.fromPartner ? (
              <span className="inline-flex items-center gap-1.5 px-3.5 h-8 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/80 text-xs font-medium shrink-0 self-start sm:self-auto">
                Expenses Settled 50/50
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className="px-3 py-1 rounded-full bg-white/85 border border-amber-300/80 text-xs font-medium text-neutral-900">
                  {fundBalances.expenseEqualizer.fromPartner} pays{" "}
                  {fundBalances.expenseEqualizer.toPartner}{" "}
                  <strong>{formatINR(fundBalances.expenseEqualizer.transferAmount)}</strong>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    openFundModal({
                      transfer_type: "partner_transfer",
                      from_party: fundBalances.expenseEqualizer.fromPartner || "Aryan",
                      to_party: fundBalances.expenseEqualizer.toPartner || "Yug",
                      amount: fundBalances.expenseEqualizer.transferAmount,
                      notes: "50/50 expense settlement",
                    })
                  }
                  className="inline-flex items-center gap-1 px-3.5 h-8 rounded-full bg-black text-white text-xs font-medium hover:bg-neutral-800 transition-all cursor-pointer"
                >
                  Settle 50/50
                </button>
              </div>
            )}
          </div>

          {/* Collapsible Monthly Bank Statement (Unified Tabbed View) */}
          {showBankStatement && (
            <div
              id="monthly-bank-statement"
              className="bg-white/55 backdrop-blur-xl rounded-[28px] border border-white/65 overflow-hidden shadow-none"
            >
              <div className="p-4 sm:p-5 border-b border-white/50 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h4 className="text-xs sm:text-sm font-medium text-neutral-900">
                    Bank Statement ({paymentSummary.selectedMonthLabel})
                  </h4>
                  <p className="text-[11px] font-light text-neutral-500 mt-0.5">
                    Opening{" "}
                    <strong className="font-medium text-neutral-900">
                      {formatINR(monthlyStatement.openingBalance)}
                    </strong>{" "}
                    · Inflows{" "}
                    <strong className="font-medium text-emerald-700">
                      +{formatINR(monthlyStatement.totalCredits)}
                    </strong>{" "}
                    · Outflows{" "}
                    <strong className="font-medium text-rose-600">
                      −{formatINR(monthlyStatement.totalDebits)}
                    </strong>{" "}
                    · Closing{" "}
                    <strong className="font-semibold text-neutral-950">
                      {formatINR(monthlyStatement.closingBalance)}
                    </strong>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setStatementTab("passbook")}
                    className={`px-3 h-8 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                      statementTab === "passbook"
                        ? "bg-black text-white border-black"
                        : "bg-white/80 text-neutral-700 border-black/10 hover:bg-white"
                    }`}
                  >
                    Bank Passbook ({monthlyStatement.entryCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatementTab("entries")}
                    className={`px-3 h-8 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                      statementTab === "entries"
                        ? "bg-black text-white border-black"
                        : "bg-white/80 text-neutral-700 border-black/10 hover:bg-white"
                    }`}
                  >
                    Fund &amp; Partner Log ({scopedFundTransfers.length})
                  </button>
                </div>
              </div>

              {statementTab === "passbook" ? (
                monthlyStatement.entries.length === 0 ? (
                  <div className="py-8 px-4 text-center text-xs text-neutral-500">
                    No bank inflows or outflows recorded for {paymentSummary.selectedMonthLabel} yet.
                  </div>
                ) : (
                  <>
                    <div className="md:hidden p-3 space-y-2">
                      {monthlyStatement.entries.map((entry) => {
                        const isManualTransfer = entry.id.startsWith("tr-");
                        return (
                          <div
                            key={`stmt-m-${entry.id}`}
                            className="rounded-2xl bg-white/80 border border-white p-3.5 text-xs space-y-1"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[10px] text-neutral-500 block">
                                  {formatDate(entry.date)} • {entry.methodOrRef}
                                </span>
                                <p className="font-medium text-neutral-900">{entry.title}</p>
                                {entry.notes && (
                                  <p className="text-[11px] font-light text-neutral-500 truncate">
                                    {entry.notes}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-start gap-1.5 shrink-0">
                                <div className="text-right">
                                  {entry.credit > 0 ? (
                                    <span className="font-semibold text-emerald-700 block">
                                      +{formatINR(entry.credit)}
                                    </span>
                                  ) : (
                                    <span className="font-semibold text-rose-600 block">
                                      −{formatINR(entry.debit)}
                                    </span>
                                  )}
                                  <span className="text-[10px] text-neutral-500 block">
                                    Bal: {formatINR(entry.runningBalance)}
                                  </span>
                                </div>
                                {isManualTransfer && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteTransfer(entry.sourceId)}
                                    disabled={deletingTransferId === entry.sourceId}
                                    aria-label={`Remove ${entry.title}`}
                                    className="w-7 h-7 rounded-full hover:bg-rose-50 text-neutral-400 hover:text-rose-600 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div
                      tabIndex={0}
                      role="region"
                      aria-label="Business bank passbook statement"
                      className="hidden md:block table-wrapper"
                    >
                      <table className="w-full text-left text-xs min-w-[760px]">
                        <thead className="bg-white/40 border-b border-white/60 text-neutral-500 font-normal">
                          <tr>
                            <th className="py-3 px-6">Date</th>
                            <th className="py-3 px-4">Particulars</th>
                            <th className="py-3 px-4">Mode / Ref</th>
                            <th className="py-3 px-4 text-right">Inflow (+)</th>
                            <th className="py-3 px-4 text-right">Outflow (−)</th>
                            <th className="py-3 px-4 text-right">Bank Balance</th>
                            <th className="py-3 px-6 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/50">
                          {monthlyStatement.entries.map((entry) => {
                            const isManualTransfer = entry.id.startsWith("tr-");
                            return (
                              <tr key={entry.id} className="hover:bg-white/40 transition-colors">
                                <td className="py-3 px-6 text-neutral-600 whitespace-nowrap">
                                  {formatDate(entry.date)}
                                </td>
                                <td className="py-3 px-4">
                                  <span className="font-medium text-neutral-900 block">
                                    {entry.title}
                                  </span>
                                  {entry.notes && (
                                    <span className="text-[11px] font-light text-neutral-500">
                                      {entry.notes}
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-neutral-600 font-light">
                                  {entry.methodOrRef}
                                </td>
                                <td className="py-3 px-4 text-right font-semibold text-emerald-700 tabular-nums">
                                  {entry.credit > 0 ? `+${formatINR(entry.credit)}` : "—"}
                                </td>
                                <td className="py-3 px-4 text-right font-semibold text-rose-600 tabular-nums">
                                  {entry.debit > 0 ? `−${formatINR(entry.debit)}` : "—"}
                                </td>
                                <td className="py-3 px-4 text-right font-semibold text-neutral-950 tabular-nums">
                                  {formatINR(entry.runningBalance)}
                                </td>
                                <td className="py-3 px-6 text-right">
                                  {isManualTransfer ? (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteTransfer(entry.sourceId)}
                                      disabled={deletingTransferId === entry.sourceId}
                                      aria-label={`Remove ${entry.title}`}
                                      className="inline-flex w-7 h-7 rounded-full hover:bg-rose-50 text-neutral-400 hover:text-rose-600 items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                  ) : (
                                    <span className="text-[11px] text-neutral-400">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )
              ) : scopedFundTransfers.length === 0 ? (
                <div className="py-8 px-4 text-center text-xs text-neutral-500">
                  No manual deposits, withdrawals, capital additions, or partner settlements recorded for{" "}
                  {paymentSummary.selectedMonthLabel} yet.
                </div>
              ) : (
                <div className="p-3 sm:p-4 space-y-2">
                  {scopedFundTransfers.map((tr) => (
                    <div
                      key={tr.id}
                      className="rounded-2xl bg-white/80 border border-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-full bg-neutral-100 border border-black/5 text-[10px] font-medium text-neutral-700">
                            {TRANSFER_TYPE_LABELS[tr.transfer_type]}
                          </span>
                          <span className="font-medium text-neutral-900">
                            {tr.from_party} → {tr.to_party}
                          </span>
                          <span className="text-[11px] text-neutral-500">
                            {formatDate(tr.transfer_date)}
                          </span>
                        </div>
                        {(tr.reference || tr.notes) && (
                          <p className="text-[11px] font-light text-neutral-500 mt-0.5 truncate">
                            {[tr.reference, tr.notes].filter(Boolean).join(" • ")}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="font-semibold text-neutral-950 tabular-nums">
                          {formatINR(tr.amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteTransfer(tr.id)}
                          disabled={deletingTransferId === tr.id}
                          aria-label={`Remove ${tr.from_party} to ${tr.to_party} entry`}
                          className="w-7 h-7 rounded-full hover:bg-rose-50 text-neutral-400 hover:text-rose-600 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* ── Section 1: Payment Collection Distribution ─────────────────────────── */}
        <section aria-labelledby="pay-dist-heading" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-black text-[#E0FE52] flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <h3 id="pay-dist-heading" className="text-sm font-semibold text-neutral-900">
                  Payment Collections Distribution
                </h3>
                <p className="text-[11px] font-light text-neutral-500">
                  Total collected across customer orders &amp; bills ({paymentSummary.selectedMonthLabel})
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={showOrderHistory}
                aria-controls="order-collections-history"
                onClick={() => setShowOrderHistory((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full border text-xs font-medium transition-all cursor-pointer ${
                  showOrderHistory
                    ? "bg-black text-white border-black"
                    : "bg-white/80 hover:bg-black hover:text-white text-neutral-800 border-black/10"
                }`}
              >
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {showOrderHistory
                    ? "Hide History"
                    : `Show History (${orderCollectionRows.length})`}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${showOrderHistory ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>

              <Link
                href="/payments"
                className="inline-flex items-center gap-1 px-3.5 h-9 rounded-full bg-white/80 hover:bg-black hover:text-white border border-black/10 text-xs font-medium text-neutral-800 transition-all"
              >
                <span>All Payments</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none min-w-0 flex flex-col justify-between">
              <div>
                <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                  {effectiveSelectedMonth === "all"
                    ? "Total payment collections (All time)"
                    : `Total collections (${paymentSummary.selectedMonthLabel})`}
                </span>
                <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight">
                  {loading ? "—" : formatINR(paymentSummary.scopedTotal)}
                </div>
              </div>
              <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-1.5">
                {effectiveSelectedMonth === "all"
                  ? `Across ${paymentSummary.allTimeCount} receipts · This month: ${formatINR(paymentSummary.currentMonthTotal)}`
                  : `All-time collected: ${formatINR(paymentSummary.allTimeTotal)} (${paymentSummary.allTimeCount} receipts)`}
              </p>
            </div>

            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none min-w-0 flex flex-col justify-between sm:col-span-2">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-light text-neutral-500">
                    Collections by Collector ({paymentSummary.selectedMonthLabel})
                  </span>
                  {paymentSummary.unassignedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setOnlyUnassigned((prev) => {
                          const next = !prev;
                          if (next) setShowOrderHistory(true);
                          return next;
                        });
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer transition-colors ${
                        onlyUnassigned
                          ? "bg-amber-600 text-white border-amber-600"
                          : "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
                      }`}
                    >
                      <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>
                        {paymentSummary.unassignedCount} Unassigned (
                        {formatINR(paymentSummary.unassignedTotal)})
                      </span>
                    </button>
                  )}
                </div>

                <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight truncate">
                  {loading
                    ? "—"
                    : paymentSummary.topPartner
                    ? `${paymentSummary.topPartner.collector} (${paymentSummary.topPartner.percentage}%)`
                    : paymentSummary.unassignedCount > 0
                    ? "Tag old payments in History"
                    : "No collections yet"}
                </div>

                {paymentSummary.scopedTotal > 0 && (
                  <div
                    className="h-2.5 w-full rounded-full overflow-hidden bg-black/5 flex gap-0.5 mt-2.5"
                    aria-label="Payment distribution bar"
                  >
                    {paymentTiles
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

              <div
                className={`grid gap-2 mt-3 ${
                  paymentTiles.length >= 5
                    ? "grid-cols-2 sm:grid-cols-5"
                    : paymentTiles.length === 4
                    ? "grid-cols-2 sm:grid-cols-4"
                    : "grid-cols-2 sm:grid-cols-3"
                }`}
              >
                {paymentTiles.map((item) => (
                  <div
                    key={item.collector}
                    className="rounded-xl bg-white/75 border border-white/90 px-3 py-2"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] text-neutral-600">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${COLLECTOR_BAR_CLASSES[item.collector]}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.collector}</span>
                      <span className="ml-auto text-[10px] text-neutral-500">
                        {item.percentage}%
                      </span>
                    </div>
                    <div className="text-xs sm:text-sm font-semibold text-neutral-900 mt-0.5">
                      {formatINR(item.amount)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* On-Demand Order-Wise Collections History */}
          {showOrderHistory && (
            <div
              id="order-collections-history"
              className="bg-white/55 backdrop-blur-xl rounded-[28px] border border-white/65 overflow-hidden shadow-none"
            >
            <div className="p-4 sm:p-5 border-b border-white/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-xs sm:text-sm font-medium text-neutral-900">
                  Order-Wise Payment Collections
                </h4>
                <p className="text-[11px] font-light text-neutral-500">
                  See how much Aryan, Yug, Business Bank, or Other collected from each particular order or bill
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Filter order collections"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Search order #, bill #, customer..."
                    className="w-full h-9 pl-9 pr-3 text-xs bg-white/80 rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
                  />
                </div>
              </div>
            </div>

            {loading ? (
              <div className="py-10 text-center text-xs text-neutral-500">
                Loading order collections...
              </div>
            ) : orderCollectionRows.length === 0 ? (
              <div className="py-10 text-center text-xs text-neutral-500">
                {onlyUnassigned
                  ? "No unassigned collections left in this period."
                  : "No payment collections recorded in this period."}
              </div>
            ) : (
              <>
                {/* Mobile Order Collection Cards */}
                <div className="md:hidden p-3 space-y-2.5">
                  {orderCollectionRows.map((row) => (
                    <div
                      key={row.key}
                      className="rounded-2xl bg-white/75 border border-white/90 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          {row.order_id && row.order_number ? (
                            <Link
                              href={`/orders/${row.order_id}`}
                              className="font-mono text-xs font-semibold text-neutral-900 hover:underline block"
                            >
                              {row.order_number}
                            </Link>
                          ) : (
                            <span className="font-mono text-xs font-semibold text-neutral-900 block">
                              {row.bill_label}
                            </span>
                          )}
                          <p className="text-xs font-medium text-neutral-800 truncate">
                            {row.customer_name}
                          </p>
                          <p className="text-[10px] text-neutral-500 font-light truncate">
                            {row.bill_label} • {formatDate(row.latest_date)}
                          </p>
                        </div>
                        <span className="text-sm font-semibold text-neutral-950 shrink-0">
                          {formatINR(row.total)}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px]">
                        <div className="rounded-lg bg-neutral-900 text-white px-2.5 py-1.5">
                          <span className="text-[10px] text-neutral-300 block">Aryan</span>
                          <span className="font-semibold text-[#E0FE52]">
                            {formatINR(row.totals.Aryan)}
                          </span>
                        </div>
                        <div className="rounded-lg bg-sky-50 text-sky-900 border border-sky-200/70 px-2.5 py-1.5">
                          <span className="text-[10px] text-sky-700 block">Yug</span>
                          <span className="font-semibold">{formatINR(row.totals.Yug)}</span>
                        </div>
                        <div className="rounded-lg bg-emerald-50 text-emerald-900 border border-emerald-200/70 px-2.5 py-1.5">
                          <span className="text-[10px] text-emerald-700 block">Bank</span>
                          <span className="font-semibold">{formatINR(row.totals["Business Bank"])}</span>
                        </div>
                        <div
                          className={`rounded-lg border px-2.5 py-1.5 ${
                            row.totals.Unassigned > 0 && row.totals.Other === 0
                              ? "bg-amber-50 text-amber-900 border-amber-200/80"
                              : "bg-white border-black/10"
                          }`}
                        >
                          <span
                            className={`text-[10px] block ${
                              row.totals.Unassigned > 0 && row.totals.Other === 0
                                ? "text-amber-700"
                                : "text-neutral-500"
                            }`}
                          >
                            {row.totals.Unassigned > 0 && row.totals.Other === 0
                              ? "Unassigned"
                              : row.totals.Unassigned > 0
                              ? "Other / Unass."
                              : "Other"}
                          </span>
                          <span className="font-semibold">
                            {formatINR(row.totals.Other + row.totals.Unassigned)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap justify-end gap-1.5 pt-1 border-t border-black/5">
                        {row.payments.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setEditingPayment(p)}
                            className="inline-flex items-center gap-1 px-2.5 h-8 rounded-full bg-white border border-black/10 text-[11px] font-medium text-neutral-800 cursor-pointer"
                          >
                            <Edit2 className="w-3 h-3" aria-hidden="true" />
                            <span>
                              {p.collected_by === "Unassigned"
                                ? `Assign ${formatINR(p.amount)}`
                                : `Edit ${p.collected_by} (${formatINR(p.amount)})`}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block table-wrapper">
                  <table className="w-full text-left text-xs min-w-[780px]">
                    <thead className="bg-white/40 border-b border-white/60 text-neutral-500 font-normal">
                      <tr>
                        <th className="py-3.5 px-6">Order / Bill</th>
                        <th className="py-3.5 px-4">Customer</th>
                        <th className="py-3.5 px-4 text-right">Aryan Collected</th>
                        <th className="py-3.5 px-4 text-right">Yug Collected</th>
                        <th className="py-3.5 px-4 text-right">Bank Collected</th>
                        <th className="py-3.5 px-4 text-right">Other</th>
                        <th className="py-3.5 px-4 text-right">Unassigned</th>
                        <th className="py-3.5 px-4 text-right">Total</th>
                        <th className="py-3.5 px-6 text-right">Tag / Split</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/50">
                      {orderCollectionRows.map((row) => (
                        <tr key={row.key} className="hover:bg-white/40 transition-colors">
                          <td className="py-3.5 px-6">
                            {row.order_id && row.order_number ? (
                              <Link
                                href={`/orders/${row.order_id}`}
                                className="font-mono font-semibold text-neutral-900 hover:underline block"
                              >
                                {row.order_number}
                              </Link>
                            ) : null}
                            <span className="text-[11px] text-neutral-500 block">
                              {row.bill_label}
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            <span className="font-normal text-neutral-900 block">
                              {row.customer_name}
                            </span>
                            <span className="text-[11px] font-light text-neutral-500">
                              {formatDate(row.latest_date)}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right font-semibold text-neutral-900 tabular-nums">
                            {row.totals.Aryan > 0 ? formatINR(row.totals.Aryan) : "—"}
                          </td>
                          <td className="py-3.5 px-4 text-right font-semibold text-sky-800 tabular-nums">
                            {row.totals.Yug > 0 ? formatINR(row.totals.Yug) : "—"}
                          </td>
                          <td className="py-3.5 px-4 text-right font-semibold text-emerald-800 tabular-nums">
                            {row.totals["Business Bank"] > 0
                              ? formatINR(row.totals["Business Bank"])
                              : "—"}
                          </td>
                          <td className="py-3.5 px-4 text-right text-neutral-700 tabular-nums">
                            {row.totals.Other > 0 ? formatINR(row.totals.Other) : "—"}
                          </td>
                          <td className="py-3.5 px-4 text-right font-medium text-amber-700 tabular-nums">
                            {row.totals.Unassigned > 0 ? formatINR(row.totals.Unassigned) : "—"}
                          </td>
                          <td className="py-3.5 px-4 text-right font-semibold text-neutral-950 tabular-nums">
                            {formatINR(row.total)}
                          </td>
                          <td className="py-3.5 px-6 text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1">
                              {row.payments.map((p) => (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => setEditingPayment(p)}
                                  className={`inline-flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-medium border cursor-pointer transition-all ${
                                    p.collected_by === "Unassigned"
                                      ? "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
                                      : "bg-white/85 text-neutral-800 border-black/10 hover:bg-black hover:text-white"
                                  }`}
                                >
                                  <Edit2 className="w-3 h-3" aria-hidden="true" />
                                  <span>
                                    {p.collected_by === "Unassigned" ? "Assign" : p.collected_by}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                </table>
                </div>
              </>
            )}
            </div>
          )}
        </section>

        {/* ── Section 2: Business Expense Distribution ───────────────────────────── */}
        <section aria-labelledby="exp-dist-heading" className="space-y-4 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-white text-neutral-900 border border-black/10 flex items-center justify-center shrink-0">
                <Receipt className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <h3 id="exp-dist-heading" className="text-sm font-semibold text-neutral-900">
                  Business Expense Distribution
                </h3>
                <p className="text-[11px] font-light text-neutral-500">
                  Total business spend split by who paid ({expenseSummary.selectedMonthLabel})
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setExpenseModal({ open: true, mode: "create", expense: null })
                }
                className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full bg-black text-white text-xs font-medium shadow-sm hover:scale-[1.02] active:scale-[0.98] transition-all cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5 text-[#E0FE52]" aria-hidden="true" />
                <span>Add Expense</span>
              </button>

              <button
                type="button"
                aria-expanded={showExpenseHistory}
                aria-controls="expense-distribution-history"
                onClick={() => setShowExpenseHistory((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3.5 h-9 rounded-full border text-xs font-medium transition-all cursor-pointer ${
                  showExpenseHistory
                    ? "bg-black text-white border-black"
                    : "bg-white/80 hover:bg-black hover:text-white text-neutral-800 border-black/10"
                }`}
              >
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {showExpenseHistory
                    ? "Hide History"
                    : `Show History (${filteredExpensesHistory.length})`}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${showExpenseHistory ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>

              <Link
                href="/expenses"
                className="inline-flex items-center gap-1 px-3.5 h-9 rounded-full bg-white/80 hover:bg-black hover:text-white border border-black/10 text-xs font-medium text-neutral-800 transition-all"
              >
                <span>All Expenses</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none min-w-0 flex flex-col justify-between">
              <div>
                <span className="text-[11px] sm:text-xs font-light text-neutral-500 block">
                  {effectiveSelectedMonth === "all"
                    ? "Total business expenses (All time)"
                    : `Total expenses (${expenseSummary.selectedMonthLabel})`}
                </span>
                <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight">
                  {loading ? "—" : formatINR(expenseSummary.scopedTotal)}
                </div>
              </div>
              <p className="text-[10px] sm:text-[11px] font-light text-neutral-500 mt-1.5">
                {effectiveSelectedMonth === "all"
                  ? `Across ${expenseSummary.allTimeCount} bills · This month: ${formatINR(expenseSummary.currentMonthTotal)}`
                  : `All-time business spend: ${formatINR(expenseSummary.allTimeTotal)} (${expenseSummary.allTimeCount} bills)`}
              </p>
            </div>

            <div className="bg-white/55 backdrop-blur-xl border border-white/65 rounded-[24px] p-4 sm:p-5 shadow-none min-w-0 flex flex-col justify-between sm:col-span-2">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] sm:text-xs font-light text-neutral-500">
                    Expenses Paid By ({expenseSummary.selectedMonthLabel})
                  </span>
                  <span className="text-[11px] font-light text-neutral-500">
                    {scopedExpensesCount} {scopedExpensesCount === 1 ? "bill" : "bills"}
                  </span>
                </div>
                <div className="text-2xl sm:text-3xl font-semibold text-neutral-900 mt-1 tracking-tight truncate">
                  {loading
                    ? "—"
                    : expenseSummary.topPayer
                    ? `${expenseSummary.topPayer.payer} (${expenseSummary.topPayer.percentage}%)`
                    : "No expenses yet"}
                </div>

                {expenseSummary.scopedTotal > 0 && (
                  <div
                    className="h-2.5 w-full rounded-full overflow-hidden bg-black/5 flex gap-0.5 mt-2.5"
                    aria-label="Expense distribution bar"
                  >
                    {expenseSummary.payerDistribution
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

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">
                {expenseSummary.payerDistribution.map((item) => (
                  <div
                    key={item.payer}
                    className="rounded-xl bg-white/75 border border-white/90 px-3 py-2"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] text-neutral-600">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${EXPENSE_PAYER_BAR_CLASSES[item.payer]}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.payer}</span>
                      <span className="ml-auto text-[10px] text-neutral-500">
                        {item.percentage}%
                      </span>
                    </div>
                    <div className="text-xs sm:text-sm font-semibold text-neutral-900 mt-0.5">
                      {formatINR(item.amount)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* On-Demand Business Expense History */}
          {showExpenseHistory && (
            <div
              id="expense-distribution-history"
              className="bg-white/55 backdrop-blur-xl rounded-[28px] border border-white/65 overflow-hidden shadow-none"
            >
              <div className="p-4 sm:p-5 border-b border-white/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-xs sm:text-sm font-medium text-neutral-900">
                    Business Expense History
                  </h4>
                  <p className="text-[11px] font-light text-neutral-500">
                    Recorded bills for {expenseSummary.selectedMonthLabel}
                  </p>
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Filter expense history"
                    value={expenseSearch}
                    onChange={(e) => setExpenseSearch(e.target.value)}
                    placeholder="Search expense, vendor, payer..."
                    className="w-full h-9 pl-9 pr-3 text-xs bg-white/80 rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
                  />
                </div>
              </div>

              {filteredExpensesHistory.length === 0 ? (
                <div className="py-10 text-center text-xs text-neutral-500">
                  No expenses recorded in this period.
                </div>
              ) : (
                <>
                  <div className="md:hidden p-3 space-y-2.5">
                    {filteredExpensesHistory.map((exp) => (
                      <div
                        key={`dist-exp-m-${exp.id}`}
                        className="rounded-2xl bg-white/75 border border-white/90 p-3.5 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-[10px] text-neutral-500 block">
                              {formatDate(exp.date)}
                            </span>
                            <p className="font-medium text-neutral-900 truncate">
                              {exp.expense_name}
                            </p>
                            <p className="text-[11px] text-neutral-500 font-light truncate">
                              {exp.payment_method}
                              {exp.vendor ? ` • ${exp.vendor}` : ""}
                            </p>
                          </div>
                          <span className="font-semibold text-rose-600 shrink-0 tabular-nums">
                            {formatINR(exp.amount)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-black/5">
                          <ExpensePayerBadges expense={exp} compact />
                          <button
                            type="button"
                            onClick={() =>
                              setExpenseModal({ open: true, mode: "edit", expense: exp })
                            }
                            aria-label={`Edit ${exp.expense_name}`}
                            className="inline-flex items-center gap-1 px-2.5 h-7 rounded-full bg-white border border-black/10 text-[11px] font-medium text-neutral-800 cursor-pointer shrink-0"
                          >
                            <Edit2 className="w-3 h-3" aria-hidden="true" />
                            <span>Edit / Split</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden md:block table-wrapper">
                    <table className="w-full text-left text-xs min-w-[720px]">
                      <thead className="bg-white/40 border-b border-white/60 text-neutral-500 font-normal">
                        <tr>
                          <th className="py-3.5 px-6">Date</th>
                          <th className="py-3.5 px-4">Expense</th>
                          <th className="py-3.5 px-4">Paid By</th>
                          <th className="py-3.5 px-4">Vendor &amp; Method</th>
                          <th className="py-3.5 px-4 text-right">Amount</th>
                          <th className="py-3.5 px-6 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/50">
                        {filteredExpensesHistory.map((exp) => (
                          <tr key={`dist-exp-${exp.id}`} className="hover:bg-white/40 transition-colors">
                            <td className="py-3.5 px-6 text-neutral-600 whitespace-nowrap">
                              {formatDate(exp.date)}
                            </td>
                            <td className="py-3.5 px-4 font-medium text-neutral-900">
                              {exp.expense_name}
                            </td>
                            <td className="py-3.5 px-4">
                              <ExpensePayerBadges expense={exp} />
                            </td>
                            <td className="py-3.5 px-4 text-neutral-600 font-light">
                              {exp.vendor ? `${exp.vendor} • ` : ""}
                              {exp.payment_method}
                            </td>
                            <td className="py-3.5 px-4 text-right font-semibold text-rose-600 tabular-nums whitespace-nowrap">
                              {formatINR(exp.amount)}
                            </td>
                            <td className="py-3.5 px-6 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpenseModal({ open: true, mode: "edit", expense: exp })
                                }
                                aria-label={`Edit ${exp.expense_name}`}
                                className="inline-flex items-center gap-1 px-2.5 h-8 rounded-full bg-white/85 hover:bg-black hover:text-white border border-black/10 text-[11px] font-medium text-neutral-800 transition-all cursor-pointer"
                              >
                                <Edit2 className="w-3 h-3" aria-hidden="true" />
                                <span>Edit / Split</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </div>

      <PaymentCollectorModal
        open={Boolean(editingPayment)}
        payment={editingPayment}
        onClose={() => setEditingPayment(null)}
        onSuccess={() => loadData()}
      />

      <FundTransferModal
        open={fundModalOpen}
        preset={fundModalPreset}
        balances={fundBalances}
        onClose={() => setFundModalOpen(false)}
        onSuccess={() => loadData()}
      />

      <ExpenseFormModal
        open={expenseModal.open}
        mode={expenseModal.mode}
        expense={expenseModal.expense}
        onClose={() => setExpenseModal({ open: false, mode: "create", expense: null })}
        onSuccess={async (saved) => {
          toast.success(
            expenseModal.mode === "edit"
              ? `Updated "${saved.expense_name}"`
              : `Recorded "${saved.expense_name}" (${formatINR(saved.amount)})`
          );
          setExpenseModal({ open: false, mode: "create", expense: null });
          await loadData();
        }}
      />
    </div>
  );
}
