"use client";

import React, { useEffect, useId, useRef } from "react";
import { Receipt, X } from "lucide-react";
import { ExpenseForm } from "@/components/expenses/ExpenseForm";
import type { ExpenseRecord } from "@/lib/expenses/expense-record";

interface ExpenseFormModalProps {
  open: boolean;
  mode: "create" | "edit";
  expense?: ExpenseRecord | null;
  onClose: () => void;
  onSuccess: (saved: ExpenseRecord) => void | Promise<void>;
}

/**
 * Reusable accessible dialog shell for creating or editing expenses (including split payments)
 * with sticky header & footer so actions stay pinned inside mobile and desktop viewports.
 */
export function ExpenseFormModal({
  open,
  mode,
  expense,
  onClose,
  onSuccess,
}: ExpenseFormModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && (mode === "create" || Boolean(expense))) {
      if (!dialog.open) {
        dialog.returnValue = "";
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.returnValue = "";
      dialog.close();
    }
  }, [open, mode, expense]);

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>, dialog: HTMLDialogElement) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = "";
        }
      }}
      onPointerDown={(e) => {
        if (dialogRef.current) {
          pressedOutsideRef.current = isOutsideDialog(e, dialogRef.current);
        }
      }}
      onPointerUp={(e) => {
        if (dialogRef.current && pressedOutsideRef.current && isOutsideDialog(e, dialogRef.current)) {
          onClose();
        }
        pressedOutsideRef.current = false;
      }}
      className="m-auto w-[calc(100vw-2rem)] max-w-2xl max-h-[90dvh] overflow-hidden overscroll-contain rounded-[28px] bg-white/95 backdrop-blur-2xl border border-black/10 p-0 text-neutral-900 shadow-2xl outline-none backdrop:bg-black/45 backdrop:backdrop-blur-sm"
    >
      {open && (mode === "create" || expense) && (
        <div className="flex flex-col max-h-[90dvh] w-full min-w-0">
          <div className="px-5 sm:px-6 pt-5 pb-3 border-b border-black/5 shrink-0 flex items-start justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-2xl bg-black text-[#E0FE52] flex items-center justify-center shrink-0">
                <Receipt className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 id={titleId} className="text-base sm:text-lg font-semibold text-neutral-900">
                  {mode === "edit" ? "Edit Expense" : "Add Business Expense"}
                </h2>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {mode === "edit"
                    ? "Update amount, single or split payers, method, or bill receipt"
                    : "Record an expense by one payer or split across Aryan, Yug & Business Bank"}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close expense modal"
              className="w-8 h-8 rounded-full hover:bg-neutral-100 flex items-center justify-center text-neutral-500 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <ExpenseForm
            key={mode === "edit" ? `edit-${expense?.id}` : "create-expense"}
            mode={mode}
            initialValues={mode === "edit" && expense ? expense : undefined}
            containedInModal
            onCancel={onClose}
            onSuccess={onSuccess}
          />
        </div>
      )}
    </dialog>
  );
}
