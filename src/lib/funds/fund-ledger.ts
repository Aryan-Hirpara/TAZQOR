import { round2 } from "@/lib/calculations/money";
import { formatINR } from "@/lib/formatting/currency";
import { toIstYMD } from "@/lib/formatting/dates";
import {
  getExpensePayerSplits,
  isSplitExpense,
  type ExpenseRecord,
} from "@/lib/expenses/expense-record";
import type { PaymentCollectorStatus } from "@/lib/payments/payment-collector";

export const FUND_TRANSFER_TYPES = [
  "deposit_to_bank",
  "fetch_from_bank",
  "partner_transfer",
  "capital_to_bank",
] as const;

export type FundTransferType = (typeof FUND_TRANSFER_TYPES)[number];

export const FUND_PARTNERS = ["Aryan", "Yug"] as const;
export type FundPartner = (typeof FUND_PARTNERS)[number];

export const FUND_PARTIES = ["Aryan", "Yug", "Business Bank", "Capital"] as const;
export type FundParty = (typeof FUND_PARTIES)[number];

export interface FundTransferRecord {
  id: string;
  transfer_type: FundTransferType;
  from_party: FundParty;
  to_party: FundParty;
  amount: number;
  transfer_date: string;
  reference: string | null;
  notes: string | null;
  created_at?: string;
}

export interface FundPaymentInput {
  id: string;
  amount: number;
  payment_date: string;
  collected_by: PaymentCollectorStatus;
  customer_name?: string;
  allocated_to?: string;
  method?: string;
  reference?: string;
  created_at?: string;
}

export interface PartnerLedgerSummary {
  partner: FundPartner;
  /** Customer payments marked collected by this partner */
  collected: number;
  /** Customer sales cash deposited into Business Bank (`deposit_to_bank`) */
  depositedToBank: number;
  /** Collected sales cash not yet deposited into Business Bank */
  undepositedCollectedCash: number;
  /** Cash fetched from Business Bank by this partner (`fetch_from_bank`) */
  fetchedFromBank: number;
  /** Business expenses logged as paid by this partner */
  expensesPaid: number;
  /** Settlements received from the other partner (`partner_transfer`) */
  partnerTransfersIn: number;
  /** Settlements paid to the other partner (`partner_transfer`) */
  partnerTransfersOut: number;
  /** Direct capital added by this partner into Business Bank (`capital_to_bank`) */
  capitalAddedToBank: number;
  /**
   * Net business operating expense personally funded by this partner after:
   * + expenses they paid
   * + settlement transfers sent to partner
   * - settlement transfers received from partner
   * - cash fetched from Business Bank (net of any excess returned above sales collections)
   */
  netExpenseFunded: number;
}

export interface ExpenseEqualizerSummary {
  /** Combined operating expenses funded across Aryan & Yug (excluding direct Business Bank / Other expenses) */
  totalPartnerFundedExpenses: number;
  /** 50% equal share target per partner */
  equalSharePerPartner: number;
  /** Partner who needs to transfer to equalize 50/50 expenses, or null if settled */
  fromPartner: FundPartner | null;
  /** Partner who should receive the 50/50 expense equalizer transfer, or null if settled */
  toPartner: FundPartner | null;
  /** Amount needed to equalize partner operating expenses 50/50 */
  transferAmount: number;
  isSettled: boolean;
}

export interface BankLedgerSummary {
  /** Direct customer payments collected into Business Bank */
  collectedDirectly: number;
  /** Partner sales cash deposits into Business Bank */
  depositsReceived: number;
  /** Capital deposits added to Business Bank */
  capitalAdded: number;
  /** Direct expenses paid out of Business Bank */
  expensesPaidDirectly: number;
  /** Cash fetched / withdrawn from Business Bank by partners */
  fetchedOut: number;
  /** Total inflows to Business Bank */
  totalInflows: number;
  /** Total outflows from Business Bank */
  totalOutflows: number;
  /** Current live Business Bank balance */
  balance: number;
  /** Expected Business Bank balance once partners deposit remaining unbanked sales cash */
  projectedBalanceAfterDeposits: number;
}

export interface FundBalanceSnapshot {
  bank: BankLedgerSummary;
  partners: Record<FundPartner, PartnerLedgerSummary>;
  expenseEqualizer: ExpenseEqualizerSummary;
  totalCollectedAllSources: number;
  totalExpensesAllSources: number;
  otherCollected: number;
  unassignedCollected: number;
  otherExpenses: number;
}

