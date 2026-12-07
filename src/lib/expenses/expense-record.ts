import { round2 } from "@/lib/calculations/money";
import { formatINR } from "@/lib/formatting/currency";

export const EXPENSE_PAYERS = ["Aryan", "Yug", "Business Bank", "Other"] as const;
export type ExpensePayer = (typeof EXPENSE_PAYERS)[number];
export type ExpensePayerValue = ExpensePayer | "Split";

export interface ExpensePayerSplit {
  payer: ExpensePayer;
  amount: number;
}

export const EXPENSE_PAYMENT_METHODS = [
  { value: "Bank Transfer", label: "Bank Transfer (NEFT/RTGS)" },
  { value: "UPI", label: "UPI" },
  { value: "Cash", label: "Cash" },
  { value: "Cheque", label: "Cheque" },
  { value: "Other / Don't Know", label: "Other / Don't Know" },
] as const;

export const EXPENSE_BILLS_BUCKET = "expense-bills";
export const MAX_BILL_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_BILL_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "application/pdf",
] as const;

export interface ExpenseRecord {
  id: string;
  expense_name: string;
  paid_by: ExpensePayerValue;
  payer_splits?: ExpensePayerSplit[];
  is_split?: boolean;
  date: string;
  vendor: string;
  description: string;
  amount: number;
  payment_method: string;
  receipt_url: string | null;
  bill_file_name: string | null;
  bill_kind: "image" | "pdf" | null;
}

const FALLBACK_PREFIX_RE =
  /^\[Expense:\s*(.+?)\s*\|\s*Paid by:\s*(Aryan|Yug|Business Bank|Other|Split)(?:\s*\|\s*Split:\s*([^\r\n\]]+))?\](?:\r?\n([\s\S]*))?$/;

const SPLIT_PREFIX_RE = /^\[Split:\s*([^\r\n\]]+)\](?:\r?\n([\s\S]*))?$/;

export function isValidExpensePayer(value: unknown): value is ExpensePayer {
  return typeof value === "string" && (EXPENSE_PAYERS as readonly string[]).includes(value);
}

export function isValidExpensePayerValue(value: unknown): value is ExpensePayerValue {
  return value === "Split" || isValidExpensePayer(value);
}

export function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "PGRST204" || error.code === "42703") return true;
  const msg = (error.message || "").toLowerCase();
  return msg.includes("expense_name") || msg.includes("paid_by") || msg.includes("payer_splits");
}

export function isExpensePayerConstraintError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = (error.message || "").toLowerCase();
  return (
    error.code === "23514" &&
    (msg.includes("expenses_paid_by_check") || msg.includes("expenses_payer_splits"))
  );
}

export function isAllowedBillMimeType(mimeType: string): boolean {
  return (ALLOWED_BILL_MIME_TYPES as readonly string[]).includes(mimeType.toLowerCase());
}

export function inferBillKind(
  pathOrName: string | null | undefined,
  mimeType?: string | null
): "image" | "pdf" | null {
  if (mimeType) {
    const lowerMime = mimeType.toLowerCase();
    if (lowerMime === "application/pdf") return "pdf";
    if (lowerMime.startsWith("image/")) return "image";
  }
  if (!pathOrName) return null;
  const clean = pathOrName.split("?")[0].toLowerCase();
  if (clean.endsWith(".pdf")) return "pdf";
  if (/\.(png|jpe?g|webp|gif|heic)$/.test(clean)) return "image";
  return null;
}

export function extractBillFileName(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  const segment = pathOrUrl.split("/").pop() || "";
  // Strip "<timestamp>-<8hex>-" prefix when present
  const stripped = segment.replace(/^\d{10,}-[a-f0-9]{6,12}-/i, "");
  return stripped || segment || null;
}

export function isOwnedBillPath(path: string | null | undefined, businessId: string): boolean {
  if (!path || typeof path !== "string") return false;
  if (path.includes("..") || path.startsWith("/") || path.includes("\\")) return false;
  return path.startsWith(`${businessId}/`);
}

function mergeSplitLegs(rawLegs: readonly ExpensePayerSplit[]): ExpensePayerSplit[] {
  const totals = new Map<ExpensePayer, number>();
  for (const leg of rawLegs) {
    const amt = round2(Number(leg.amount) || 0);
    if (!isValidExpensePayer(leg.payer) || !Number.isFinite(amt) || amt <= 0) continue;
    totals.set(leg.payer, round2((totals.get(leg.payer) || 0) + amt));
  }
  return Array.from(totals.entries()).map(([payer, amount]) => ({ payer, amount }));
}

