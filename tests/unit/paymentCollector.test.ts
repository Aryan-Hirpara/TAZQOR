import { describe, expect, it } from "vitest";
import {
  computePaymentDistributionSummary,
  computeProportionalSplitAllocations,
  filterPaymentsByCriteria,
  formatPaymentNotesWithCollector,
  getPaymentMonthOptions,
  isValidPaymentCollector,
  parsePaymentCollectorAndNotes,
  type PaymentCollectionRecordLike,
} from "@/lib/payments/payment-collector";

const SAMPLE_PAYMENTS: PaymentCollectionRecordLike[] = [
  {
    id: "pay-1",
    amount: 5000,
    payment_date: "2026-12-03",
    method: "upi",
    collected_by: "Aryan",
    customer_name: "Gajanan Provision Store",
    allocated_to: "BILL/2026-27/0028",
    order_number: "ORD-2026-0028",
  },
  {
    id: "pay-2",
    amount: 3000,
    payment_date: "2026-11-22",
    method: "cash",
    collected_by: "Yug",
    customer_name: "Bharat Supermart",
    allocated_to: "BILL/2026-27/0021",
    order_number: "ORD-2026-0021",
  },
  {
    id: "pay-3",
    amount: 2000,
    payment_date: "2026-11-10",
    method: "bank_transfer",
    collected_by: "Other",
    customer_name: "Om Enterprise",
    allocated_to: "BILL/2026-27/0015",
    order_number: "ORD-2026-0015",
  },
  {
    id: "pay-4",
    amount: 1500,
    payment_date: "2026-10-18",
    method: "cash",
    collected_by: "Unassigned",
    customer_name: "Legacy Store",
    allocated_to: "BILL/2026-27/0009",
    order_number: "ORD-2026-0009",
  },
];

describe("payment-collector helpers", () => {
  it("validates payment collectors strictly", () => {
    expect(isValidPaymentCollector("Aryan")).toBe(true);
    expect(isValidPaymentCollector("Yug")).toBe(true);
    expect(isValidPaymentCollector("Business Bank")).toBe(true);
    expect(isValidPaymentCollector("Other")).toBe(true);
    expect(isValidPaymentCollector("Unassigned")).toBe(false);
    expect(isValidPaymentCollector("")).toBe(false);
    expect(isValidPaymentCollector(null)).toBe(false);
  });

  it("parses collector from native column or fallback note prefix cleanly", () => {
    expect(parsePaymentCollectorAndNotes("Aryan", "Cash received")).toEqual({
      collectedBy: "Aryan",
      explicitCollector: "Aryan",
      cleanNotes: "Cash received",
    });

    const encoded = formatPaymentNotesWithCollector("Yug", "Shop counter cash");
    expect(encoded).toBe("[Collected by: Yug]\nShop counter cash");
    expect(parsePaymentCollectorAndNotes(null, encoded)).toEqual({
      collectedBy: "Yug",
      explicitCollector: "Yug",
      cleanNotes: "Shop counter cash",
    });

    // Re-encoding replaces previous collector tag without duplication
    expect(formatPaymentNotesWithCollector("Aryan", encoded)).toBe(
      "[Collected by: Aryan]\nShop counter cash"
    );

    // Legacy payment without collector shows Unassigned
    expect(parsePaymentCollectorAndNotes(null, "Old cash settlement")).toEqual({
      collectedBy: "Unassigned",
      explicitCollector: null,
      cleanNotes: "Old cash settlement",
    });
  });

  it("extracts distinct payment months newest-first", () => {
    expect(getPaymentMonthOptions(SAMPLE_PAYMENTS)).toEqual([
      { value: "2026-12", label: "December 2026", count: 1 },
      { value: "2026-11", label: "November 2026", count: 2 },
      { value: "2026-10", label: "October 2026", count: 1 },
    ]);
  });

  it("computes all-time and month-scoped payment distribution across collectors", () => {
    const allSummary = computePaymentDistributionSummary(SAMPLE_PAYMENTS, "all", "2026-12");
    expect(allSummary.allTimeTotal).toBe(11500);
    expect(allSummary.scopedTotal).toBe(11500);
    expect(allSummary.currentMonthTotal).toBe(5000);
    expect(allSummary.collectorTotals).toEqual({
      Aryan: 5000,
      Yug: 3000,
      "Business Bank": 0,
      Other: 2000,
      Unassigned: 1500,
    });
    expect(allSummary.unassignedCount).toBe(1);
    expect(allSummary.topPartner?.collector).toBe("Aryan");

    const novSummary = computePaymentDistributionSummary(SAMPLE_PAYMENTS, "2026-11", "2026-12");
    expect(novSummary.scopedTotal).toBe(5000);
    expect(novSummary.allTimeTotal).toBe(11500);
    expect(novSummary.topPartner).toEqual({
      collector: "Yug",
      amount: 3000,
      count: 1,
      percentage: 60,
    });
  });

  it("filters payments by month, collector, method, and order/customer query", () => {
    expect(
      filterPaymentsByCriteria(SAMPLE_PAYMENTS, {
        selectedCollector: "Unassigned",
      }).map((p) => p.id)
    ).toEqual(["pay-4"]);

    expect(
      filterPaymentsByCriteria(SAMPLE_PAYMENTS, {
        selectedMonth: "2026-11",
        search: "ORD-2026-0021",
      }).map((p) => p.id)
    ).toEqual(["pay-2"]);
  });

  it("splits payment allocations proportionally without losing paisa precision", () => {
    const splitAllocs = computeProportionalSplitAllocations(
      1000,
      [333.33, 666.67],
      [
        { invoice_id: "inv-a", amount_allocated: 700 },
        { invoice_id: "inv-b", amount_allocated: 300 },
      ]
    );

    expect(splitAllocs).toHaveLength(2);
    const invATotal =
      (splitAllocs[0].find((x) => x.invoice_id === "inv-a")?.amount || 0) +
      (splitAllocs[1].find((x) => x.invoice_id === "inv-a")?.amount || 0);
    const invBTotal =
      (splitAllocs[0].find((x) => x.invoice_id === "inv-b")?.amount || 0) +
      (splitAllocs[1].find((x) => x.invoice_id === "inv-b")?.amount || 0);
    expect(invATotal).toBe(700);
    expect(invBTotal).toBe(300);
  });
});
