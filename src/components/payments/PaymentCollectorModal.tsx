"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { CheckCircle2, Loader2, Split, Users, X } from "lucide-react";
import { toast } from "sonner";
import { StyledSelect } from "@/components/ui/StyledSelect";
import { formatINR } from "@/lib/formatting/currency";
import { PAYMENT_METHOD_OPTIONS, type PaymentMethod } from "@/lib/invoices/payment-settlement";
import {
  isValidPaymentCollector,
  PAYMENT_COLLECTORS,
  type PaymentCollector,
  type PaymentCollectorStatus,
} from "@/lib/payments/payment-collector";
import { round2 } from "@/lib/calculations/money";

export interface EditablePaymentTarget {
  id: string;
  customer_name: string;
  amount: number;
  payment_date: string;
  method: PaymentMethod;
  raw_reference: string | null;
  collected_by: PaymentCollectorStatus;
  notes: string;
  allocated_to?: string;
  order_number?: string | null;
}

interface SplitSliceRow {
  collected_by: PaymentCollector;
  amount: string;
  method: PaymentMethod;
}

interface PaymentCollectorModalProps {
  open: boolean;
  payment: EditablePaymentTarget | null;
  initialMode?: "assign" | "split";
  onClose: () => void;
  onSuccess: () => void | Promise<void>;
}

