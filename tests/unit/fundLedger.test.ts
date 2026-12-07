import { describe, expect, it } from "vitest";
import {
  buildMonthlyBankStatement,
  computeFundBalances,
  validateFundTransferInput,
  type FundPaymentInput,
  type FundTransferRecord,
} from "@/lib/funds/fund-ledger";
import type { ExpenseRecord } from "@/lib/expenses/expense-record";

const LIVE_PAYMENTS: FundPaymentInput[] = [
  {
    id: "p1",
    amount: 6122,
    payment_date: "2026-11-30",
    collected_by: "Aryan",
    customer_name: "Gajanan Provision Store",
    allocated_to: "BILL/2026-27/0028",
    method: "cash",
  },
  {
    id: "p2",
    amount: 1600,
    payment_date: "2026-11-30",
    collected_by: "Yug",
    customer_name: "Yug Domadiya",
    allocated_to: "BILL/2026-27/0027",
    method: "upi",
  },
];

const LIVE_EXPENSES: ExpenseRecord[] = [
  {
    id: "e1",
    expense_name: "Packaging Roll",
    paid_by: "Aryan",
    date: "2026-11-20",
    vendor: "Shree Plastics",
    description: "",
    amount: 6885,
    payment_method: "UPI",
    receipt_url: null,
    bill_file_name: null,
    bill_kind: null,
  },
  {
    id: "e2",
    expense_name: "Raw Spices",
    paid_by: "Yug",
    date: "2026-11-22",
    vendor: "Unjha Mandi",
    description: "",
    amount: 9659,
    payment_method: "Cash",
    receipt_url: null,
    bill_file_name: null,
    bill_kind: null,
  },
];