export function parseExpenseSplitArray(
  rawSplits: unknown,
  expectedTotal?: number
): ExpensePayerSplit[] | null {
  if (!Array.isArray(rawSplits) || rawSplits.length === 0) return null;
  const legs: ExpensePayerSplit[] = [];
  for (const item of rawSplits) {
    if (!item || typeof item !== "object") return null;
    const obj = item as { payer?: unknown; amount?: unknown };
    const amt = round2(Number(obj.amount));
    if (!isValidExpensePayer(obj.payer) || !Number.isFinite(amt) || amt <= 0) {
      return null;
    }
    legs.push({ payer: obj.payer, amount: amt });
  }
  const merged = mergeSplitLegs(legs);
  if (merged.length === 0) return null;
  if (expectedTotal !== undefined && Number.isFinite(expectedTotal) && expectedTotal > 0) {
    const sum = round2(merged.reduce((acc, l) => acc + l.amount, 0));
    if (Math.abs(sum - round2(expectedTotal)) > 0.05) {
      return null;
    }
  }
  return merged;
}

function parseSplitTagString(rawTag: string, expectedTotal?: number): ExpensePayerSplit[] | null {
  const parts = rawTag
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const legs: { payer: unknown; amount: unknown }[] = [];
  for (const part of parts) {
    const eqIdx = part.lastIndexOf("=");
    if (eqIdx <= 0) return null;
    const payer = part.slice(0, eqIdx).trim();
    const amount = Number(part.slice(eqIdx + 1).trim());
    legs.push({ payer, amount });
  }
  return parseExpenseSplitArray(legs, expectedTotal);
}

export function formatSplitTagContent(splits: readonly ExpensePayerSplit[]): string {
  return splits.map((s) => `${s.payer}=${round2(s.amount).toFixed(2)}`).join("; ");
}

/**
 * Strips any encoded `[Split: ...]` or `[Expense: ... | Paid by: ...]` header from notes.
 */
export function stripExpenseDescriptionPrefixes(rawDescription: string | null | undefined): string {
  const raw = typeof rawDescription === "string" ? rawDescription.trim() : "";
  if (!raw) return "";
  const legacyMatch = raw.match(FALLBACK_PREFIX_RE);
  if (legacyMatch) {
    return (legacyMatch[4] || "").trim();
  }
  const splitMatch = raw.match(SPLIT_PREFIX_RE);
  if (splitMatch) {
    return (splitMatch[2] || "").trim();
  }
  return raw;
}

/**
 * Encodes multi-payer splits cleanly into notes when native `payer_splits` is not yet migrated.
 */
export function formatExpenseNotesWithSplit(
  splits: readonly ExpensePayerSplit[],
  notes: string | null | undefined
): string {
  const cleanNotes = stripExpenseDescriptionPrefixes(notes);
  const header = `[Split: ${formatSplitTagContent(splits)}]`;
  return cleanNotes ? `${header}\n${cleanNotes}` : header;
}

/**
 * Encodes expense name, payer, and optional split breakdown cleanly into description
 * when the database does not yet have `expense_name`, `paid_by`, or `payer_splits` columns migrated.
 */
export function formatExpenseDescriptionFallback(
  expenseName: string,
  paidBy: ExpensePayerValue,
  notes: string | null | undefined,
  splits?: readonly ExpensePayerSplit[] | null
): string {
  const cleanName = expenseName.replace(/[\r\n]+/g, " ").trim();
  const cleanNotes = stripExpenseDescriptionPrefixes(notes);
  const splitSegment =
    splits && splits.length > 1 ? ` | Split: ${formatSplitTagContent(splits)}` : "";
  const header = `[Expense: ${cleanName} | Paid by: ${paidBy}${splitSegment}]`;
  return cleanNotes ? `${header}\n${cleanNotes}` : header;
}

export interface ValidatedExpensePayment {
  paidBy: ExpensePayerValue;
  isSplit: boolean;
  payerSplits: ExpensePayerSplit[];
}

/**
 * Validates and normalizes either a single payer or multi-payer split against `totalAmount`.
 * Merges duplicate payer entries automatically and simplifies 1-leg splits into single payer.
 */
