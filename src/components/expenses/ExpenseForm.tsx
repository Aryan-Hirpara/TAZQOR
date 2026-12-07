"use client";

import React, { useId, useRef, useState } from "react";
import {
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Plus,
  Save,
  Split,
  Trash2,
  Upload,
  User,
} from "lucide-react";
import { StyledSelect } from "@/components/ui/StyledSelect";
import { round2 } from "@/lib/calculations/money";
import { formatINR } from "@/lib/formatting/currency";
import {
  EXPENSE_PAYERS,
  EXPENSE_PAYMENT_METHODS,
  getExpensePayerSplits,
  inferBillKind,
  isAllowedBillMimeType,
  isSplitExpense,
  isValidExpensePayer,
  MAX_BILL_SIZE_BYTES,
  resolveAndValidateExpensePayment,
  type ExpensePayer,
  type ExpensePayerSplit,
  type ExpensePayerValue,
  type ExpenseRecord,
} from "@/lib/expenses/expense-record";

export interface ExpenseFormValues {
  expense_name: string;
  paid_by: ExpensePayerValue;
  payer_splits?: ExpensePayerSplit[];
  amount: number;
  expense_date: string;
  payment_method: string;
  vendor: string;
  description: string;
  receipt_url: string | null;
}

interface SplitRowDraft {
  payer: ExpensePayer;
  amount: string;
}

interface ExpenseFormProps {
  mode: "create" | "edit";
  initialValues?: Partial<ExpenseRecord>;
  submitLabel?: string;
  containedInModal?: boolean;
  onCancel?: () => void;
  onSuccess: (saved: ExpenseRecord) => void | Promise<void>;
}

function buildInitialSplitRows(initialValues?: Partial<ExpenseRecord>): SplitRowDraft[] {
  if (
    initialValues &&
    initialValues.amount != null &&
    isSplitExpense({
      paid_by: initialValues.paid_by || "Other",
      amount: initialValues.amount,
      payer_splits: initialValues.payer_splits,
      is_split: initialValues.is_split,
    })
  ) {
    return getExpensePayerSplits({
      paid_by: initialValues.paid_by || "Other",
      amount: initialValues.amount,
      payer_splits: initialValues.payer_splits,
    }).map((s) => ({
      payer: s.payer,
      amount: String(s.amount),
    }));
  }

  const total = round2(Number(initialValues?.amount) || 0);
  const firstPayer: ExpensePayer =
    initialValues?.paid_by && isValidExpensePayer(initialValues.paid_by)
      ? initialValues.paid_by
      : "Aryan";
  const secondPayer: ExpensePayer = firstPayer === "Yug" ? "Aryan" : "Yug";
  if (total > 0) {
    const first = round2(total / 2);
    const second = round2(total - first);
    return [
      { payer: firstPayer, amount: String(first) },
      { payer: secondPayer, amount: String(second) },
    ];
  }

  return [
    { payer: firstPayer, amount: "" },
    { payer: secondPayer, amount: "" },
  ];
}

