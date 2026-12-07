import { describe, expect, it } from "vitest";
import type { ExpenseRecord } from "@/lib/expenses/expense-record";
import {
  computeExpenseDistributionSummary,
  filterExpensesByCriteria,
  formatExpenseMonthLabel,
  getExpenseMonthOptions,
} from "@/lib/expenses/expense-summary";

const SAMPLE_EXPENSES: ExpenseRecord[] = [
  {
    id: "e1",
    expense_name: "Pouches Roll",
    paid_by: "Aryan",
    date: "2026-12-02",
    vendor: "Shree Plastics",
    description: "5000 pouches",
    amount: 5000,
    payment_method: "Bank Transfer",
    receipt_url: null,
    bill_file_name: null,
    bill_kind: null,
  },
  {
    id: "e2",
    expense_name: "Diesel Van",
    paid_by: "Yug",
    date: "2026-11-18",
    vendor: "Indian Oil",
    description: "Delivery trip",
    amount: 3000,
    payment_method: "UPI",
    receipt_url: null,
    bill_file_name: null,
    bill_kind: null,
  },
  {
    id: "e3",
    expense_name: "Shop Rent",
    paid_by: "Aryan",
    date: "2026-11-01",
    vendor: "Patel Estate",
    description: "November godown rent",
    amount: 2000,
    payment_method: "Cash",
    receipt_url: null,
    bill_file_name: null,
    bill_kind: null,
  },
  {
    id: "e4",
    expense_name: "Misc Tape",
    paid_by: "Other",
    date: "2026-10-25",
    vendor: "Stationery Mart",
    description: "",
    amount: 1000,
    payment_method: "Cash",
    receipt_url: null,
    bill_file_name: null,
    bill_kind: null,
  },
];

describe("expense-summary helpers (All-time + Month-wise distribution)", () => {
  it("formats YYYY-MM month keys reliably in UTC", () => {
    expect(formatExpenseMonthLabel("all")).toBe("All Time");
    expect(formatExpenseMonthLabel("2026-12")).toBe("December 2026");
    expect(formatExpenseMonthLabel("2026-01")).toBe("January 2026");
  });

  it("extracts distinct expense months newest-first with bill counts", () => {
    expect(getExpenseMonthOptions(SAMPLE_EXPENSES)).toEqual([
      { value: "2026-12", label: "December 2026", count: 1 },
      { value: "2026-11", label: "November 2026", count: 2 },
      { value: "2026-10", label: "October 2026", count: 1 },
    ]);
  });

  it("computes all-time total business spend and full payer distribution by default", () => {
    const summary = computeExpenseDistributionSummary(SAMPLE_EXPENSES, "all", "2026-12");

    expect(summary.selectedMonthLabel).toBe("All Time");
    expect(summary.allTimeTotal).toBe(11000);
    expect(summary.allTimeCount).toBe(4);
    expect(summary.currentMonthTotal).toBe(5000);
    expect(summary.scopedTotal).toBe(11000);
    expect(summary.scopedCount).toBe(4);
    expect(summary.payerTotals).toEqual({
      Aryan: 7000,
      Yug: 3000,
      "Business Bank": 0,
      Other: 1000,
    });
    expect(summary.topPayer).toEqual({
      payer: "Aryan",
      amount: 7000,
      count: 2,
      percentage: 63.6,
    });
  });

  it("computes month-scoped distribution while preserving all-time total", () => {
    const novSummary = computeExpenseDistributionSummary(SAMPLE_EXPENSES, "2026-11", "2026-12");

    expect(novSummary.selectedMonthLabel).toBe("November 2026");
    expect(novSummary.scopedTotal).toBe(5000);
    expect(novSummary.scopedCount).toBe(2);
    expect(novSummary.allTimeTotal).toBe(11000);
    expect(novSummary.allTimeCount).toBe(4);
    expect(novSummary.payerTotals).toEqual({
      Aryan: 2000,
      Yug: 3000,
      "Business Bank": 0,
      Other: 0,
    });
    expect(novSummary.topPayer).toEqual({
      payer: "Yug",
      amount: 3000,
      count: 1,
      percentage: 60,
    });
  });

  it("filters expenses accurately by month, payer, and search text", () => {
    expect(
      filterExpensesByCriteria(SAMPLE_EXPENSES, {
        selectedMonth: "2026-11",
        selectedPayer: "all",
        search: "",
      }).map((e) => e.id)
    ).toEqual(["e2", "e3"]);

    expect(
      filterExpensesByCriteria(SAMPLE_EXPENSES, {
        selectedMonth: "2026-11",
        selectedPayer: "Aryan",
        search: "rent",
      }).map((e) => e.id)
    ).toEqual(["e3"]);
  });

  it("handles empty expense lists safely", () => {
    const empty = computeExpenseDistributionSummary([], "all", "2026-12");
    expect(empty.allTimeTotal).toBe(0);
    expect(empty.scopedTotal).toBe(0);
    expect(empty.topPayer).toBeNull();
    expect(empty.payerDistribution.every((p) => p.amount === 0 && p.percentage === 0)).toBe(true);
  });

  it("distributes split expense amounts across each payer accurately without double-counting bill total", () => {
    const splitList: ExpenseRecord[] = [
      {
        id: "e-split",
        expense_name: "Heat Sealer Machine",
        paid_by: "Split",
        is_split: true,
        payer_splits: [
          { payer: "Aryan", amount: 2000 },
          { payer: "Yug", amount: 8000 },
        ],
        date: "2026-12-07",
        vendor: "PackTech India",
        description: "",
        amount: 10000,
        payment_method: "UPI",
        receipt_url: null,
        bill_file_name: null,
        bill_kind: null,
      },
    ];

    const summary = computeExpenseDistributionSummary(splitList, "all", "2026-12");
    expect(summary.allTimeTotal).toBe(10000);
    expect(summary.allTimeCount).toBe(1);
    expect(summary.payerTotals).toEqual({
      Aryan: 2000,
      Yug: 8000,
      "Business Bank": 0,
      Other: 0,
    });
    expect(summary.topPayer).toEqual({
      payer: "Yug",
      amount: 8000,
      count: 1,
      percentage: 80,
    });

    expect(
      filterExpensesByCriteria(splitList, {
        selectedMonth: "all",
        selectedPayer: "Aryan",
        search: "",
      }).map((e) => e.id)
    ).toEqual(["e-split"]);

    expect(
      filterExpensesByCriteria(splitList, {
        selectedMonth: "all",
        selectedPayer: "Split",
        search: "yug",
      }).map((e) => e.id)
    ).toEqual(["e-split"]);

    expect(
      filterExpensesByCriteria(SAMPLE_EXPENSES, {
        selectedMonth: "all",
        selectedPayer: "Split",
        search: "",
      })
    ).toEqual([]);
  });
});