export function resolveAndValidateExpensePayment(input: {
  paidBy: unknown;
  payerSplits?: unknown;
  totalAmount: number;
}): { data: ValidatedExpensePayment | null; error?: string } {
  const total = round2(Number(input.totalAmount));
  if (!Number.isFinite(total) || total <= 0) {
    return { data: null, error: "Expense amount must be greater than zero." };
  }

  const rawSplits = input.payerSplits;
  if (Array.isArray(rawSplits) && rawSplits.length > 0) {
    const checkedLegs: ExpensePayerSplit[] = [];
    for (const item of rawSplits) {
      if (!item || typeof item !== "object") {
        return { data: null, error: "Each split row must include a payer and amount." };
      }
      const { payer, amount } = item as { payer?: unknown; amount?: unknown };
      if (!isValidExpensePayer(payer)) {
        return {
          data: null,
          error: "Every split payer must be Aryan, Yug, Business Bank, or Other.",
        };
      }
      const numAmt = round2(Number(amount));
      if (!Number.isFinite(numAmt) || numAmt <= 0) {
        return { data: null, error: "Every split payment amount must be greater than ₹0." };
      }
      checkedLegs.push({ payer, amount: numAmt });
    }

    const merged = mergeSplitLegs(checkedLegs);
    const sum = round2(merged.reduce((acc, s) => acc + s.amount, 0));
    if (Math.abs(sum - total) > 0.02) {
      return {
        data: null,
        error: `Split amounts (${formatINR(sum)}) must equal the total expense (${formatINR(total)}).`,
      };
    }

    // Absorb minor 1-2 paise rounding difference into the last leg so sum matches total identically
    if (merged.length > 0 && sum !== total) {
      const diff = round2(total - sum);
      const last = merged[merged.length - 1];
      merged[merged.length - 1] = {
        ...last,
        amount: round2(last.amount + diff),
      };
    }

    if (merged.length === 1) {
      return {
        data: {
          paidBy: merged[0].payer,
          isSplit: false,
          payerSplits: merged,
        },
      };
    }

    return {
      data: {
        paidBy: "Split",
        isSplit: true,
        payerSplits: merged,
      },
    };
  }

  if (!isValidExpensePayer(input.paidBy)) {
    return {
      data: null,
      error: "Who paid this expense is required (Aryan, Yug, Business Bank, or Other).",
    };
  }

  return {
    data: {
      paidBy: input.paidBy,
      isSplit: false,
      payerSplits: [{ payer: input.paidBy, amount: total }],
    },
  };
}

export interface RawExpenseDbRow {
  id: string;
  expense_date: string;
  expense_name?: string | null;
  paid_by?: string | null;
  payer_splits?: unknown;
  vendor?: string | null;
  description?: string | null;
  amount: number | string;
  payment_method?: string | null;
  receipt_url?: string | null;
}

export function parseExpenseRow(row: RawExpenseDbRow): ExpenseRecord {
  const rawDescription = row.description || "";
  const legacyMatch = rawDescription.match(FALLBACK_PREFIX_RE);
  const splitOnlyMatch = !legacyMatch ? rawDescription.match(SPLIT_PREFIX_RE) : null;

  const parsedName = legacyMatch ? legacyMatch[1].trim() : "";
  const parsedPayerToken = legacyMatch ? legacyMatch[2] : null;
  const parsedPayer =
    parsedPayerToken && isValidExpensePayer(parsedPayerToken) ? parsedPayerToken : null;
  const parsedNotes = legacyMatch
    ? (legacyMatch[4] || "").trim()
    : splitOnlyMatch
    ? (splitOnlyMatch[2] || "").trim()
    : rawDescription;

  const totalAmount = round2(Math.max(0, Number(row.amount) || 0));

  const expenseName =
    (typeof row.expense_name === "string" && row.expense_name.trim()) ||
    parsedName ||
    parsedNotes ||
    row.vendor ||
    "Business Expense";

  const singlePayer: ExpensePayer =
    row.paid_by && row.paid_by !== "Other" && isValidExpensePayer(row.paid_by)
      ? row.paid_by
      : parsedPayer || (isValidExpensePayer(row.paid_by) ? row.paid_by : "Other");

  const nativeSplits = parseExpenseSplitArray(row.payer_splits, totalAmount);
  const tagSplitRaw = legacyMatch?.[3] || splitOnlyMatch?.[1] || "";
  const tagSplits = tagSplitRaw ? parseSplitTagString(tagSplitRaw, totalAmount) : null;
  const resolvedSplits =
    (nativeSplits && nativeSplits.length > 0 ? nativeSplits : null) ||
    (tagSplits && tagSplits.length > 0 ? tagSplits : null) || [
      { payer: singlePayer, amount: totalAmount },
    ];

  const isSplit = resolvedSplits.length > 1;
  const paidBy: ExpensePayerValue = isSplit ? "Split" : resolvedSplits[0].payer;
  const receiptUrl = row.receipt_url || null;

  return {
    id: row.id,
    expense_name: expenseName,
    paid_by: paidBy,
    payer_splits: resolvedSplits,
    is_split: isSplit,
    date: row.expense_date,
    vendor: row.vendor || "",
    description: parsedNotes,
    amount: totalAmount,
    payment_method: row.payment_method || "Other / Don't Know",
    receipt_url: receiptUrl,
    bill_file_name: extractBillFileName(receiptUrl),
    bill_kind: inferBillKind(receiptUrl),
  };
}

