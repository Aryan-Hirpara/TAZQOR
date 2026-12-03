"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { ArrowDownToLine, ArrowLeftRight, Building2, Loader2, PlusCircle, X } from "lucide-react";
import { toast } from "sonner";
import { formatINR } from "@/lib/formatting/currency";
import { toIstYMD } from "@/lib/formatting/dates";
import { StyledSelect } from "@/components/ui/StyledSelect";
import {
  type FundBalanceSnapshot,
  type FundPartner,
  type FundParty,
  type FundTransferType,
} from "@/lib/funds/fund-ledger";

export interface FundTransferPreset {
  transfer_type: FundTransferType;
  from_party: FundParty;
  to_party: FundParty;
  amount?: number;
  notes?: string;
}

interface FundTransferModalProps {
  open: boolean;
  preset: FundTransferPreset | null;
  balances: FundBalanceSnapshot;
  onClose: () => void;
  onSuccess: () => void | Promise<void>;
}

const ACTION_OPTIONS: Array<{
  type: FundTransferType;
  label: string;
  shortLabel: string;
  helper: string;
}> = [
  {
    type: "deposit_to_bank",
    label: "Deposit Cash to Bank",
    shortLabel: "Deposit Cash",
    helper: "Move customer cash collected by a partner into Business Bank",
  },
  {
    type: "fetch_from_bank",
    label: "Withdraw Cash for Expenses",
    shortLabel: "Expense Cash",
    helper: "Take funds from Business Bank to pay upcoming expenses",
  },
  {
    type: "partner_transfer",
    label: "Partner Expense Settlement",
    shortLabel: "Partner Pay",
    helper: "Record a direct payment between Aryan & Yug to settle 50/50 expenses",
  },
  {
    type: "capital_to_bank",
    label: "Add Capital to Bank",
    shortLabel: "Add Capital",
    helper: "Add opening balance or personal capital into Business Bank",
  },
];

