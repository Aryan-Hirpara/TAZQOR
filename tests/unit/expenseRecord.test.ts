import { describe, expect, it } from "vitest";
import {
  extractBillFileName,
  formatExpenseDescriptionFallback,
  formatExpenseNotesWithSplit,
  formatExpensePayersLabel,
  getExpensePayerSplits,
  inferBillKind,
  isAllowedBillMimeType,
  isOwnedBillPath,
  isSplitExpense,
  isValidExpensePayer,
  parseExpenseRow,
  resolveAndValidateExpensePayment,
  validateExpenseRequestBody,
} from "@/lib/expenses/expense-record";

describe("expense-record helpers", () => {
  it("validates expense payers strictly", () => {
    expect(isValidExpensePayer("Aryan")).toBe(true);
    expect(isValidExpensePayer("Yug")).toBe(true);
    expect(isValidExpensePayer("Business Bank")).toBe(true);
    expect(isValidExpensePayer("Other")).toBe(true);
    expect(isValidExpensePayer("Unknown")).toBe(false);
    expect(isValidExpensePayer("")).toBe(false);
    expect(isValidExpensePayer(null)).toBe(false);
  });

  it("parses rows with native expense_name and paid_by columns", () => {
    const parsed = parseExpenseRow({
      id: "exp-1",
      expense_date: "2026-11-12",
      expense_name: "Packaging Cartons",
      paid_by: "Aryan",
      vendor: "Gujarat Box Works",
      description: "500 corrugated boxes",
      amount: 3450,
      payment_method: "UPI",
      receipt_url: "00000000-0000-0000-0000-000000000001/1731400000-abcdef12-bill.pdf",
    });

    expect(parsed.expense_name).toBe("Packaging Cartons");
    expect(parsed.paid_by).toBe("Aryan");
    expect(parsed.description).toBe("500 corrugated boxes");
    expect(parsed.bill_file_name).toBe("bill.pdf");
    expect(parsed.bill_kind).toBe("pdf");
  });

  it("parses fallback-encoded description when native columns are absent", () => {
    const encoded = formatExpenseDescriptionFallback(
      "Diesel Fuel",
      "Yug",
      "Delivery van refill"
    );
    expect(encoded).toBe("[Expense: Diesel Fuel | Paid by: Yug]\nDelivery van refill");

    const parsed = parseExpenseRow({
      id: "exp-2",
      expense_date: "2026-11-12",
      vendor: "Indian Oil",
      description: encoded,
      amount: 1200,
      payment_method: "Other / Don't Know",
      receipt_url: null,
    });

    expect(parsed.expense_name).toBe("Diesel Fuel");
    expect(parsed.paid_by).toBe("Yug");
    expect(parsed.description).toBe("Delivery van refill");
    expect(parsed.payment_method).toBe("Other / Don't Know");
  });

  it("parses fallback-encoded description with empty notes", () => {
    const encoded = formatExpenseDescriptionFallback("Office WiFi [Monthly]", "Other", "");
    const parsed = parseExpenseRow({
      id: "exp-3",
      expense_date: "2026-11-12",
      description: encoded,
      amount: 999,
      payment_method: "Cash",
      receipt_url: "00000000-0000-0000-0000-000000000001/1731400000-12345678-receipt.jpg",
    });

    expect(parsed.expense_name).toBe("Office WiFi [Monthly]");
    expect(parsed.paid_by).toBe("Other");
    expect(parsed.description).toBe("");
    expect(parsed.bill_kind).toBe("image");
    expect(extractBillFileName(parsed.receipt_url)).toBe("receipt.jpg");
  });

  it("decodes Business Bank fallback description even when paid_by falls back to Other", () => {
    const encoded = formatExpenseDescriptionFallback(
      "Bank Server Charge",
      "Business Bank",
      "NEFT batch fee"
    );
    const parsed = parseExpenseRow({
      id: "exp-bank-fallback",
      expense_date: "2026-12-03",
      expense_name: "Bank Server Charge",
      paid_by: "Other",
      description: encoded,
      amount: 250,
    });

    expect(parsed.paid_by).toBe("Business Bank");
    expect(parsed.expense_name).toBe("Bank Server Charge");
    expect(parsed.description).toBe("NEFT batch fee");
  });

  it("enforces business ownership on bill storage paths", () => {
    const biz = "00000000-0000-0000-0000-000000000001";
    expect(isOwnedBillPath(`${biz}/1731400000-abcd1234-invoice.pdf`, biz)).toBe(true);
    expect(isOwnedBillPath(`other-biz/1731400000-abcd1234-invoice.pdf`, biz)).toBe(false);
    expect(isOwnedBillPath(`${biz}/../secret.pdf`, biz)).toBe(false);
    expect(isOwnedBillPath(`/etc/passwd`, biz)).toBe(false);
  });

  it("validates allowed bill MIME types and infers kinds", () => {
    expect(isAllowedBillMimeType("image/png")).toBe(true);
    expect(isAllowedBillMimeType("application/pdf")).toBe(true);
    expect(isAllowedBillMimeType("application/x-msdownload")).toBe(false);
    expect(inferBillKind("bill.PDF")).toBe("pdf");
    expect(inferBillKind("photo.webp")).toBe("image");
  });

  it("validates split payer distributions, merges duplicate payers, and collapses single-payer splits", () => {
    const validSplit = resolveAndValidateExpensePayment({
      paidBy: "Split",
      payerSplits: [
        { payer: "Aryan", amount: 2000 },
        { payer: "Yug", amount: 8000 },
      ],
      totalAmount: 10000,
    });
    expect(validSplit.error).toBeUndefined();
    expect(validSplit.data).toEqual({
      paidBy: "Split",
      isSplit: true,
      payerSplits: [
        { payer: "Aryan", amount: 2000 },
        { payer: "Yug", amount: 8000 },
      ],
    });

    // Merges duplicate payer rows and collapses back to single payer when only 1 unique payer remains
    const mergedSingle = resolveAndValidateExpensePayment({
      paidBy: "Split",
      payerSplits: [
        { payer: "Aryan", amount: 4000 },
        { payer: "Aryan", amount: 6000 },
      ],
      totalAmount: 10000,
    });
    expect(mergedSingle.data).toEqual({
      paidBy: "Aryan",
      isSplit: false,
      payerSplits: [{ payer: "Aryan", amount: 10000 }],
    });

    // Rejects mismatched split total
    const mismatch = resolveAndValidateExpensePayment({
      paidBy: "Split",
      payerSplits: [
        { payer: "Aryan", amount: 2000 },
        { payer: "Yug", amount: 7500 },
      ],
      totalAmount: 10000,
    });
    expect(mismatch.data).toBeNull();
    expect(mismatch.error).toContain("must equal");
  });

  it("encodes and decodes split expenses cleanly via native payer_splits and fallback description tags", () => {
    const encodedNotes = formatExpenseNotesWithSplit(
      [
        { payer: "Aryan", amount: 2000 },
        { payer: "Yug", amount: 8000 },
      ],
      "Purchased 10,000 sealer machine together"
    );
    expect(encodedNotes).toBe(
      "[Split: Aryan=2000.00; Yug=8000.00]\nPurchased 10,000 sealer machine together"
    );

    const parsedFallback = parseExpenseRow({
      id: "exp-split-1",
      expense_date: "2026-12-07",
      expense_name: "Sealer Machine",
      paid_by: "Other",
      description: encodedNotes,
      amount: 10000,
      payment_method: "UPI",
    });

    expect(parsedFallback.paid_by).toBe("Split");
    expect(parsedFallback.is_split).toBe(true);
    expect(parsedFallback.payer_splits).toEqual([
      { payer: "Aryan", amount: 2000 },
      { payer: "Yug", amount: 8000 },
    ]);
    expect(parsedFallback.description).toBe("Purchased 10,000 sealer machine together");
    expect(formatExpensePayersLabel(parsedFallback)).toContain("Aryan");
    expect(formatExpensePayersLabel(parsedFallback)).toContain("Yug");
    expect(isSplitExpense(parsedFallback)).toBe(true);
    expect(getExpensePayerSplits(parsedFallback)).toHaveLength(2);

    // Native payer_splits JSONB takes precedence
    const parsedNative = parseExpenseRow({
      id: "exp-split-2",
      expense_date: "2026-12-07",
      expense_name: "Batch Cartons",
      paid_by: "Split",
      payer_splits: [
        { payer: "Business Bank", amount: 5000 },
        { payer: "Aryan", amount: 2000 },
        { payer: "Yug", amount: 3000 },
      ],
      description: "Three-way bill",
      amount: 10000,
    });
    expect(parsedNative.is_split).toBe(true);
    expect(parsedNative.payer_splits).toEqual([
      { payer: "Business Bank", amount: 5000 },
      { payer: "Aryan", amount: 2000 },
      { payer: "Yug", amount: 3000 },
    ]);

    const validated = validateExpenseRequestBody(
      {
        expense_name: "Sealer Machine",
        paid_by: "Split",
        payer_splits: [
          { payer: "Aryan", amount: 2000 },
          { payer: "Yug", amount: 8000 },
        ],
        amount: 10000,
        expense_date: "2026-12-07",
        description: encodedNotes,
      },
      { businessId: "00000000-0000-0000-0000-000000000001" }
    );
    expect(validated.error).toBeUndefined();
    expect(validated.data?.paid_by).toBe("Split");
    expect(validated.data?.description).toBe("Purchased 10,000 sealer machine together");
    expect(validated.data?.payer_splits).toEqual([
      { payer: "Aryan", amount: 2000 },
      { payer: "Yug", amount: 8000 },
    ]);
  });
});