describe("fund-ledger helpers", () => {
  it("validates fund transfer rules strictly", () => {
    const okDeposit = validateFundTransferInput({
      transfer_type: "deposit_to_bank",
      from_party: "Aryan",
      to_party: "Business Bank",
      amount: 6122,
      transfer_date: "2026-12-03",
    });
    expect(okDeposit.error).toBeUndefined();
    expect(okDeposit.data?.amount).toBe(6122);

    const samePartner = validateFundTransferInput({
      transfer_type: "partner_transfer",
      from_party: "Aryan",
      to_party: "Aryan",
      amount: 500,
      transfer_date: "2026-12-03",
    });
    expect(samePartner.data).toBeNull();
    expect(samePartner.error).toContain("between Aryan and Yug");

    const badFetch = validateFundTransferInput({
      transfer_type: "fetch_from_bank",
      from_party: "Aryan",
      to_party: "Business Bank",
      amount: 500,
      transfer_date: "2026-12-03",
    });
    expect(badFetch.data).toBeNull();
    expect(badFetch.error).toContain("Business Bank to Aryan or Yug");

    const badDate = validateFundTransferInput({
      transfer_type: "capital_to_bank",
      from_party: "Capital",
      to_party: "Business Bank",
      amount: 10000,
      transfer_date: "03-12-2026",
    });
    expect(badDate.data).toBeNull();
    expect(badDate.error).toContain("YYYY-MM-DD");
  });

  it("computes live bank balance, unbanked cash deposits, and exact ₹1,387 50/50 expense settlement", () => {
    const beforeTransfers = computeFundBalances(LIVE_PAYMENTS, LIVE_EXPENSES, []);

    expect(beforeTransfers.bank.balance).toBe(0);
    expect(beforeTransfers.bank.projectedBalanceAfterDeposits).toBe(7722);
    expect(beforeTransfers.partners.Aryan.undepositedCollectedCash).toBe(6122);
    expect(beforeTransfers.partners.Yug.undepositedCollectedCash).toBe(1600);
    expect(beforeTransfers.expenseEqualizer).toEqual({
      totalPartnerFundedExpenses: 16544,
      equalSharePerPartner: 8272,
      fromPartner: "Aryan",
      toPartner: "Yug",
      transferAmount: 1387,
      isSettled: false,
    });

    const settlementTransfers: FundTransferRecord[] = [
      {
        id: "t1",
        transfer_type: "deposit_to_bank",
        from_party: "Aryan",
        to_party: "Business Bank",
        amount: 6122,
        transfer_date: "2026-12-03",
        reference: "Cash",
        notes: null,
      },
      {
        id: "t2",
        transfer_type: "deposit_to_bank",
        from_party: "Yug",
        to_party: "Business Bank",
        amount: 1600,
        transfer_date: "2026-12-03",
        reference: "NEFT",
        notes: null,
      },
      {
        id: "t3",
        transfer_type: "partner_transfer",
        from_party: "Aryan",
        to_party: "Yug",
        amount: 1387,
        transfer_date: "2026-12-03",
        reference: "GPay",
        notes: "50/50 equalize",
      },
    ];

    const settled = computeFundBalances(LIVE_PAYMENTS, LIVE_EXPENSES, settlementTransfers);
    expect(settled.bank.balance).toBe(7722);
    expect(settled.bank.projectedBalanceAfterDeposits).toBe(7722);
    expect(settled.partners.Aryan.undepositedCollectedCash).toBe(0);
    expect(settled.partners.Yug.undepositedCollectedCash).toBe(0);
    expect(settled.partners.Aryan.netExpenseFunded).toBe(8272);
    expect(settled.partners.Yug.netExpenseFunded).toBe(8272);
    expect(settled.expenseEqualizer.isSettled).toBe(true);
    expect(settled.expenseEqualizer.transferAmount).toBe(0);
  });

  it("handles fetch_from_bank for expenses, excess return, direct bank payments/expenses, and capital cleanly", () => {
    const transfers: FundTransferRecord[] = [
      {
        id: "t1",
        transfer_type: "deposit_to_bank",
        from_party: "Aryan",
        to_party: "Business Bank",
        amount: 6122,
        transfer_date: "2026-12-01",
        reference: null,
        notes: null,
      },
      {
        id: "t2",
        transfer_type: "deposit_to_bank",
        from_party: "Yug",
        to_party: "Business Bank",
        amount: 1600,
        transfer_date: "2026-12-01",
        reference: null,
        notes: null,
      },
      {
        id: "t3",
        transfer_type: "partner_transfer",
        from_party: "Aryan",
        to_party: "Yug",
        amount: 1387,
        transfer_date: "2026-12-01",
        reference: null,
        notes: null,
      },
      {
        id: "t4",
        transfer_type: "fetch_from_bank",
        from_party: "Business Bank",
        to_party: "Yug",
        amount: 2000,
        transfer_date: "2026-12-02",
        reference: "ATM",
        notes: null,
      },
      {
        id: "t5",
        transfer_type: "deposit_to_bank",
        from_party: "Yug",
        to_party: "Business Bank",
        amount: 500,
        transfer_date: "2026-12-02",
        reference: "Returned unused cash",
        notes: null,
      },
      {
        id: "t6",
        transfer_type: "capital_to_bank",
        from_party: "Capital",
        to_party: "Business Bank",
        amount: 5000,
        transfer_date: "2026-12-02",
        reference: null,
        notes: null,
      },
    ];

    const expenses: ExpenseRecord[] = [
      ...LIVE_EXPENSES,
      {
        id: "e3",
        expense_name: "Jars from Fetched Cash",
        paid_by: "Yug",
        date: "2026-12-02",
        vendor: "PackMart",
        description: "",
        amount: 1500,
        payment_method: "Cash",
        receipt_url: null,
        bill_file_name: null,
        bill_kind: null,
      },
      {
        id: "e4",
        expense_name: "Online Hosting",
        paid_by: "Business Bank",
        date: "2026-12-03",
        vendor: "Cloud",
        description: "",
        amount: 400,
        payment_method: "NetBanking",
        receipt_url: null,
        bill_file_name: null,
        bill_kind: null,
      },
    ];

    const payments: FundPaymentInput[] = [
      ...LIVE_PAYMENTS,
      {
        id: "p3",
        amount: 1000,
        payment_date: "2026-12-03",
        collected_by: "Business Bank",
        customer_name: "Direct UPI",
        allocated_to: "BILL/2026-27/0031",
        method: "upi",
      },
    ];

    const snap = computeFundBalances(payments, expenses, transfers);
    // 1000 (direct) + (6122 + 1600 + 500 deposits) + 5000 (capital) - 400 (bank exp) - 2000 (fetched) = 11822
    expect(snap.bank.balance).toBe(11822);
    // Yug spent 1500 from net 1500 fetched cash -> personal 50/50 split remains settled!
    expect(snap.expenseEqualizer.isSettled).toBe(true);
    expect(snap.partners.Yug.undepositedCollectedCash).toBe(0);
  });

  it("builds month-scoped Bank Passbook Statement with Opening Balance carry-forward", () => {
    const payments: FundPaymentInput[] = [
      {
        id: "p-dec",
        amount: 1500,
        payment_date: "2026-12-03",
        collected_by: "Business Bank",
        customer_name: "Patel Mart",
        allocated_to: "BILL/2026-27/0040",
        method: "upi",
      },
    ];
    const expenses: ExpenseRecord[] = [
      {
        id: "e-nov",
        expense_name: "Shop Setup",
        paid_by: "Business Bank",
        date: "2026-11-28",
        vendor: "Hardware Co",
        description: "",
        amount: 722,
        payment_method: "Bank Transfer",
        receipt_url: null,
        bill_file_name: null,
        bill_kind: null,
      },
    ];
    const transfers: FundTransferRecord[] = [
      {
        id: "t-nov-1",
        transfer_type: "deposit_to_bank",
        from_party: "Aryan",
        to_party: "Business Bank",
        amount: 6122,
        transfer_date: "2026-11-25",
        reference: "Cash",
        notes: null,
      },
      {
        id: "t-nov-2",
        transfer_type: "deposit_to_bank",
        from_party: "Yug",
        to_party: "Business Bank",
        amount: 1600,
        transfer_date: "2026-11-25",
        reference: "Cash",
        notes: null,
      },
      {
        // Partner transfer does not pass through Business Bank passbook
        id: "t-nov-3",
        transfer_type: "partner_transfer",
        from_party: "Aryan",
        to_party: "Yug",
        amount: 1387,
        transfer_date: "2026-11-26",
        reference: "GPay",
        notes: null,
      },
      {
        id: "t-dec-1",
        transfer_type: "fetch_from_bank",
        from_party: "Business Bank",
        to_party: "Yug",
        amount: 2000,
        transfer_date: "2026-12-02",
        reference: "Cash",
        notes: null,
      },
      {
        id: "t-dec-2",
        transfer_type: "capital_to_bank",
        from_party: "Capital",
        to_party: "Business Bank",
        amount: 5000,
        transfer_date: "2026-12-01",
        reference: "Opening Capital",
        notes: null,
      },
    ];

    const nov = buildMonthlyBankStatement(payments, expenses, transfers, "2026-11");
    expect(nov.openingBalance).toBe(0);
    expect(nov.totalCredits).toBe(7722);
    expect(nov.totalDebits).toBe(722);
    expect(nov.closingBalance).toBe(7000);
    expect(nov.entries.map((e) => e.kind)).toEqual([
      "deposit_to_bank",
      "deposit_to_bank",
      "bank_expense",
    ]);

    const dec = buildMonthlyBankStatement(payments, expenses, transfers, "2026-12");
    expect(dec.openingBalance).toBe(7000);
    expect(dec.totalCredits).toBe(6500);
    expect(dec.totalDebits).toBe(2000);
    expect(dec.closingBalance).toBe(11500);
    expect(dec.entries.map((e) => e.runningBalance)).toEqual([12000, 10000, 11500]);
  });

  it("allocates split expenses across Aryan, Yug, and Business Bank in fund balances & bank statement", () => {
    const splitExpenses: ExpenseRecord[] = [
      {
        id: "e-split-partners",
        expense_name: "Packaging Machine",
        paid_by: "Split",
        is_split: true,
        payer_splits: [
          { payer: "Aryan", amount: 2000 },
          { payer: "Yug", amount: 8000 },
        ],
        date: "2026-12-07",
        vendor: "Machinery Co",
        description: "",
        amount: 10000,
        payment_method: "UPI",
        receipt_url: null,
        bill_file_name: null,
        bill_kind: null,
      },
    ];

    const partnerSnap = computeFundBalances([], splitExpenses, []);
    expect(partnerSnap.totalExpensesAllSources).toBe(10000);
    expect(partnerSnap.partners.Aryan.expensesPaid).toBe(2000);
    expect(partnerSnap.partners.Yug.expensesPaid).toBe(8000);
    expect(partnerSnap.expenseEqualizer).toEqual({
      totalPartnerFundedExpenses: 10000,
      equalSharePerPartner: 5000,
      fromPartner: "Aryan",
      toPartner: "Yug",
      transferAmount: 3000,
      isSettled: false,
    });

    const threeWayExpenses: ExpenseRecord[] = [
      {
        id: "e-split-3way",
        expense_name: "Mixed Bulk Order",
        paid_by: "Split",
        is_split: true,
        payer_splits: [
          { payer: "Business Bank", amount: 6000 },
          { payer: "Aryan", amount: 2000 },
          { payer: "Yug", amount: 2000 },
        ],
        date: "2026-12-07",
        vendor: "Wholesale Depot",
        description: "Partial bank + partners",
        amount: 10000,
        payment_method: "Bank Transfer",
        receipt_url: null,
        bill_file_name: null,
        bill_kind: null,
      },
    ];
    const bankSeed: FundTransferRecord[] = [
      {
        id: "t-cap",
        transfer_type: "capital_to_bank",
        from_party: "Capital",
        to_party: "Business Bank",
        amount: 10000,
        transfer_date: "2026-12-01",
        reference: null,
        notes: null,
      },
    ];

    const bankSnap = computeFundBalances([], threeWayExpenses, bankSeed);
    expect(bankSnap.bank.expensesPaidDirectly).toBe(6000);
    expect(bankSnap.bank.balance).toBe(4000);
    expect(bankSnap.expenseEqualizer.isSettled).toBe(true);

    const statement = buildMonthlyBankStatement([], threeWayExpenses, bankSeed, "2026-12");
    expect(statement.totalDebits).toBe(6000);
    expect(statement.closingBalance).toBe(4000);
    expect(statement.entries[1]?.debit).toBe(6000);
    expect(statement.entries[1]?.title).toContain("Bank share");
  });
});