function FundTransferModalBody({
  preset,
  balances,
  titleId,
  submitting,
  setSubmitting,
  onClose,
  onSuccess,
}: {
  preset: FundTransferPreset | null;
  balances: FundBalanceSnapshot;
  titleId: string;
  submitting: boolean;
  setSubmitting: (val: boolean) => void;
  onClose: () => void;
  onSuccess: () => void | Promise<void>;
}) {
  const initialType: FundTransferType = preset?.transfer_type || "deposit_to_bank";
  const initialPartner: FundPartner =
    initialType === "fetch_from_bank"
      ? preset?.to_party === "Yug"
        ? "Yug"
        : "Aryan"
      : preset?.from_party === "Yug"
      ? "Yug"
      : "Aryan";

  const [transferType, setTransferType] = useState<FundTransferType>(initialType);
  const [partner, setPartner] = useState<FundPartner>(initialPartner);
  const [capitalSource, setCapitalSource] = useState<"Aryan" | "Yug" | "Capital">(
    preset?.transfer_type === "capital_to_bank" &&
      (preset.from_party === "Aryan" || preset.from_party === "Yug" || preset.from_party === "Capital")
      ? preset.from_party
      : "Capital"
  );
  const [amount, setAmount] = useState<string>(
    preset?.amount && preset.amount > 0 ? preset.amount.toFixed(2) : ""
  );
  const [transferDate, setTransferDate] = useState<string>(() => toIstYMD());
  const [reference, setReference] = useState<string>("");
  const [notes, setNotes] = useState<string>(preset?.notes || "");
  const [error, setError] = useState<string | null>(null);

  const amountInputRef = useRef<HTMLInputElement>(null);

  const resolvedParties = (): { from_party: FundParty; to_party: FundParty } => {
    if (transferType === "deposit_to_bank") {
      return { from_party: partner, to_party: "Business Bank" };
    }
    if (transferType === "fetch_from_bank") {
      return { from_party: "Business Bank", to_party: partner };
    }
    if (transferType === "partner_transfer") {
      return {
        from_party: partner,
        to_party: partner === "Aryan" ? "Yug" : "Aryan",
      };
    }
    return { from_party: capitalSource, to_party: "Business Bank" };
  };

  const { from_party, to_party } = resolvedParties();

  const handleSelectAction = (nextType: FundTransferType) => {
    setTransferType(nextType);
    setError(null);
    if (nextType === "deposit_to_bank") {
      const undep = balances.partners[partner].undepositedCollectedCash;
      if (undep > 0) setAmount(undep.toFixed(2));
    } else if (nextType === "partner_transfer" && !balances.expenseEqualizer.isSettled) {
      if (balances.expenseEqualizer.fromPartner) {
        setPartner(balances.expenseEqualizer.fromPartner);
      }
      setAmount(balances.expenseEqualizer.transferAmount.toFixed(2));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError("Enter a valid positive amount.");
      amountInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/fund-transfers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transfer_type: transferType,
          from_party,
          to_party,
          amount: numericAmount,
          transfer_date: transferDate,
          reference: reference.trim() || null,
          notes: notes.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || "Failed to save fund transaction.");
      }

      toast.success(`${from_party} → ${to_party} (${formatINR(numericAmount)}) recorded.`);
      onClose();
      await onSuccess();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to save fund transaction.";
      setError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  const activeAction = ACTION_OPTIONS.find((a) => a.type === transferType) || ACTION_OPTIONS[0];
  const partnerUndeposited = balances.partners[partner].undepositedCollectedCash;
  const equalizer = balances.expenseEqualizer;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col max-h-[90dvh] w-full min-w-0">
      {/* Sticky Header */}
      <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-3 border-b border-black/5 shrink-0 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-neutral-900 text-[#E0FE52] flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 id={titleId} className="text-sm sm:text-base font-medium text-neutral-900">
              Record Bank / Fund Transaction
            </h3>
            <p className="text-[11px] font-light text-neutral-500">
              {activeAction.helper}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          aria-label="Close modal"
          className="w-8 h-8 rounded-full hover:bg-neutral-100 flex items-center justify-center text-neutral-500 cursor-pointer disabled:opacity-50 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Independently Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 space-y-3.5">
        {/* 4 Action Type Selector */}
        <div className="grid grid-cols-2 gap-1.5 p-1 bg-neutral-100 rounded-2xl">
          {ACTION_OPTIONS.map((opt) => {
            const active = opt.type === transferType;
            const Icon =
              opt.type === "deposit_to_bank"
                ? ArrowDownToLine
                : opt.type === "fetch_from_bank"
                ? Building2
                : opt.type === "partner_transfer"
                ? ArrowLeftRight
                : PlusCircle;
            return (
              <button
                key={opt.type}
                type="button"
                onClick={() => handleSelectAction(opt.type)}
                className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-[11px] sm:text-xs font-medium transition-all cursor-pointer min-w-0 ${
                  active
                    ? "bg-neutral-900 text-[#E0FE52]"
                    : "text-neutral-600 hover:text-neutral-900 hover:bg-white/70"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">{opt.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Account Selection by Action Type */}
        {transferType === "deposit_to_bank" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 min-w-0">
              <label htmlFor="fund-deposit-from" className="block text-xs font-medium text-neutral-700">
                Deposited By
              </label>
              <StyledSelect
                id="fund-deposit-from"
                value={partner}
                onChange={(e) => {
                  const next = e.target.value as FundPartner;
                  setPartner(next);
                  const nextUndep = balances.partners[next].undepositedCollectedCash;
                  if (nextUndep > 0) setAmount(nextUndep.toFixed(2));
                }}
                className="h-10 py-0 text-xs bg-white border-neutral-200 text-neutral-900"
              >
                <option value="Aryan">Aryan (Collected cash)</option>
                <option value="Yug">Yug (Collected cash)</option>
              </StyledSelect>
            </div>
            <div className="space-y-1.5 min-w-0">
              <span className="block text-xs font-medium text-neutral-700">To Account</span>
              <div className="h-10 px-3.5 rounded-xl bg-neutral-100 border border-neutral-200 text-neutral-900 text-xs font-medium flex items-center justify-between gap-2">
                <span className="truncate">Business Bank</span>
                <span className="text-[11px] font-light text-neutral-500 shrink-0">
                  Bal: {formatINR(balances.bank.balance)}
                </span>
              </div>
            </div>
          </div>
        )}

        {transferType === "fetch_from_bank" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 min-w-0">
              <span className="block text-xs font-medium text-neutral-700">From Account</span>
              <div className="h-10 px-3.5 rounded-xl bg-neutral-100 border border-neutral-200 text-neutral-900 text-xs font-medium flex items-center justify-between gap-2">
                <span className="truncate">Business Bank</span>
                <span className="text-[11px] font-light text-neutral-500 shrink-0">
                  Bal: {formatINR(balances.bank.balance)}
                </span>
              </div>
            </div>
            <div className="space-y-1.5 min-w-0">
              <label htmlFor="fund-fetch-to" className="block text-xs font-medium text-neutral-700">
                Taken By (For Expenses)
              </label>
              <StyledSelect
                id="fund-fetch-to"
                value={partner}
                onChange={(e) => setPartner(e.target.value as FundPartner)}
                className="h-10 py-0 text-xs bg-white border-neutral-200 text-neutral-900"
              >
                <option value="Aryan">Aryan</option>
                <option value="Yug">Yug</option>
              </StyledSelect>
            </div>
          </div>
        )}

        {transferType === "partner_transfer" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 min-w-0">
              <label htmlFor="fund-partner-from" className="block text-xs font-medium text-neutral-700">
                Who Pays (From)
              </label>
              <StyledSelect
                id="fund-partner-from"
                value={partner}
                onChange={(e) => setPartner(e.target.value as FundPartner)}
                className="h-10 py-0 text-xs bg-white border-neutral-200 text-neutral-900"
              >
                <option value="Aryan">Aryan</option>
                <option value="Yug">Yug</option>
              </StyledSelect>
            </div>
            <div className="space-y-1.5 min-w-0">
              <span className="block text-xs font-medium text-neutral-700">Receives (To)</span>
              <div className="h-10 px-3.5 rounded-xl bg-neutral-100 border border-neutral-200 text-neutral-900 text-xs font-medium flex items-center">
                {to_party}
              </div>
            </div>
          </div>
        )}

        {transferType === "capital_to_bank" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 min-w-0">
              <label htmlFor="fund-capital-from" className="block text-xs font-medium text-neutral-700">
                Capital Source
              </label>
              <StyledSelect
                id="fund-capital-from"
                value={capitalSource}
                onChange={(e) => setCapitalSource(e.target.value as "Aryan" | "Yug" | "Capital")}
                className="h-10 py-0 text-xs bg-white border-neutral-200 text-neutral-900"
              >
                <option value="Capital">Shared Partner Capital</option>
                <option value="Aryan">Aryan (Personal Capital)</option>
                <option value="Yug">Yug (Personal Capital)</option>
              </StyledSelect>
            </div>
            <div className="space-y-1.5 min-w-0">
              <span className="block text-xs font-medium text-neutral-700">To Account</span>
              <div className="h-10 px-3.5 rounded-xl bg-neutral-100 border border-neutral-200 text-neutral-900 text-xs font-medium flex items-center justify-between gap-2">
                <span className="truncate">Business Bank</span>
                <span className="text-[11px] font-light text-neutral-500 shrink-0">
                  Bal: {formatINR(balances.bank.balance)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Quick-Fill Helper Banner */}
        {transferType === "deposit_to_bank" && partnerUndeposited > 0 && (
          <div className="rounded-xl bg-neutral-50 border border-neutral-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-neutral-600">
              Pending cash with {partner}:{" "}
              <strong className="text-neutral-900">{formatINR(partnerUndeposited)}</strong>
            </span>
            <button
              type="button"
              onClick={() => setAmount(partnerUndeposited.toFixed(2))}
              className="px-2.5 py-1 rounded-full bg-black text-white font-medium hover:bg-neutral-800 cursor-pointer shrink-0"
            >
              Fill {formatINR(partnerUndeposited)}
            </button>
          </div>
        )}

        {transferType === "partner_transfer" && !equalizer.isSettled && equalizer.fromPartner && (
          <div className="rounded-xl bg-amber-50/90 border border-amber-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-amber-900">
              50/50 expense balance: <strong>{equalizer.fromPartner}</strong> owes{" "}
              <strong>{equalizer.toPartner}</strong>{" "}
              <strong>{formatINR(equalizer.transferAmount)}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                if (equalizer.fromPartner) setPartner(equalizer.fromPartner);
                setAmount(equalizer.transferAmount.toFixed(2));
                if (!notes.trim()) setNotes("50/50 expense settlement");
              }}
              className="px-2.5 py-1 rounded-full bg-black text-white font-medium hover:bg-neutral-800 cursor-pointer shrink-0"
            >
              Fill {formatINR(equalizer.transferAmount)}
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5 min-w-0">
            <label htmlFor="fund-transfer-amount" className="block text-xs font-medium text-neutral-700">
              Amount (₹) <span aria-hidden="true">*</span>
            </label>
            <input
              ref={amountInputRef}
              id="fund-transfer-amount"
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                if (error) setError(null);
              }}
              placeholder="0.00"
              required
              className="w-full min-w-0 h-10 px-3.5 text-base sm:text-xs bg-white rounded-xl border border-neutral-200 text-neutral-900 font-semibold focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
            />
          </div>

          <div className="space-y-1.5 min-w-0">
            <label htmlFor="fund-transfer-date" className="block text-xs font-medium text-neutral-700">
              Transaction Date <span aria-hidden="true">*</span>
            </label>
            <input
              id="fund-transfer-date"
              type="date"
              value={transferDate}
              onChange={(e) => setTransferDate(e.target.value)}
              required
              className="w-full min-w-0 h-10 px-3.5 text-base sm:text-xs bg-white rounded-xl border border-neutral-200 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5 min-w-0">
            <label htmlFor="fund-transfer-ref" className="block text-xs font-medium text-neutral-700">
              Mode / Ref (optional)
            </label>
            <input
              id="fund-transfer-ref"
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g. Cash deposit / UPI Ref"
              maxLength={120}
              className="w-full min-w-0 h-10 px-3.5 text-base sm:text-xs bg-white rounded-xl border border-neutral-200 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
            />
          </div>

          <div className="space-y-1.5 min-w-0">
            <label htmlFor="fund-transfer-notes" className="block text-xs font-medium text-neutral-700">
              Notes (optional)
            </label>
            <input
              id="fund-transfer-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Nov cash deposit / 50-50 settle"
              maxLength={500}
              className="w-full min-w-0 h-10 px-3.5 text-base sm:text-xs bg-white rounded-xl border border-neutral-200 text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#D7FF00]"
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
            {error}
          </p>
        )}
      </div>

      {/* Sticky Footer — Always Contained Inside Dialog */}
      <div className="px-4 sm:px-6 py-3.5 border-t border-black/5 bg-white/80 shrink-0 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="px-4 h-10 rounded-full text-xs font-medium text-neutral-700 bg-neutral-100 hover:bg-neutral-200 transition-all cursor-pointer disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-1.5 px-5 h-10 rounded-full text-xs font-medium bg-black text-white hover:bg-neutral-800 transition-all cursor-pointer disabled:opacity-50"
        >
          {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          <span>{submitting ? "Saving..." : "Save Entry"}</span>
        </button>
      </div>
    </form>
  );
}