export function ExpenseForm({
  mode,
  initialValues,
  submitLabel,
  containedInModal = false,
  onCancel,
  onSuccess,
}: ExpenseFormProps) {
  const uid = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const paidByRef = useRef<HTMLSelectElement>(null);
  const splitAmountRefs = useRef<Array<HTMLInputElement | null>>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const initialIsSplit = Boolean(
    initialValues &&
      initialValues.amount != null &&
      isSplitExpense({
        paid_by: initialValues.paid_by || "Other",
        amount: initialValues.amount,
        payer_splits: initialValues.payer_splits,
        is_split: initialValues.is_split,
      })
  );

  const [expenseName, setExpenseName] = useState(initialValues?.expense_name || "");
  const [paymentMode, setPaymentMode] = useState<"single" | "split">(
    initialIsSplit ? "split" : "single"
  );
  const [paidBy, setPaidBy] = useState<string>(
    isValidExpensePayer(initialValues?.paid_by) ? initialValues.paid_by : ""
  );
  const [splitRows, setSplitRows] = useState<SplitRowDraft[]>(() =>
    buildInitialSplitRows(initialValues)
  );
  const [amount, setAmount] = useState<string>(
    initialValues?.amount != null && initialValues.amount > 0 ? String(initialValues.amount) : ""
  );
  const [expenseDate, setExpenseDate] = useState(
    initialValues?.date || new Date().toISOString().split("T")[0]
  );
  const [paymentMethod, setPaymentMethod] = useState(
    initialValues?.payment_method || "Bank Transfer"
  );
  const [vendor, setVendor] = useState(initialValues?.vendor || "");
  const [description, setDescription] = useState(initialValues?.description || "");

  const [existingReceiptUrl, setExistingReceiptUrl] = useState<string | null>(
    initialValues?.receipt_url || null
  );
  const [existingBillName, setExistingBillName] = useState<string | null>(
    initialValues?.bill_file_name || null
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submittedOnce, setSubmittedOnce] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const numericTotal = round2(Number(amount) || 0);
  const splitSum = round2(splitRows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0));
  const splitRemaining = round2(numericTotal - splitSum);
  const splitMatched = numericTotal > 0 && Math.abs(splitRemaining) <= 0.02;

  const switchToSplitMode = () => {
    setPaymentMode("split");
    setFormError(null);
    const total = round2(Number(amount) || 0);
    setSplitRows((prev) => {
      if (prev.length >= 2) {
        const prevSum = prev.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        if (prevSum <= 0 && total > 0) {
          const first = round2(total / 2);
          const second = round2(total - first);
          return [
            { payer: isValidExpensePayer(paidBy) ? paidBy : prev[0].payer, amount: String(first) },
            {
              payer:
                isValidExpensePayer(paidBy) && paidBy === prev[1].payer
                  ? paidBy === "Yug"
                    ? "Aryan"
                    : "Yug"
                  : prev[1].payer,
              amount: String(second),
            },
          ];
        }
        return prev;
      }
      return buildInitialSplitRows({ amount: total, paid_by: isValidExpensePayer(paidBy) ? paidBy : "Aryan" });
    });
  };

  const handleEqualPartnerSplit = () => {
    setFormError(null);
    const total = numericTotal > 0 ? numericTotal : splitSum;
    if (total > 0 && numericTotal <= 0) {
      setAmount(String(total));
    }
    if (total > 0) {
      const first = round2(total / 2);
      const second = round2(total - first);
      setSplitRows([
        { payer: "Aryan", amount: String(first) },
        { payer: "Yug", amount: String(second) },
      ]);
    } else {
      setSplitRows([
        { payer: "Aryan", amount: "" },
        { payer: "Yug", amount: "" },
      ]);
    }
  };

  const handleAddSplitRow = () => {
    const used = new Set(splitRows.map((r) => r.payer));
    const nextPayer = EXPENSE_PAYERS.find((p) => !used.has(p));
    if (!nextPayer) return;
    const rem = round2(numericTotal - splitSum);
    setSplitRows((prev) => [
      ...prev,
      { payer: nextPayer, amount: rem > 0 ? String(rem) : "" },
    ]);
    if (formError) setFormError(null);
  };

  const handleRemoveSplitRow = (idx: number) => {
    if (splitRows.length <= 2) return;
    setSplitRows((prev) => prev.filter((_, rIdx) => rIdx !== idx));
    if (formError) setFormError(null);
  };

  const handleSplitPayerChange = (idx: number, nextPayer: ExpensePayer) => {
    setSplitRows((prev) => {
      const currentPayer = prev[idx]?.payer;
      if (!currentPayer || currentPayer === nextPayer) return prev;
      const otherIdx = prev.findIndex((row, rIdx) => rIdx !== idx && row.payer === nextPayer);
      return prev.map((row, rIdx) => {
        if (rIdx === idx) return { ...row, payer: nextPayer };
        if (otherIdx !== -1 && rIdx === otherIdx) return { ...row, payer: currentPayer };
        return row;
      });
    });
    if (formError) setFormError(null);
  };

  const handleSplitAmountChange = (idx: number, rawVal: string) => {
    setSplitRows((prev) => {
      const updated = prev.map((row, rIdx) => (rIdx === idx ? { ...row, amount: rawVal } : row));
      // Auto-balance partner remainder in 2-payer mode when total amount is already filled
      if (updated.length === 2 && numericTotal > 0) {
        const entered = round2(Number(rawVal));
        if (Number.isFinite(entered) && entered >= 0 && entered <= numericTotal) {
          const otherIdx = idx === 0 ? 1 : 0;
          const remaining = round2(numericTotal - entered);
          updated[otherIdx] = { ...updated[otherIdx], amount: String(remaining) };
        }
      }
      return updated;
    });
    if (formError) setFormError(null);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (!file) return;

    if (file.size > MAX_BILL_SIZE_BYTES) {
      setFormError("Expense bill must be 10 MB or smaller.");
      e.target.value = "";
      return;
    }

    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const extOk = ["jpg", "jpeg", "png", "webp", "gif", "heic", "pdf"].includes(ext);
    if (file.type ? !isAllowedBillMimeType(file.type) && !extOk : !extOk) {
      setFormError("Only images (JPG, PNG, WEBP, GIF, HEIC) and PDF files are supported.");
      e.target.value = "";
      return;
    }

    setFormError(null);
    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
    }
    setSelectedFile(file);
    if (file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|heic)$/i.test(file.name)) {
      setLocalPreviewUrl(URL.createObjectURL(file));
    } else {
      setLocalPreviewUrl(null);
    }
  };

  const handleClearBill = () => {
    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
    }
    setSelectedFile(null);
    setLocalPreviewUrl(null);
    setExistingReceiptUrl(null);
    setExistingBillName(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittedOnce(true);
    setFormError(null);

    const trimmedName = expenseName.trim();
    if (!trimmedName) {
      setFormError("Please enter the expense name.");
      nameRef.current?.focus();
      return;
    }

    let effectiveAmount = round2(Number(amount));
    if (
      paymentMode === "split" &&
      amount.trim() === "" &&
      splitRows.every((r) => Number(r.amount) > 0) &&
      splitSum > 0
    ) {
      effectiveAmount = splitSum;
      setAmount(String(splitSum));
    }

    if (!Number.isFinite(effectiveAmount) || effectiveAmount <= 0) {
      setFormError("Expense amount must be greater than zero.");
      amountRef.current?.focus();
      return;
    }

    const paymentValidation =
      paymentMode === "split"
        ? resolveAndValidateExpensePayment({
            paidBy: "Split",
            payerSplits: splitRows.map((r) => ({
              payer: r.payer,
              amount: round2(Number(r.amount) || 0),
            })),
            totalAmount: effectiveAmount,
          })
        : resolveAndValidateExpensePayment({
            paidBy,
            totalAmount: effectiveAmount,
          });

    if (!paymentValidation.data) {
      setFormError(paymentValidation.error || "Please check who paid for this expense.");
      if (paymentMode === "single") {
        paidByRef.current?.focus();
      } else {
        const firstBadIdx = splitRows.findIndex((r) => !(Number(r.amount) > 0));
        splitAmountRefs.current[firstBadIdx >= 0 ? firstBadIdx : 0]?.focus();
      }
      return;
    }

    setSubmitting(true);
    try {
      let receiptUrlToSave: string | null = existingReceiptUrl;

      if (selectedFile) {
        const uploadData = new FormData();
        uploadData.append("file", selectedFile);
        const uploadRes = await fetch("/api/expenses/bill", {
          method: "POST",
          body: uploadData,
        });
        const uploadJson = await uploadRes.json().catch(() => ({}));
        if (!uploadRes.ok || !uploadJson.path) {
          throw new Error(uploadJson.error || "Failed to upload expense bill");
        }
        receiptUrlToSave = uploadJson.path;
      }

      const payload: ExpenseFormValues = {
        expense_name: trimmedName,
        paid_by: paymentValidation.data.paidBy,
        ...(paymentValidation.data.isSplit
          ? { payer_splits: paymentValidation.data.payerSplits }
          : {}),
        amount: effectiveAmount,
        expense_date: expenseDate || new Date().toISOString().split("T")[0],
        payment_method: paymentMethod,
        vendor: vendor.trim(),
        description: description.trim(),
        receipt_url: receiptUrlToSave,
      };

      const endpoint =
        mode === "edit" && initialValues?.id
          ? `/api/expenses/${encodeURIComponent(initialValues.id)}`
          : "/api/expenses";

      const res = await fetch(endpoint, {
        method: mode === "edit" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.expense) {
        if (selectedFile && receiptUrlToSave && receiptUrlToSave !== initialValues?.receipt_url) {
          await fetch(`/api/expenses/bill?path=${encodeURIComponent(receiptUrlToSave)}`, {
            method: "DELETE",
          }).catch(() => {});
        }
        throw new Error(data.error || "Failed to save expense");
      }

      if (localPreviewUrl) {
        URL.revokeObjectURL(localPreviewUrl);
      }

      await onSuccess(data.expense as ExpenseRecord);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Failed to save expense");
    } finally {
      setSubmitting(false);
    }
  };

  const activeBillName = selectedFile?.name || existingBillName;
  const activeBillKind = selectedFile
    ? inferBillKind(selectedFile.name, selectedFile.type)
    : inferBillKind(existingReceiptUrl);
  const activeImageSrc =
    localPreviewUrl ||
    (existingReceiptUrl && activeBillKind === "image"
      ? `/api/expenses/bill?path=${encodeURIComponent(existingReceiptUrl)}`
      : null);

  const errorId = `${uid}-error`;
  const nameInvalid = submittedOnce && !expenseName.trim();
  const amountInvalid = submittedOnce && !(numericTotal > 0);
  const singlePayerInvalid = submittedOnce && paymentMode === "single" && !isValidExpensePayer(paidBy);

  const formBody = (
    <>
      {formError && (
        <div
          id={errorId}
          role="alert"
          aria-live="polite"
          className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-medium text-red-700"
        >
          {formError}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="min-w-0">
          <label
            htmlFor={`${uid}-name`}
            className="block text-xs font-light text-neutral-600 mb-1.5"
          >
            Expense Name <span aria-hidden="true">*</span>
          </label>
          <input
            ref={nameRef}
            id={`${uid}-name`}
            name="expense_name"
            type="text"
            value={expenseName}
            aria-invalid={nameInvalid ? "true" : "false"}
            aria-describedby={nameInvalid && formError ? errorId : undefined}
            onChange={(e) => {
              setExpenseName(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder="e.g. Packaging Tape, Machine, Office WiFi"
            required
            className="w-full h-10 px-4 text-base sm:text-xs bg-white/75 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F732]"
          />
        </div>

        <div className="min-w-0">
          <label
            htmlFor={`${uid}-amount`}
            className="block text-xs font-light text-neutral-600 mb-1.5"
          >
            Total Expense Amount (₹) <span aria-hidden="true">*</span>
          </label>
          <input
            ref={amountRef}
            id={`${uid}-amount`}
            name="amount"
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0.01"
            value={amount}
            aria-invalid={amountInvalid ? "true" : "false"}
            aria-describedby={amountInvalid && formError ? errorId : undefined}
            onChange={(e) => {
              setAmount(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder="0.00"
            required
            className="w-full h-10 px-4 text-base sm:text-xs font-semibold text-neutral-900 bg-white/75 backdrop-blur-md rounded-full border border-black/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F732]"
          />
        </div>

        {/* Who Paid / Split Payment Section */}
        <fieldset className="sm:col-span-2 min-w-0 rounded-2xl bg-neutral-50/90 border border-black/10 p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="min-w-0">
              <legend className="text-xs font-medium text-neutral-800">
                Who Paid (Distribute Payment) <span aria-hidden="true">*</span>
              </legend>
              <p className="text-[11px] font-light text-neutral-500 mt-0.5">
                Record one payer, or split a single purchase across Aryan, Yug &amp; Business Bank
              </p>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-white border border-black/10 shrink-0 w-full sm:w-auto">
              <button
                type="button"
                aria-pressed={paymentMode === "single"}
                onClick={() => {
                  setPaymentMode("single");
                  setFormError(null);
                }}
                className={`h-8 px-3 rounded-full text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors duration-75 cursor-pointer whitespace-nowrap ${
                  paymentMode === "single"
                    ? "bg-black text-white shadow-sm"
                    : "text-neutral-600 hover:text-neutral-900"
                }`}
              >
                <User className="w-3 h-3" aria-hidden="true" />
                <span>Single Payer</span>
              </button>

              <button
                type="button"
                aria-pressed={paymentMode === "split"}
                onClick={switchToSplitMode}
                className={`h-8 px-3 rounded-full text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors duration-75 cursor-pointer whitespace-nowrap ${
                  paymentMode === "split"
                    ? "bg-black text-[#E0FE52] shadow-sm"
                    : "text-neutral-600 hover:text-neutral-900"
                }`}
              >
                <Split className="w-3 h-3" aria-hidden="true" />
                <span>Split Payment</span>
              </button>
            </div>
          </div>

          {paymentMode === "single" ? (
            <div className="min-w-0">
              <label
                htmlFor={`${uid}-paid-by`}
                className="block text-[11px] font-light text-neutral-600 mb-1"
              >
                Paid in Full By
              </label>
              <StyledSelect
                ref={paidByRef}
                id={`${uid}-paid-by`}
                name="paid_by"
                value={paidBy}
                aria-invalid={singlePayerInvalid ? "true" : "false"}
                onChange={(e) => {
                  setPaidBy(e.target.value);
                  if (formError) setFormError(null);
                }}
                required
                className="w-full h-10 py-0 pl-4 text-base sm:text-xs bg-white rounded-full border border-black/10 text-neutral-900 font-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F732]"
              >
                <option value="" disabled>
                  Select who paid...
                </option>
                {EXPENSE_PAYERS.map((payer) => (
                  <option key={payer} value={payer}>
                    {payer}
                  </option>
                ))}
              </StyledSelect>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-neutral-600">
                  {numericTotal > 0
                    ? `Split ${formatINR(numericTotal)} across payers:`
                    : "Enter how much each payer contributed:"}
                </span>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleEqualPartnerSplit}
                    className="h-7 px-2.5 rounded-full bg-white border border-black/10 text-[11px] font-medium text-neutral-800 hover:bg-neutral-100 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    50 / 50 Equal
                  </button>
                  {splitRows.length < EXPENSE_PAYERS.length && (
                    <button
                      type="button"
                      onClick={handleAddSplitRow}
                      className="h-7 px-2.5 rounded-full bg-white border border-black/10 text-[11px] font-medium text-neutral-800 hover:bg-black hover:text-white transition-colors inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" aria-hidden="true" />
                      <span>Add Payer</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                {splitRows.map((row, idx) => (
                  <div
                    key={idx}
                    className="flex flex-col sm:grid sm:grid-cols-12 gap-2 sm:items-center bg-white/85 rounded-2xl border border-black/10 p-2.5 sm:p-2"
                  >
                    <div
                      className={`flex items-center gap-2 min-w-0 ${
                        splitRows.length > 2 ? "sm:col-span-6" : "sm:col-span-6"
                      }`}
                    >
                      <StyledSelect
                        aria-label={`Payer for split row ${idx + 1}`}
                        value={row.payer}
                        onChange={(e) =>
                          handleSplitPayerChange(idx, e.target.value as ExpensePayer)
                        }
                        wrapperClassName="flex-1 min-w-0"
                        className="h-9 py-0 pl-3 text-base sm:text-xs bg-neutral-50 border-black/10 text-neutral-900 rounded-full"
                      >
                        {EXPENSE_PAYERS.map((payer) => (
                          <option key={payer} value={payer}>
                            {payer}
                          </option>
                        ))}
                      </StyledSelect>

                      {splitRows.length > 2 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveSplitRow(idx)}
                          aria-label={`Remove ${row.payer} split row on mobile`}
                          className="sm:hidden w-9 h-9 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    <div
                      className={`min-w-0 ${
                        splitRows.length > 2 ? "sm:col-span-5" : "sm:col-span-6"
                      }`}
                    >
                      <div className="relative">
                        <span
                          aria-hidden="true"
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-neutral-400 pointer-events-none"
                        >
                          ₹
                        </span>
                        <input
                          ref={(el) => {
                            splitAmountRefs.current[idx] = el;
                          }}
                          aria-label={`Amount paid by ${row.payer}`}
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min="0.01"
                          value={row.amount}
                          onChange={(e) => handleSplitAmountChange(idx, e.target.value)}
                          placeholder="0.00"
                          className="w-full h-9 pl-6 pr-3 text-base sm:text-xs font-semibold text-right bg-neutral-50 rounded-full border border-black/10 text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F732]"
                        />
                      </div>
                    </div>

                    {splitRows.length > 2 && (
                      <div className="hidden sm:flex sm:col-span-1 justify-end">
                        <button
                          type="button"
                          onClick={() => handleRemoveSplitRow(idx)}
                          aria-label={`Remove ${row.payer} split row`}
                          className="w-9 h-9 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Live Split Sum & Match Status */}
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-black/10 px-3 py-2 text-[11px]"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-neutral-600 min-w-0">
                  <span>
                    Split Sum:{" "}
                    <strong className="text-neutral-900 tabular-nums">
                      {formatINR(splitSum)}
                    </strong>
                  </span>
                  {numericTotal > 0 && (
                    <span className="text-neutral-400">• Target: {formatINR(numericTotal)}</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {numericTotal <= 0 && splitSum > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAmount(String(splitSum));
                        if (formError) setFormError(null);
                      }}
                      className="px-2.5 py-1 rounded-full bg-black text-[#E0FE52] font-medium hover:opacity-90 cursor-pointer"
                    >
                      Set Total = {formatINR(splitSum)}
                    </button>
                  ) : splitMatched ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Matched {formatINR(numericTotal)}</span>
                    </span>
                  ) : numericTotal > 0 && splitRemaining > 0.02 ? (
                    <>
                      <span className="font-semibold text-amber-700 tabular-nums">
                        Remaining {formatINR(splitRemaining)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const lastIdx = splitRows.length - 1;
                          const nextLast = round2(
                            (Number(splitRows[lastIdx].amount) || 0) + splitRemaining
                          );
                          setSplitRows((prev) =>
                            prev.map((row, rIdx) =>
                              rIdx === lastIdx ? { ...row, amount: String(nextLast) } : row
                            )
                          );
                          if (formError) setFormError(null);
                        }}
                        className="px-2.5 py-1 rounded-full bg-black text-white font-medium hover:bg-neutral-800 cursor-pointer"
                      >
                        Add to {splitRows[splitRows.length - 1]?.payer}
                      </button>
                    </>
                  ) : numericTotal > 0 && splitRemaining < -0.02 ? (
                    <span className="font-semibold text-rose-600 tabular-nums">
                      Over by {formatINR(Math.abs(splitRemaining))}
                    </span>
                  ) : (
                    <span className="text-neutral-500">Enter amounts</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </fieldset>

        <div className="min-w-0">
          <label
            htmlFor={`${uid}-payment-method`}
            className="block text-xs font-light text-neutral-600 mb-1.5"
          >
            Payment Method
          </label>
          <StyledSelect
            id={`${uid}-payment-method`}
            name="payment_method"
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            className="w-full h-10 py-0 pl-4 text-base sm:text-xs bg-white/75 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 font-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F732]"
          >
            {EXPENSE_PAYMENT_METHODS.map((pm) => (
              <option key={pm.value} value={pm.value}>
                {pm.label}
              </option>
            ))}
          </StyledSelect>
        </div>

        <div className="min-w-0">
          <label
            htmlFor={`${uid}-date`}
            className="block text-xs font-light text-neutral-600 mb-1.5"
          >
            Expense Date <span aria-hidden="true">*</span>
          </label>
          <input
            id={`${uid}-date`}
            name="expense_date"
            type="date"
            value={expenseDate}
            onChange={(e) => setExpenseDate(e.target.value)}
            required
            className="w-full h-10 px-4 text-base sm:text-xs bg-white/75 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F732]"
          />
        </div>

        <div className="sm:col-span-2 min-w-0">
          <label
            htmlFor={`${uid}-vendor`}
            className="block text-xs font-light text-neutral-600 mb-1.5"
          >
            Vendor / Supplier Name
          </label>
          <input
            id={`${uid}-vendor`}
            name="vendor"
            type="text"
            value={vendor}
            onChange={(e) => setVendor(e.target.value)}
            placeholder="Supplier or payee name (optional)"
            className="w-full h-10 px-4 text-base sm:text-xs bg-white/75 backdrop-blur-md rounded-full border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F732]"
          />
        </div>

        <div className="sm:col-span-2 min-w-0">
          <label
            htmlFor={`${uid}-description`}
            className="block text-xs font-light text-neutral-600 mb-1.5"
          >
            Expense Notes
          </label>
          <textarea
            id={`${uid}-description`}
            name="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="Optional purchase details, invoice number, or remarks..."
            className="w-full p-3.5 text-base sm:text-xs bg-white/75 backdrop-blur-md rounded-2xl border border-black/10 text-neutral-900 placeholder-neutral-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4F732]"
          />
        </div>

        <div className="sm:col-span-2 min-w-0">
          <label
            htmlFor={`${uid}-bill`}
            className="block text-xs font-light text-neutral-600 mb-1.5"
          >
            Expense Bill / Receipt (Optional — Image or PDF)
          </label>

          <input
            ref={fileInputRef}
            id={`${uid}-bill`}
            name="bill"
            type="file"
            accept="image/*,application/pdf,.pdf,.png,.jpg,.jpeg,.webp,.gif,.heic"
            onChange={handleFileChange}
            className="sr-only"
          />

          {activeBillName ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/80 border border-black/10 p-3">
              <div className="flex items-center gap-3 min-w-0">
                {activeImageSrc ? (
                  <img
                    src={activeImageSrc}
                    alt="Attached expense bill preview"
                    className="w-12 h-12 rounded-xl object-cover border border-black/10 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-rose-50 border border-rose-200/80 text-rose-600 flex items-center justify-center shrink-0">
                    {activeBillKind === "pdf" ? (
                      <FileText className="w-5 h-5" aria-hidden="true" />
                    ) : (
                      <ImageIcon className="w-5 h-5" aria-hidden="true" />
                    )}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xs font-medium text-neutral-900 truncate">{activeBillName}</p>
                  <p className="text-[11px] text-neutral-500">
                    {selectedFile
                      ? `${(selectedFile.size / 1024).toFixed(1)} KB · Ready to save`
                      : "Stored in Supabase expense-bills bucket"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-full bg-white border border-black/10 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50 transition-colors cursor-pointer"
                >
                  Replace
                </button>
                <button
                  type="button"
                  onClick={handleClearBill}
                  aria-label="Remove attached bill"
                  className="p-1.5 rounded-full bg-rose-50 text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full rounded-2xl border border-dashed border-black/20 bg-white/55 hover:bg-white/80 px-4 py-4 flex items-center justify-center gap-3 text-left transition-colors cursor-pointer"
            >
              <div className="w-9 h-9 rounded-full bg-white border border-black/10 flex items-center justify-center text-neutral-700 shrink-0">
                <Upload className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-neutral-800 flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5 text-neutral-500" aria-hidden="true" />
                  <span>Attach bill image or PDF</span>
                </p>
                <p className="text-[11px] text-neutral-500">
                  Optional · JPG, PNG, WEBP, GIF, HEIC or PDF (max 10 MB)
                </p>
              </div>
            </button>
          )}
        </div>
      </div>
    </>
  );

  const actionButtons = (
    <>
      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="px-5 h-10 sm:h-11 rounded-full border border-neutral-200 bg-white text-xs sm:text-sm font-normal text-neutral-700 hover:bg-neutral-50 transition-colors disabled:opacity-50 cursor-pointer"
        >
          Cancel
        </button>
      )}
      <button
        type="submit"
        disabled={submitting}
        className="px-6 sm:px-8 h-10 sm:h-11 rounded-full bg-black text-white text-xs sm:text-sm font-normal inline-flex items-center justify-center gap-2 hover:scale-[1.02] active:scale-[0.98] transition-all shadow-md disabled:opacity-50 cursor-pointer"
      >
        <Save className="w-4 h-4 text-[#E0FE52]" aria-hidden="true" />
        <span>
          {submitting
            ? "Saving..."
            : submitLabel || (mode === "edit" ? "Save Changes" : "Record Expense")}
        </span>
      </button>
    </>
  );

  if (containedInModal) {
    return (
      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 w-full" noValidate>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 space-y-5">
          {formBody}
        </div>
        <div className="px-5 sm:px-6 py-3.5 border-t border-black/5 bg-white/90 shrink-0 flex flex-row items-center justify-end gap-2.5">
          {actionButtons}
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      {formBody}
      <div className="pt-2 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
        {actionButtons}
      </div>
    </form>
  );
}