function PaymentCollectorModalBody({
  payment,
  initialMode,
  titleId,
  submitting,
  setSubmitting,
  onClose,
  onSuccess,
}: {
  payment: EditablePaymentTarget;
  initialMode: "assign" | "split";
  titleId: string;
  submitting: boolean;
  setSubmitting: (val: boolean) => void;
  onClose: () => void;
  onSuccess: () => void | Promise<void>;
}) {
  const collectorRef = useRef<HTMLSelectElement>(null);

  const [tab, setTab] = useState<"assign" | "split">(initialMode);
  const [collectedBy, setCollectedBy] = useState<string>(
    payment.collected_by === "Unassigned" ? "" : payment.collected_by
  );
  const [method, setMethod] = useState<PaymentMethod>(payment.method || "cash");
  const [paymentDate, setPaymentDate] = useState(payment.payment_date || "");
  const [reference, setReference] = useState(payment.raw_reference || "");
  const [error, setError] = useState<string | null>(null);
  const [slices, setSlices] = useState<SplitSliceRow[]>(() => {
    const firstAmt = round2(payment.amount / 2);
    const secondAmt = round2(payment.amount - firstAmt);
    return [
      {
        collected_by: payment.collected_by !== "Unassigned" ? payment.collected_by : "Aryan",
        amount: String(firstAmt),
        method: payment.method || "cash",
      },
      {
        collected_by: payment.collected_by === "Yug" ? "Aryan" : "Yug",
        amount: String(secondAmt),
        method: payment.method || "cash",
      },
    ];
  });

  const targetAmount = round2(payment.amount);
  const splitSum = round2(slices.reduce((sum, s) => sum + (Number(s.amount) || 0), 0));
  const splitDiff = round2(targetAmount - splitSum);

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    if (!isValidPaymentCollector(collectedBy)) {
      setError("Please select who collected this payment (Aryan, Yug, Business Bank, or Other).");
      collectorRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(payment.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          collected_by: collectedBy,
          method,
          payment_date: paymentDate || payment.payment_date,
          reference: reference.trim() || null,
          notes: payment.notes?.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || "Could not update payment collector.");
        return;
      }
      toast.success(`Payment assigned to ${collectedBy}`);
      onClose();
      await onSuccess();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update payment.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSplitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    if (slices.length < 2) {
      setError("Add at least 2 collector rows to split this payment.");
      return;
    }
    for (const s of slices) {
      const amt = Number(s.amount);
      if (!isValidPaymentCollector(s.collected_by)) {
        setError("Select a valid collector on every split row.");
        return;
      }
      if (!Number.isFinite(amt) || amt <= 0) {
        setError("Every split amount must be greater than ₹0.");
        return;
      }
    }
    if (Math.abs(splitSum - targetAmount) > 0.01) {
      setError(`Split total (${formatINR(splitSum)}) must equal ${formatINR(targetAmount)}.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(payment.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          split: slices.map((s) => ({
            collected_by: s.collected_by,
            amount: round2(Number(s.amount) || 0),
            method: s.method,
          })),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || "Could not split payment.");
        return;
      }
      toast.success(`Payment split across ${slices.length} entries!`);
      onClose();
      await onSuccess();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to split payment.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col max-h-[90dvh] w-full min-w-0">
      <div className="px-5 sm:px-6 pt-5 pb-3 border-b border-black/5 shrink-0">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-neutral-100 text-neutral-900 flex items-center justify-center shrink-0 border border-black/10">
              <Users className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-semibold tracking-tight text-neutral-900">
                Assign Payment Collector
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5 truncate">
                {payment.customer_name} • {formatINR(payment.amount)}
                {payment.order_number ? ` • ${payment.order_number}` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => !submitting && onClose()}
            aria-label="Close modal"
            className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-800 hover:bg-neutral-100 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="mt-4 grid grid-cols-2 gap-2 p-1 rounded-full bg-neutral-100 border border-black/5">
          <button
            type="button"
            onClick={() => {
              setTab("assign");
              setError(null);
            }}
            className={`h-9 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              tab === "assign"
                ? "bg-black text-white shadow-sm"
                : "text-neutral-600 hover:text-neutral-900"
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Single Collector</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("split");
              setError(null);
            }}
            className={`h-9 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              tab === "split"
                ? "bg-black text-white shadow-sm"
                : "text-neutral-600 hover:text-neutral-900"
            }`}
          >
            <Split className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Split Payment</span>
          </button>
        </div>
      </div>

      {tab === "assign" ? (
        <form onSubmit={handleAssignSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="edit-pay-collected-by"
              className="block text-xs font-medium text-neutral-700"
            >
              Collected By <span aria-hidden="true">*</span>
            </label>
            <StyledSelect
              ref={collectorRef}
              id="edit-pay-collected-by"
              value={collectedBy}
              onChange={(e) => {
                setCollectedBy(e.target.value);
                if (error) setError(null);
              }}
              required
              className="h-10 py-0 text-xs bg-white border-neutral-200 text-neutral-900"
            >
              <option value="" disabled>
                Select who collected payment...
              </option>
              {PAYMENT_COLLECTORS.map((person) => (
                <option key={person} value={person}>
                  {person}
                </option>
              ))}
            </StyledSelect>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="edit-pay-method"
                className="block text-xs font-medium text-neutral-700"
              >
                Method
              </label>
              <StyledSelect
                id="edit-pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="h-10 py-0 text-xs bg-white border-neutral-200 text-neutral-900"
              >
                {PAYMENT_METHOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </StyledSelect>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="edit-pay-date"
                className="block text-xs font-medium text-neutral-700"
              >
                Collection Date
              </label>
              <input
                id="edit-pay-date"
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                required
                className="w-full h-10 px-3.5 text-xs bg-white rounded-full border border-neutral-200 text-neutral-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D7FF00]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="edit-pay-ref"
              className="block text-xs font-medium text-neutral-700"
            >
              Reference / Note
            </label>
            <input
              id="edit-pay-ref"
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="UTR, cheque #, or cash memo"
              className="w-full h-10 px-3.5 text-xs bg-white rounded-full border border-neutral-200 text-neutral-900 placeholder-neutral-400"
            />
          </div>

          {error && (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}
          </div>

          <div className="px-5 sm:px-6 py-3.5 border-t border-black/5 bg-white/80 shrink-0 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => !submitting && onClose()}
              disabled={submitting}
              className="h-10 px-4 rounded-full bg-neutral-100 text-neutral-700 text-xs font-medium hover:bg-neutral-200 cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 h-10 px-5 rounded-full bg-black text-white text-xs font-semibold hover:bg-neutral-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D7FF00]" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#D7FF00]" />
              )}
              <span>{submitting ? "Saving..." : "Save Collector"}</span>
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSplitSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 space-y-4">
          <p className="text-[11px] text-neutral-600 leading-relaxed">
            Divide this <strong>{formatINR(targetAmount)}</strong> collection between partners so
            both totals stay accurate while the bill balance stays unchanged.
          </p>

          <div className="space-y-2.5">
            {slices.map((slice, idx) => (
              <div
                key={idx}
                className="p-3 rounded-2xl bg-neutral-50 border border-neutral-200/80 grid grid-cols-2 sm:grid-cols-12 gap-2 items-center"
              >
                <div className="col-span-1 sm:col-span-5 min-w-0">
                  <StyledSelect
                    aria-label={`Collector for split row ${idx + 1}`}
                    value={slice.collected_by}
                    onChange={(e) => {
                      const next = e.target.value as PaymentCollector;
                      setSlices((prev) =>
                        prev.map((row, rIdx) =>
                          rIdx === idx ? { ...row, collected_by: next } : row
                        )
                      );
                    }}
                    className="h-9 py-0 text-xs bg-white border-neutral-200"
                  >
                    {PAYMENT_COLLECTORS.map((person) => (
                      <option key={person} value={person}>
                        {person}
                      </option>
                    ))}
                  </StyledSelect>
                </div>

                <div className="col-span-1 sm:col-span-4 min-w-0">
                  <StyledSelect
                    aria-label={`Method for split row ${idx + 1}`}
                    value={slice.method}
                    onChange={(e) => {
                      const nextMethod = e.target.value as PaymentMethod;
                      setSlices((prev) =>
                        prev.map((row, rIdx) =>
                          rIdx === idx ? { ...row, method: nextMethod } : row
                        )
                      );
                    }}
                    className="h-9 py-0 text-xs bg-white border-neutral-200"
                  >
                    {PAYMENT_METHOD_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </StyledSelect>
                </div>

                <div className="col-span-2 sm:col-span-3 min-w-0">
                  <input
                    aria-label={`Amount for split row ${idx + 1}`}
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={slice.amount}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSlices((prev) => {
                        const copy = prev.map((row, rIdx) =>
                          rIdx === idx ? { ...row, amount: val } : row
                        );
                        if (copy.length === 2 && idx === 0) {
                          const rem = round2(targetAmount - (Number(val) || 0));
                          if (rem > 0) {
                            copy[1] = { ...copy[1], amount: String(rem) };
                          }
                        }
                        return copy;
                      });
                    }}
                    className="w-full h-9 px-2.5 text-xs font-semibold text-right bg-white rounded-full border border-neutral-200 text-neutral-900"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-neutral-100">
            <span className="text-neutral-600">Split Sum / Original:</span>
            <span
              className={`font-semibold ${
                Math.abs(splitDiff) <= 0.01 ? "text-emerald-700" : "text-rose-600"
              }`}
            >
              {formatINR(splitSum)} / {formatINR(targetAmount)}
            </span>
          </div>

          {error && (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}
          </div>

          <div className="px-5 sm:px-6 py-3.5 border-t border-black/5 bg-white/80 shrink-0 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => !submitting && onClose()}
              disabled={submitting}
              className="h-10 px-4 rounded-full bg-neutral-100 text-neutral-700 text-xs font-medium hover:bg-neutral-200 cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || Math.abs(splitDiff) > 0.01}
              className="inline-flex items-center gap-1.5 h-10 px-5 rounded-full bg-black text-white text-xs font-semibold hover:bg-neutral-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D7FF00]" />
              ) : (
                <Split className="w-3.5 h-3.5 text-[#D7FF00]" />
              )}
              <span>{submitting ? "Splitting..." : "Save Split"}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export function PaymentCollectorModal({
  open,
  payment,
  initialMode = "assign",
  onClose,
  onSuccess,
}: PaymentCollectorModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && payment) {
      if (!dialog.open) {
        dialog.returnValue = "";
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.returnValue = "";
      dialog.close();
    }
  }, [open, payment]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!submitting) onClose();
      }}
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = "";
        }
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && !submitting) {
          onClose();
        }
      }}
      className="m-auto w-[calc(100vw-2rem)] max-w-lg max-h-[90dvh] rounded-[28px] bg-white/95 backdrop-blur-2xl border border-black/10 p-0 text-neutral-900 shadow-2xl outline-none overflow-hidden overscroll-contain"
    >
      {payment && (
        <PaymentCollectorModalBody
          key={`${payment.id}-${initialMode}-${payment.collected_by}-${payment.amount}`}
          payment={payment}
          initialMode={initialMode}
          titleId={titleId}
          submitting={submitting}
          setSubmitting={setSubmitting}
          onClose={onClose}
          onSuccess={onSuccess}
        />
      )}
    </dialog>
  );
}