export function FundTransferModal({
  open,
  preset,
  balances,
  onClose,
  onSuccess,
}: FundTransferModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        dialog.returnValue = "";
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.returnValue = "";
      dialog.close();
    }
  }, [open]);

  const modalKey = `${open ? "open" : "closed"}-${preset?.transfer_type || "default"}-${preset?.from_party || ""}-${preset?.to_party || ""}-${preset?.amount ?? ""}`;

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!submitting) onClose();
      }}
      onClick={(e) => {
        if (e.target !== dialogRef.current || submitting) return;
        const rect = dialogRef.current.getBoundingClientRect();
        const inside =
          rect.top <= e.clientY &&
          e.clientY <= rect.top + rect.height &&
          rect.left <= e.clientX &&
          e.clientX <= rect.left + rect.width;
        if (!inside) onClose();
      }}
      className="m-auto w-[calc(100vw-2rem)] max-w-lg max-h-[90dvh] rounded-[28px] bg-white/95 backdrop-blur-2xl border border-black/10 p-0 text-neutral-900 shadow-[0_24px_60px_rgba(0,0,0,0.18)] outline-none overflow-hidden overscroll-contain backdrop:bg-black/45 backdrop:backdrop-blur-sm"
    >
      {open && (
        <FundTransferModalBody
          key={modalKey}
          preset={preset}
          balances={balances}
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
