import { round2 } from "@/lib/calculations/money";
import {
  extractMonthOptionsFromDates,
  formatMonthKeyLabel,
  type MonthOption,
  toIstYMD,
} from "@/lib/formatting/dates";
import {
  EXPENSE_PAYERS,
  formatExpensePayersLabel,
  getExpensePayerSplits,
  isSplitExpense,
  type ExpensePayer,
  type ExpenseRecord,
} from "@/lib/expenses/expense-record";

export type ExpenseMonthOption = MonthOption;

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

export const formatExpenseMonthLabel = formatMonthKeyLabel;

/**
 * Builds distinct YYYY-MM month options sorted newest first from recorded expenses.
 */
export function getExpenseMonthOptions(
  expenses: readonly Pick<ExpenseRecord, "date">[]
): ExpenseMonthOption[] {
  return extractMonthOptionsFromDates(expenses.map((e) => e.date));
}

/**
 * Filters an expense list by selected month ("all" or "YYYY-MM"), payer ("all" | "Split" | ExpensePayer),
 * and search query (including split payer shares).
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

    const splits = getExpensePayerSplits(e);
    if (selectedPayer && selectedPayer !== "all") {
      if (selectedPayer === "Split") {
        if (!isSplitExpense(e)) return false;
      } else if (!splits.some((s) => s.payer === selectedPayer)) {
        return false;
      }
    }

    if (!q) return true;

    const splitLabel = formatExpensePayersLabel(e).toLowerCase();
    return (
      e.expense_name.toLowerCase().includes(q) ||
      e.vendor.toLowerCase().includes(q) ||
      e.description.toLowerCase().includes(q) ||
      e.paid_by.toLowerCase().includes(q) ||
      splitLabel.includes(q) ||
      splits.some((s) => s.payer.toLowerCase().includes(q)) ||
      e.payment_method.toLowerCase().includes(q)
    );
  });
}

/**
 * Computes All-Time business expense totals and period-scoped (default "all") payer distribution.
 * Split expenses credit each payer with their exact rupee share while counting the bill total once.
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
    "Business Bank": 0,
    Other: 0,
  };
  const payerCounts: Record<ExpensePayer, number> = {
    Aryan: 0,
    Yug: 0,
    "Business Bank": 0,
    Other: 0,
  };

  let scopedSum = 0;
  for (const exp of scopedExpenses) {
    const amt = Math.max(0, Number(exp.amount) || 0);
    scopedSum += amt;
    for (const leg of getExpensePayerSplits(exp)) {
      const legAmt = Math.max(0, Number(leg.amount) || 0);
      if (legAmt <= 0) continue;
      payerTotals[leg.payer] = (payerTotals[leg.payer] || 0) + legAmt;
      payerCounts[leg.payer] = (payerCounts[leg.payer] || 0) + 1;
    }
  }

  const roundedAllTimeTotal = round2(allTimeSum);
  const roundedCurrentMonthTotal = round2(currentMonthSum);
  const roundedScopedTotal = round2(scopedSum);

  const roundedPayerTotals: Record<ExpensePayer, number> = {
    Aryan: round2(payerTotals.Aryan),
    Yug: round2(payerTotals.Yug),
    "Business Bank": round2(payerTotals["Business Bank"]),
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
