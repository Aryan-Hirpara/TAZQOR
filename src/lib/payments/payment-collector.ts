import { round2 } from "@/lib/calculations/money";
import {
  extractMonthOptionsFromDates,
  formatMonthKeyLabel,
  type MonthOption,
  toIstYMD,
} from "@/lib/formatting/dates";

export const PAYMENT_COLLECTORS = ["Aryan", "Yug", "Business Bank", "Other"] as const;
export type PaymentCollector = (typeof PAYMENT_COLLECTORS)[number];
export type PaymentCollectorStatus = PaymentCollector | "Unassigned";

const COLLECTOR_TAG_LINE_RE =
  /^\[Collected by:\s*(Aryan|Yug|Business Bank|Other)\](?:\r?\n([\s\S]*))?$/i;

export function isValidPaymentCollector(value: unknown): value is PaymentCollector {
  return (
    typeof value === "string" &&
    (PAYMENT_COLLECTORS as readonly string[]).includes(value.trim())
  );
}

export function normalizePaymentCollector(value: unknown): PaymentCollector | null {
  if (typeof value !== "string") return null;
  const lower = value.trim().toLowerCase();
  if (lower === "aryan") return "Aryan";
  if (lower === "yug") return "Yug";
  if (lower === "business bank" || lower === "bank" || lower === "business_bank") {
    return "Business Bank";
  }
  if (lower === "other") return "Other";
  return null;
}

/**
 * Strips any legacy/fallback `[Collected by: ...]` header from payment notes.
 */
export function stripCollectorNotesPrefix(rawNotes: string | null | undefined): string {
  const raw = typeof rawNotes === "string" ? rawNotes.trim() : "";
  if (!raw) return "";
  const match = raw.match(COLLECTOR_TAG_LINE_RE);
  if (!match) return raw;
  return (match[2] || "").trim();
}

/**
 * Encodes collector identity cleanly into notes when `payments.collected_by` column
 * is not yet migrated in remote Supabase, preserving human notes cleanly.
 */
export function formatPaymentNotesWithCollector(
  collector: PaymentCollector,
  rawNotes: string | null | undefined
): string {
  const cleanNotes = stripCollectorNotesPrefix(rawNotes);
  const tag = `[Collected by: ${collector}]`;
  return cleanNotes ? `${tag}\n${cleanNotes}` : tag;
}

/**
 * Resolves collector identity from either native `collected_by` column or `[Collected by: ...]` note tag.
 */
export function parsePaymentCollectorAndNotes(
  rawCollectedBy: unknown,
  rawNotes: string | null | undefined
): {
  collectedBy: PaymentCollectorStatus;
  explicitCollector: PaymentCollector | null;
  cleanNotes: string;
} {
  const rawNoteStr = typeof rawNotes === "string" ? rawNotes.trim() : "";
  const match = rawNoteStr.match(COLLECTOR_TAG_LINE_RE);
  const tagCollector = match ? normalizePaymentCollector(match[1]) : null;
  const colCollector = normalizePaymentCollector(rawCollectedBy);
  const explicitCollector = colCollector || tagCollector;

  return {
    collectedBy: explicitCollector || "Unassigned",
    explicitCollector,
    cleanNotes: stripCollectorNotesPrefix(rawNoteStr),
  };
}

export function isMissingCollectedByColumnError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "PGRST204" || error.code === "42703" || error.code === "PGRST202") {
    return true;
  }
  const msg = (error.message || "").toLowerCase();
  return msg.includes("collected_by") || msg.includes("p_collected_by");
}

export function isPaymentCollectorConstraintError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "23514") return true;
  const msg = (error.message || "").toLowerCase();
  return msg.includes("payments_collected_by_check") || msg.includes("check constraint");
}

export interface PaymentCollectionRecordLike {
  id?: string;
  amount: number;
  payment_date: string;
  collected_by: PaymentCollectorStatus;
  customer_name?: string;
  reference?: string;
  method?: string;
  allocated_to?: string;
  order_number?: string | null;
}

export interface CollectorDistributionItem {
  collector: PaymentCollectorStatus;
  amount: number;
  count: number;
  percentage: number;
}

export interface PaymentDistributionSummary {
  selectedMonth: string;
  selectedMonthLabel: string;
  allTimeTotal: number;
  allTimeCount: number;
  currentMonthTotal: number;
  scopedTotal: number;
  scopedCount: number;
  collectorTotals: Record<PaymentCollectorStatus, number>;
  collectorCounts: Record<PaymentCollectorStatus, number>;
  partnerDistribution: CollectorDistributionItem[];
  fullDistribution: CollectorDistributionItem[];
  topPartner: CollectorDistributionItem | null;
  unassignedTotal: number;
  unassignedCount: number;
}

export function getPaymentMonthOptions(
  payments: readonly Pick<PaymentCollectionRecordLike, "payment_date">[]
): MonthOption[] {
  return extractMonthOptionsFromDates(payments.map((p) => p.payment_date));
}

export function formatPaymentMonthLabel(monthKey: string): string {
  return formatMonthKeyLabel(monthKey);
}

/**
 * Computes All-Time and month-scoped payment collection totals and partner distribution.
 */