export type BankStatementEntryKind =
  | "bank_collection"
  | "deposit_to_bank"
  | "capital_to_bank"
  | "bank_expense"
  | "fetch_from_bank";

export interface BankStatementEntry {
  id: string;
  sourceId: string;
  date: string;
  sortKey: string;
  kind: BankStatementEntryKind;
  title: string;
  party: string;
  methodOrRef: string;
  notes: string;
  credit: number;
  debit: number;
  runningBalance: number;
}

export interface MonthlyBankStatement {
  selectedMonth: string;
  openingBalance: number;
  totalCredits: number;
  totalDebits: number;
  closingBalance: number;
  entryCount: number;
  entries: BankStatementEntry[];
}

export interface ValidatedFundTransferInput {
  transfer_type: FundTransferType;
  from_party: FundParty;
  to_party: FundParty;
  amount: number;
  transfer_date: string;
  reference: string | null;
  notes: string | null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidFundTransferType(value: unknown): value is FundTransferType {
  return typeof value === "string" && (FUND_TRANSFER_TYPES as readonly string[]).includes(value);
}

export function isValidFundParty(value: unknown): value is FundParty {
  return typeof value === "string" && (FUND_PARTIES as readonly string[]).includes(value);
}

/**
 * Validates and normalizes payload for POST /api/fund-transfers.
 */
export function validateFundTransferInput(
  body: Record<string, unknown>,
  defaultDate: string = toIstYMD()
): { data: ValidatedFundTransferInput | null; error?: string } {
  const transferType = body.transfer_type;
  if (!isValidFundTransferType(transferType)) {
    return {
      data: null,
      error: "Select a valid fund action (deposit to bank, fetch from bank, partner transfer, or capital).",
    };
  }

  const fromParty = body.from_party;
  const toParty = body.to_party;
  if (!isValidFundParty(fromParty) || !isValidFundParty(toParty)) {
    return {
      data: null,
      error: "Valid From and To accounts are required.",
    };
  }

  if (transferType === "deposit_to_bank") {
    if ((fromParty !== "Aryan" && fromParty !== "Yug") || toParty !== "Business Bank") {
      return {
        data: null,
        error: "Cash deposit to bank must go from Aryan or Yug to Business Bank.",
      };
    }
  } else if (transferType === "fetch_from_bank") {
    if (fromParty !== "Business Bank" || (toParty !== "Aryan" && toParty !== "Yug")) {
      return {
        data: null,
        error: "Fetching funds from bank must go from Business Bank to Aryan or Yug.",
      };
    }
  } else if (transferType === "partner_transfer") {
    if (
      (fromParty !== "Aryan" && fromParty !== "Yug") ||
      (toParty !== "Aryan" && toParty !== "Yug") ||
      fromParty === toParty
    ) {
      return {
        data: null,
        error: "Partner transfer must be between Aryan and Yug.",
      };
    }
  } else if (transferType === "capital_to_bank") {
    if (
      (fromParty !== "Aryan" && fromParty !== "Yug" && fromParty !== "Capital") ||
      toParty !== "Business Bank"
    ) {
      return {
        data: null,
        error: "Capital deposit must go from Aryan, Yug, or Capital to Business Bank.",
      };
    }
  }

  const amount = round2(Number(body.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { data: null, error: "Amount must be greater than zero." };
  }

  let transferDate = defaultDate;
  if (body.transfer_date !== undefined && body.transfer_date !== null && body.transfer_date !== "") {
    if (typeof body.transfer_date !== "string" || !ISO_DATE_RE.test(body.transfer_date.trim())) {
      return { data: null, error: "Date must be in YYYY-MM-DD format." };
    }
    transferDate = body.transfer_date.trim();
  }

  const reference =
    typeof body.reference === "string" && body.reference.trim()
      ? body.reference.trim().slice(0, 120)
      : null;

  const notes =
    typeof body.notes === "string" && body.notes.trim()
      ? body.notes.trim().slice(0, 500)
      : null;

  return {
    data: {
      transfer_type: transferType,
      from_party: fromParty,
      to_party: toParty,
      amount,
      transfer_date: transferDate,
      reference,
      notes,
    },
  };
}

function createEmptyPartnerSummary(partner: FundPartner): PartnerLedgerSummary {
  return {
    partner,
    collected: 0,
    depositedToBank: 0,
    undepositedCollectedCash: 0,
    fetchedFromBank: 0,
    expensesPaid: 0,
    partnerTransfersIn: 0,
    partnerTransfersOut: 0,
    capitalAddedToBank: 0,
    netExpenseFunded: 0,
  };
}

/**
 * Computes live Business Bank balance, partner cash-to-deposit positions, and 50/50 expense equalizer.
 */
export function computeFundBalances(
  payments: readonly FundPaymentInput[],
  expenses: readonly ExpenseRecord[],
  transfers: readonly FundTransferRecord[]
): FundBalanceSnapshot {
  const aryan = createEmptyPartnerSummary("Aryan");
  const yug = createEmptyPartnerSummary("Yug");
  const partners: Record<FundPartner, PartnerLedgerSummary> = { Aryan: aryan, Yug: yug };

  let bankCollected = 0;
  let otherCollected = 0;
  let unassignedCollected = 0;
  let totalCollectedAllSources = 0;

  for (const p of payments) {
    const amt = Math.max(0, Number(p.amount) || 0);
    totalCollectedAllSources += amt;
    if (p.collected_by === "Aryan") {
      aryan.collected += amt;
    } else if (p.collected_by === "Yug") {
      yug.collected += amt;
    } else if (p.collected_by === "Business Bank") {
      bankCollected += amt;
    } else if (p.collected_by === "Other") {
      otherCollected += amt;
    } else {
      unassignedCollected += amt;
    }
  }

  let bankExpenses = 0;
  let otherExpenses = 0;
  let totalExpensesAllSources = 0;

  for (const e of expenses) {
    const amt = Math.max(0, Number(e.amount) || 0);
    totalExpensesAllSources += amt;
    for (const leg of getExpensePayerSplits(e)) {
      const legAmt = Math.max(0, Number(leg.amount) || 0);
      if (legAmt <= 0) continue;
      if (leg.payer === "Aryan") {
        aryan.expensesPaid += legAmt;
      } else if (leg.payer === "Yug") {
        yug.expensesPaid += legAmt;
      } else if (leg.payer === "Business Bank") {
        bankExpenses += legAmt;
      } else {
        otherExpenses += legAmt;
      }
    }
  }

  let depositsReceived = 0;
  let capitalAdded = 0;
  let fetchedOut = 0;

  for (const t of transfers) {
    const amt = Math.max(0, Number(t.amount) || 0);
    if (amt <= 0) continue;

    if (t.transfer_type === "deposit_to_bank") {
      depositsReceived += amt;
      if (t.from_party === "Aryan" || t.from_party === "Yug") {
        partners[t.from_party].depositedToBank += amt;
      }
    } else if (t.transfer_type === "fetch_from_bank") {
      fetchedOut += amt;
      if (t.to_party === "Aryan" || t.to_party === "Yug") {
        partners[t.to_party].fetchedFromBank += amt;
      }
    } else if (t.transfer_type === "capital_to_bank") {
      capitalAdded += amt;
      if (t.from_party === "Aryan" || t.from_party === "Yug") {
        partners[t.from_party].capitalAddedToBank += amt;
      }
    } else if (t.transfer_type === "partner_transfer") {
      if (t.from_party === "Aryan" || t.from_party === "Yug") {
        partners[t.from_party].partnerTransfersOut += amt;
      }
      if (t.to_party === "Aryan" || t.to_party === "Yug") {
        partners[t.to_party].partnerTransfersIn += amt;
      }
    }
  }

  for (const pName of FUND_PARTNERS) {
    const partner = partners[pName];
    partner.collected = round2(partner.collected);
    partner.depositedToBank = round2(partner.depositedToBank);
    partner.undepositedCollectedCash = Math.max(
      0,
      round2(partner.collected - partner.depositedToBank)
    );
    partner.fetchedFromBank = round2(partner.fetchedFromBank);
    partner.expensesPaid = round2(partner.expensesPaid);
    partner.partnerTransfersIn = round2(partner.partnerTransfersIn);
    partner.partnerTransfersOut = round2(partner.partnerTransfersOut);
    partner.capitalAddedToBank = round2(partner.capitalAddedToBank);

    // If a partner deposits more than their collected cash (e.g. returning unspent fetched cash),
    // credit back up to the fetched cash amount before calculating net personal expense funded.
    const excessReturnedFromFetched = Math.min(
      partner.fetchedFromBank,
      Math.max(0, round2(partner.depositedToBank - partner.collected))
    );
    const unreturnedFetchedFromBank = round2(partner.fetchedFromBank - excessReturnedFromFetched);

    partner.netExpenseFunded = round2(
      partner.expensesPaid +
        partner.partnerTransfersOut -
        partner.partnerTransfersIn -
        unreturnedFetchedFromBank
    );
  }

  const totalPartnerFundedExpenses = round2(aryan.netExpenseFunded + yug.netExpenseFunded);
  const equalSharePerPartner = round2(totalPartnerFundedExpenses / 2);
  const diff = round2(aryan.netExpenseFunded - yug.netExpenseFunded);
  const transferAmount = round2(Math.abs(diff) / 2);

  let fromPartner: FundPartner | null = null;
  let toPartner: FundPartner | null = null;
  if (transferAmount >= 0.01) {
    if (diff > 0) {
      // Aryan funded more -> Yug pays Aryan
      fromPartner = "Yug";
      toPartner = "Aryan";
    } else {
      // Yug funded more -> Aryan pays Yug
      fromPartner = "Aryan";
      toPartner = "Yug";
    }
  }

  const totalInflows = round2(bankCollected + depositsReceived + capitalAdded);
  const totalOutflows = round2(bankExpenses + fetchedOut);
  const balance = round2(totalInflows - totalOutflows);
  const projectedBalanceAfterDeposits = round2(
    balance + aryan.undepositedCollectedCash + yug.undepositedCollectedCash
  );

  return {
    bank: {
      collectedDirectly: round2(bankCollected),
      depositsReceived: round2(depositsReceived),
      capitalAdded: round2(capitalAdded),
      expensesPaidDirectly: round2(bankExpenses),
      fetchedOut: round2(fetchedOut),
      totalInflows,
      totalOutflows,
      balance,
      projectedBalanceAfterDeposits,
    },
    partners,
    expenseEqualizer: {
      totalPartnerFundedExpenses,
      equalSharePerPartner,
      fromPartner,
      toPartner,
      transferAmount: transferAmount >= 0.01 ? transferAmount : 0,
      isSettled: transferAmount < 0.01,
    },
    totalCollectedAllSources: round2(totalCollectedAllSources),
    totalExpensesAllSources: round2(totalExpensesAllSources),
    otherCollected: round2(otherCollected),
    unassignedCollected: round2(unassignedCollected),
    otherExpenses: round2(otherExpenses),
  };
}

/**
 * Builds a chronological Business Bank passbook statement with Opening, Running, and Closing balances.
 * When `selectedMonth` is "YYYY-MM", openingBalance carries forward all prior bank inflows/outflows.
 */
export function buildMonthlyBankStatement(
  payments: readonly FundPaymentInput[],
  expenses: readonly ExpenseRecord[],
  transfers: readonly FundTransferRecord[],
  selectedMonth: string = "all"
): MonthlyBankStatement {
  interface RawStatementEvent {
    id: string;
    sourceId: string;
    date: string;
    rank: number;
    createdAt: string;
    kind: BankStatementEntryKind;
    title: string;
    party: string;
    methodOrRef: string;
    notes: string;
    credit: number;
    debit: number;
  }

  const rawEvents: RawStatementEvent[] = [];

  for (const p of payments) {
    if (p.collected_by !== "Business Bank") continue;
    const amt = round2(Math.max(0, Number(p.amount) || 0));
    if (amt <= 0) continue;
    const customer = p.customer_name || "Customer";
    const bill = p.allocated_to && p.allocated_to !== "Advance / Unallocated" ? ` • ${p.allocated_to}` : "";
    rawEvents.push({
      id: `pay-${p.id}`,
      sourceId: p.id,
      date: p.payment_date || "",
      rank: 0, // Credits ordered before same-day debits when timestamps absent
      createdAt: p.created_at || "",
      kind: "bank_collection",
      title: `Customer Payment (${customer}${bill})`,
      party: customer,
      methodOrRef: [p.method?.replace("_", " "), p.reference && p.reference !== "—" ? p.reference : ""]
        .filter(Boolean)
        .join(" • ") || "Direct to Bank",
      notes: "",
      credit: amt,
      debit: 0,
    });
  }

  for (const e of expenses) {
    const bankLeg = getExpensePayerSplits(e).find((leg) => leg.payer === "Business Bank");
    if (!bankLeg) continue;
    const amt = round2(Math.max(0, Number(bankLeg.amount) || 0));
    if (amt <= 0) continue;
    const splitSuffix = isSplitExpense(e) ? ` (Bank share of ${formatINR(e.amount)})` : "";
    rawEvents.push({
      id: `exp-${e.id}`,
      sourceId: e.id,
      date: e.date || "",
      rank: 3,
      createdAt: "",
      kind: "bank_expense",
      title: `Expense: ${e.expense_name}${splitSuffix}`,
      party: e.vendor || "Business Expense",
      methodOrRef: e.payment_method || "Bank",
      notes: e.description || "",
      credit: 0,
      debit: amt,
    });
  }

  for (const t of transfers) {
    const amt = round2(Math.max(0, Number(t.amount) || 0));
    if (amt <= 0) continue;

    if (t.transfer_type === "deposit_to_bank") {
      rawEvents.push({
        id: `tr-${t.id}`,
        sourceId: t.id,
        date: t.transfer_date || "",
        rank: 1,
        createdAt: t.created_at || "",
        kind: "deposit_to_bank",
        title: `Cash Deposited by ${t.from_party}`,
        party: t.from_party,
        methodOrRef: t.reference || "Cash Deposit",
        notes: t.notes || "",
        credit: amt,
        debit: 0,
      });
    } else if (t.transfer_type === "capital_to_bank") {
      rawEvents.push({
        id: `tr-${t.id}`,
        sourceId: t.id,
        date: t.transfer_date || "",
        rank: 1,
        createdAt: t.created_at || "",
        kind: "capital_to_bank",
        title: `Capital Added (${t.from_party})`,
        party: t.from_party,
        methodOrRef: t.reference || "Capital Deposit",
        notes: t.notes || "",
        credit: amt,
        debit: 0,
      });
    } else if (t.transfer_type === "fetch_from_bank") {
      rawEvents.push({
        id: `tr-${t.id}`,
        sourceId: t.id,
        date: t.transfer_date || "",
        rank: 2,
        createdAt: t.created_at || "",
        kind: "fetch_from_bank",
        title: `Fetched by ${t.to_party} for Expenses`,
        party: t.to_party,
        methodOrRef: t.reference || "Bank Withdrawal",
        notes: t.notes || "",
        credit: 0,
        debit: amt,
      });
    }
  }

  rawEvents.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.createdAt && b.createdAt && a.createdAt !== b.createdAt) {
      return a.createdAt.localeCompare(b.createdAt);
    }
    return a.id.localeCompare(b.id);
  });

  const isMonthScoped = Boolean(selectedMonth && selectedMonth !== "all");
  const monthPrefix = isMonthScoped ? `${selectedMonth}-01` : "";

  let openingBalance = 0;
  let running = 0;
  let totalCredits = 0;
  let totalDebits = 0;
  const entries: BankStatementEntry[] = [];

  for (const ev of rawEvents) {
    if (isMonthScoped && ev.date < monthPrefix) {
      openingBalance = round2(openingBalance + ev.credit - ev.debit);
      running = openingBalance;
      continue;
    }
    if (isMonthScoped && !ev.date.startsWith(selectedMonth)) {
      continue;
    }

    running = round2(running + ev.credit - ev.debit);
    totalCredits = round2(totalCredits + ev.credit);
    totalDebits = round2(totalDebits + ev.debit);

    entries.push({
      id: ev.id,
      sourceId: ev.sourceId,
      date: ev.date,
      sortKey: `${ev.date}|${ev.rank}|${ev.id}`,
      kind: ev.kind,
      title: ev.title,
      party: ev.party,
      methodOrRef: ev.methodOrRef,
      notes: ev.notes,
      credit: ev.credit,
      debit: ev.debit,
      runningBalance: running,
    });
  }

  const closingBalance = round2(openingBalance + totalCredits - totalDebits);

  return {
    selectedMonth: selectedMonth || "all",
    openingBalance: round2(openingBalance),
    totalCredits,
    totalDebits,
    closingBalance,
    entryCount: entries.length,
    entries,
  };
}