/**
 * Always returns the normalized non-empty list of payer legs for an expense,
 * safely supporting legacy/fixture ExpenseRecord objects without `payer_splits`.
 */
export function getExpensePayerSplits(
  expense: Pick<ExpenseRecord, "paid_by" | "amount" | "payer_splits">
): ExpensePayerSplit[] {
  const total = round2(Math.max(0, Number(expense.amount) || 0));
  const parsed = parseExpenseSplitArray(expense.payer_splits, total > 0 ? total : undefined);
  if (parsed && parsed.length > 0) {
    return parsed;
  }
  const fallbackPayer: ExpensePayer = isValidExpensePayer(expense.paid_by)
    ? expense.paid_by
    : "Other";
  return [{ payer: fallbackPayer, amount: total }];
}

export function isSplitExpense(
  expense: Pick<ExpenseRecord, "paid_by" | "amount" | "payer_splits" | "is_split">
): boolean {
  return Boolean(expense.is_split) || getExpensePayerSplits(expense).length > 1;
}

export function formatExpensePayersLabel(
  expense: Pick<ExpenseRecord, "paid_by" | "amount" | "payer_splits">
): string {
  const splits = getExpensePayerSplits(expense);
  if (splits.length <= 1) {
    return splits[0]?.payer || "Other";
  }
  return splits.map((s) => `${s.payer} ${formatINR(s.amount)}`).join(" + ");
}

export interface ValidatedExpenseWriteInput {
  expense_name: string;
  paid_by: ExpensePayerValue;
  payer_splits: ExpensePayerSplit[] | null;
  is_split: boolean;
  amount: number;
  expense_date: string;
  payment_method: string;
  vendor: string | null;
  description: string | null;
  receipt_url: string | null;
}

/**
 * Shared server-side request validation used identically by POST /api/expenses and PATCH /api/expenses/[id].
 */
export function validateExpenseRequestBody(
  body: Record<string, unknown>,
  options: {
    businessId: string;
    defaultReceiptUrl?: string | null;
    defaultDate?: string;
  }
): { data: ValidatedExpenseWriteInput | null; error?: string } {
  const expenseName = typeof body.expense_name === "string" ? body.expense_name.trim() : "";
  if (!expenseName) {
    return { data: null, error: "Expense name is required." };
  }

  const amount = round2(Number(body.amount));
  const paymentCheck = resolveAndValidateExpensePayment({
    paidBy: body.paid_by,
    payerSplits: body.payer_splits,
    totalAmount: amount,
  });
  if (!paymentCheck.data) {
    return { data: null, error: paymentCheck.error || "Invalid expense payment details." };
  }

  const expenseDate =
    typeof body.expense_date === "string" && body.expense_date.trim()
      ? body.expense_date.trim()
      : options.defaultDate || new Date().toISOString().split("T")[0];

  const paymentMethod =
    typeof body.payment_method === "string" && body.payment_method.trim()
      ? body.payment_method.trim()
      : "Other / Don't Know";

  const vendor = typeof body.vendor === "string" ? body.vendor.trim() || null : null;
  const notesRaw = typeof body.description === "string" ? body.description.trim() || null : null;
  const notes = notesRaw ? stripExpenseDescriptionPrefixes(notesRaw) || null : null;

  const receiptUrlRaw =
    body.receipt_url === null
      ? null
      : typeof body.receipt_url === "string"
      ? body.receipt_url.trim() || null
      : options.defaultReceiptUrl ?? null;

  if (receiptUrlRaw && !isOwnedBillPath(receiptUrlRaw, options.businessId)) {
    return { data: null, error: "Invalid expense bill attachment path." };
  }

  return {
    data: {
      expense_name: expenseName,
      paid_by: paymentCheck.data.paidBy,
      payer_splits: paymentCheck.data.isSplit ? paymentCheck.data.payerSplits : null,
      is_split: paymentCheck.data.isSplit,
      amount,
      expense_date: expenseDate,
      payment_method: paymentMethod,
      vendor,
      description: notes,
      receipt_url: receiptUrlRaw,
    },
  };
}
