"use client";

import { formatINR } from "@/lib/formatting/currency";
import {
  getExpensePayerSplits,
  isSplitExpense,
  type ExpensePayer,
  type ExpenseRecord,
} from "@/lib/expenses/expense-record";

export const EXPENSE_PAYER_BADGE_CLASSES: Record<ExpensePayer, string> = {
  Aryan: "bg-neutral-900 text-[#E0FE52] border-neutral-900",
  Yug: "bg-sky-50 text-sky-800 border-sky-200/80",
  "Business Bank": "bg-emerald-50 text-emerald-800 border-emerald-200/80",
  Other: "bg-white/80 text-neutral-800 border-black/10",
};

export const EXPENSE_PAYER_BAR_CLASSES: Record<ExpensePayer, string> = {
  Aryan: "bg-neutral-900",
  Yug: "bg-sky-500",
  "Business Bank": "bg-emerald-500",
  Other: "bg-amber-400",
};

interface ExpensePayerBadgesProps {
  expense: Pick<ExpenseRecord, "paid_by" | "amount" | "payer_splits" | "is_split">;
  compact?: boolean;
}

/**
 * Renders either a single payer badge or per-payer share pills when an expense is split.
 */
export function ExpensePayerBadges({ expense, compact = false }: ExpensePayerBadgesProps) {
  const splits = getExpensePayerSplits(expense);
  const split = isSplitExpense(expense);

  if (!split) {
    const payer = splits[0]?.payer || "Other";
    return (
      <span
        className={`inline-flex items-center px-2.5 py-0.5 rounded-full font-medium border ${
          compact ? "text-[10px]" : "text-[11px]"
        } ${EXPENSE_PAYER_BADGE_CLASSES[payer]}`}
      >
        {compact ? `Paid by ${payer}` : payer}
      </span>
    );
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1 min-w-0">
      <span
        className={`inline-flex items-center px-2 py-0.5 rounded-full font-semibold border border-violet-200 bg-violet-50 text-violet-800 ${
          compact ? "text-[10px]" : "text-[10px]"
        }`}
      >
        Split
      </span>
      {splits.map((leg) => (
        <span
          key={leg.payer}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium border tabular-nums ${
            compact ? "text-[10px]" : "text-[11px]"
          } ${EXPENSE_PAYER_BADGE_CLASSES[leg.payer]}`}
        >
          <span>{leg.payer}</span>
          <span className="opacity-85">{formatINR(leg.amount)}</span>
        </span>
      ))}
    </div>
  );
}
