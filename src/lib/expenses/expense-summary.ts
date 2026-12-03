import { round2 } from "@/lib/calculations/money";
import { toIstYMD } from "@/lib/formatting/dates";
import {
  EXPENSE_PAYERS,
  type ExpensePayer,
  type ExpenseRecord,
} from "@/lib/expenses/expense-record";

export interface ExpenseMonthOption {
  value: string;
  label: string;
  count: number;
}

export interface ExpensePayerDistributionItem {
  payer: ExpensePayer;
  amount: number;
  count: number;
  percentage: number;
}

export interface ExpenseDistributionSummary {
  selectedMonth: string;
  selectedMonthLabel: string;
  allTimeTotal: number;
  allTimeCount: number;
  currentMonthTotal: number;
  scopedTotal: number;
  scopedCount: number;
  payerTotals: Record<ExpensePayer, number>;
  payerDistribution: ExpensePayerDistributionItem[];
  topPayer: ExpensePayerDistributionItem | null;
}

const MONTH_KEY_RE = /^(\d{4})-(\d{2})$/;

/**
 * Formats a YYYY-MM month key as a human-readable month label (e.g. "December 2026")
 * using UTC calendar components so local timezones never shift the month boundary.
 */
export function formatExpenseMonthLabel(monthKey: string): string {
  if (!monthKey || monthKey === "all") return "All Time";
  const match = monthKey.trim().match(MONTH_KEY_RE);
  if (!match) return monthKey;

  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return monthKey;
  }

  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

/**
 * Builds distinct YYYY-MM month options sorted newest first from recorded expenses.
 */
export function getExpenseMonthOptions(
  expenses: readonly Pick<ExpenseRecord, "date">[]
): ExpenseMonthOption[] {
  const countsByMonth = new Map<string, number>();

  for (const exp of expenses) {
    const rawDate = (exp.date || "").trim();
    const monthKey = rawDate.slice(0, 7);
    if (!MONTH_KEY_RE.test(monthKey)) continue;
    countsByMonth.set(monthKey, (countsByMonth.get(monthKey) || 0) + 1);
  }

  return Array.from(countsByMonth.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([value, count]) => ({
      value,
      label: formatExpenseMonthLabel(value),
      count,
    }));
}

/**
 * Filters an expense list by selected month ("all" or "YYYY-MM"), payer, and search query.
 */
export function filterExpensesByCriteria(
  expenses: readonly ExpenseRecord[],
  criteria: {
    selectedMonth: string;
    selectedPayer: string;
    search: string;
  }
): ExpenseRecord[] {
  const { selectedMonth, selectedPayer, search } = criteria;
  const q = search.trim().toLowerCase();

  return expenses.filter((e) => {
    if (selectedMonth && selectedMonth !== "all" && !e.date?.startsWith(selectedMonth)) {
      return false;
    }
    if (selectedPayer && selectedPayer !== "all" && e.paid_by !== selectedPayer) {
      return false;
    }
    if (!q) return true;

    return (
      e.expense_name.toLowerCase().includes(q) ||
      e.vendor.toLowerCase().includes(q) ||
      e.description.toLowerCase().includes(q) ||
      e.paid_by.toLowerCase().includes(q) ||
      e.payment_method.toLowerCase().includes(q)
    );
  });
}

/**
 * Computes All-Time business expense totals and period-scoped (default "all") payer distribution.
 */
export function computeExpenseDistributionSummary(
  expenses: readonly ExpenseRecord[],
  selectedMonth: string = "all",
  currentMonthKey: string = toIstYMD().slice(0, 7)
): ExpenseDistributionSummary {
  let allTimeSum = 0;
  let currentMonthSum = 0;

  for (const exp of expenses) {
    const amt = Math.max(0, Number(exp.amount) || 0);
    allTimeSum += amt;
    if (currentMonthKey && exp.date?.startsWith(currentMonthKey)) {
      currentMonthSum += amt;
    }
  }

  const scopedExpenses =
    selectedMonth && selectedMonth !== "all"
      ? expenses.filter((e) => e.date?.startsWith(selectedMonth))
      : expenses;

  const payerTotals: Record<ExpensePayer, number> = {
    Aryan: 0,
    Yug: 0,
    Other: 0,
  };
  const payerCounts: Record<ExpensePayer, number> = {
    Aryan: 0,
    Yug: 0,
    Other: 0,
  };

  let scopedSum = 0;
  for (const exp of scopedExpenses) {
    const amt = Math.max(0, Number(exp.amount) || 0);
    scopedSum += amt;
    payerTotals[exp.paid_by] = (payerTotals[exp.paid_by] || 0) + amt;
    payerCounts[exp.paid_by] = (payerCounts[exp.paid_by] || 0) + 1;
  }

  const roundedAllTimeTotal = round2(allTimeSum);
  const roundedCurrentMonthTotal = round2(currentMonthSum);
  const roundedScopedTotal = round2(scopedSum);

  const roundedPayerTotals: Record<ExpensePayer, number> = {
    Aryan: round2(payerTotals.Aryan),
    Yug: round2(payerTotals.Yug),
    Other: round2(payerTotals.Other),
  };

  const payerDistribution: ExpensePayerDistributionItem[] = EXPENSE_PAYERS.map((payer) => {
    const amount = roundedPayerTotals[payer];
    const percentage =
      roundedScopedTotal > 0 ? Number(((amount / roundedScopedTotal) * 100).toFixed(1)) : 0;
    return {
      payer,
      amount,
      count: payerCounts[payer],
      percentage,
    };
  });

  const topPayer =
    [...payerDistribution]
      .filter((item) => item.amount > 0)
      .sort((a, b) => b.amount - a.amount)[0] || null;

  return {
    selectedMonth: selectedMonth || "all",
    selectedMonthLabel: formatExpenseMonthLabel(selectedMonth || "all"),
    allTimeTotal: roundedAllTimeTotal,
    allTimeCount: expenses.length,
    currentMonthTotal: roundedCurrentMonthTotal,
    scopedTotal: roundedScopedTotal,
    scopedCount: scopedExpenses.length,
    payerTotals: roundedPayerTotals,
    payerDistribution,
    topPayer,
  };
}