export function computePaymentDistributionSummary(
  payments: readonly Pick<PaymentCollectionRecordLike, "amount" | "payment_date" | "collected_by">[],
  selectedMonth: string = "all",
  currentMonthKey: string = toIstYMD().slice(0, 7)
): PaymentDistributionSummary {
  let allTimeSum = 0;
  let currentMonthSum = 0;

  for (const p of payments) {
    const amt = Math.max(0, Number(p.amount) || 0);
    allTimeSum += amt;
    if (currentMonthKey && p.payment_date?.startsWith(currentMonthKey)) {
      currentMonthSum += amt;
    }
  }

  const scoped =
    selectedMonth && selectedMonth !== "all"
      ? payments.filter((p) => p.payment_date?.startsWith(selectedMonth))
      : payments;

  const collectorTotals: Record<PaymentCollectorStatus, number> = {
    Aryan: 0,
    Yug: 0,
    "Business Bank": 0,
    Other: 0,
    Unassigned: 0,
  };
  const collectorCounts: Record<PaymentCollectorStatus, number> = {
    Aryan: 0,
    Yug: 0,
    "Business Bank": 0,
    Other: 0,
    Unassigned: 0,
  };

  let scopedSum = 0;
  for (const p of scoped) {
    const amt = Math.max(0, Number(p.amount) || 0);
    scopedSum += amt;
    const key: PaymentCollectorStatus = p.collected_by || "Unassigned";
    collectorTotals[key] = (collectorTotals[key] || 0) + amt;
    collectorCounts[key] = (collectorCounts[key] || 0) + 1;
  }

  const roundedAllTimeTotal = round2(allTimeSum);
  const roundedCurrentMonthTotal = round2(currentMonthSum);
  const roundedScopedTotal = round2(scopedSum);

  const roundedTotals: Record<PaymentCollectorStatus, number> = {
    Aryan: round2(collectorTotals.Aryan),
    Yug: round2(collectorTotals.Yug),
    "Business Bank": round2(collectorTotals["Business Bank"]),
    Other: round2(collectorTotals.Other),
    Unassigned: round2(collectorTotals.Unassigned),
  };

  const toItem = (key: PaymentCollectorStatus): CollectorDistributionItem => {
    const amount = roundedTotals[key];
    return {
      collector: key,
      amount,
      count: collectorCounts[key],
      percentage:
        roundedScopedTotal > 0 ? Number(((amount / roundedScopedTotal) * 100).toFixed(1)) : 0,
    };
  };

  const partnerDistribution = PAYMENT_COLLECTORS.map(toItem);
  const fullDistribution = [...partnerDistribution, toItem("Unassigned")];

  const topPartner =
    [...partnerDistribution]
      .filter((item) => item.amount > 0)
      .sort((a, b) => b.amount - a.amount)[0] || null;

  return {
    selectedMonth: selectedMonth || "all",
    selectedMonthLabel: formatPaymentMonthLabel(selectedMonth || "all"),
    allTimeTotal: roundedAllTimeTotal,
    allTimeCount: payments.length,
    currentMonthTotal: roundedCurrentMonthTotal,
    scopedTotal: roundedScopedTotal,
    scopedCount: scoped.length,
    collectorTotals: roundedTotals,
    collectorCounts,
    partnerDistribution,
    fullDistribution,
    topPartner,
    unassignedTotal: roundedTotals.Unassigned,
    unassignedCount: collectorCounts.Unassigned,
  };
}

export function filterPaymentsByCriteria<
  T extends PaymentCollectionRecordLike
>(
  payments: readonly T[],
  criteria: {
    selectedMonth?: string;
    selectedMethod?: string;
    selectedCollector?: string;
    search?: string;
  }
): T[] {
  const {
    selectedMonth = "all",
    selectedMethod = "all",
    selectedCollector = "all",
    search = "",
  } = criteria;
  const q = search.trim().toLowerCase();

  return payments.filter((p) => {
    if (selectedMonth !== "all" && !p.payment_date?.startsWith(selectedMonth)) {
      return false;
    }
    if (selectedMethod !== "all" && p.method !== selectedMethod) {
      return false;
    }
    if (selectedCollector !== "all" && p.collected_by !== selectedCollector) {
      return false;
    }
    if (!q) return true;

    return (
      (p.customer_name || "").toLowerCase().includes(q) ||
      (p.id || "").toLowerCase().includes(q) ||
      (p.reference || "").toLowerCase().includes(q) ||
      (p.allocated_to || "").toLowerCase().includes(q) ||
      (p.order_number || "").toLowerCase().includes(q) ||
      (p.collected_by || "").toLowerCase().includes(q)
    );
  });
}

/**
 * Computes exact proportional allocation updates when splitting an existing payment
 * into multiple collector slices while preserving the sum allocated per invoice.
 */
export function computeProportionalSplitAllocations(
  originalAmount: number,
  sliceAmounts: number[],
  allocations: readonly { invoice_id: string; amount_allocated: number }[]
): Array<Array<{ invoice_id: string; amount: number }>> {
  const safeOriginal = round2(originalAmount);
  const slices = sliceAmounts.map((a) => round2(a));
  if (safeOriginal <= 0 || allocations.length === 0) {
    return slices.map(() => []);
  }

  const perSlice: Array<Array<{ invoice_id: string; amount: number }>> = slices.map(() => []);

  for (const alloc of allocations) {
    const targetAlloc = round2(alloc.amount_allocated);
    if (targetAlloc <= 0) continue;

    let remaining = targetAlloc;
    slices.forEach((sliceAmt, sIdx) => {
      if (sIdx === slices.length - 1) {
        const finalPart = round2(remaining);
        if (finalPart > 0) {
          perSlice[sIdx].push({ invoice_id: alloc.invoice_id, amount: finalPart });
        }
      } else {
        const rawShare = round2((targetAlloc * sliceAmt) / safeOriginal);
        const bounded = Math.min(remaining, Math.max(0, rawShare));
        if (bounded > 0) {
          perSlice[sIdx].push({ invoice_id: alloc.invoice_id, amount: bounded });
          remaining = round2(remaining - bounded);
        }
      }
    });
  }

  return perSlice;
}
