"use client";

import type { CustomerCategory } from "@/lib/customers/customer-category";
import { round2 } from "@/lib/calculations/money";
import type {
  LinePackagingMode,
  StockDeductionSource,
} from "@/lib/orders/order-packaging";
import {
  type CategoryVariantLike,
  computeStockAvailabilityBySource,
  resolveVariantPackagingType,
  supportsGeneralPackaging,
} from "@/lib/products/variant-category";
import { formatINR } from "@/lib/formatting/currency";
import { AlertTriangle, CheckCircle2, Package } from "lucide-react";

interface LineStockSourceSelectorProps {
  lineKey: string;
  variant: CategoryVariantLike | undefined;
  allVariants: CategoryVariantLike[];
  customerCategory: CustomerCategory;
  quantity: number;
  stockSource: StockDeductionSource;
  packagingMode: LinePackagingMode;
  linePackagingTotal: number | "";
  baseCostPrice: number;
  unitPrice: number;
  onChangeMode: (mode: LinePackagingMode) => void;
  onChangeLinePackagingTotal: (value: number | "") => void;
  onChangeSource: (next: StockDeductionSource) => void;
  extraMeta?: React.ReactNode;
}

export function LineStockSourceSelector({
  lineKey,
  variant,
  allVariants,
  customerCategory,
  quantity,
  stockSource,
  packagingMode,
  linePackagingTotal,
  baseCostPrice,
  unitPrice,
  onChangeMode,
  onChangeLinePackagingTotal,
  onChangeSource,
  extraMeta,
}: LineStockSourceSelectorProps) {
  if (!variant) return null;

  const qty = Math.max(0, Number(quantity) || 0);
  const avail = computeStockAvailabilityBySource(variant, allVariants);
  const pkgType = resolveVariantPackagingType(variant);
  const pkgWord = pkgType === "bottle" ? "Bottle" : "Pouch";
  const packLabel = variant.pack_size || variant.name || "Pack";
  const isLooseTierCustomer = supportsGeneralPackaging(customerCategory);
  const canUseBulk =
    !variant.is_combo &&
    avail.packLiters !== null &&
    avail.packLiters > 0 &&
    (avail.hasBulkTank || avail.isPouchVariant);

  const isBulkMode = !variant.is_combo && stockSource === "bulk";
  const neededLiters =
    avail.packLiters && avail.packLiters > 0
      ? Number((qty * avail.packLiters).toFixed(2))
      : 0;

  const isInsufficient = variant.is_combo
    ? qty > avail.readyMadeStock
    : isBulkMode
    ? qty > avail.convertibleFromBulk
    : qty > avail.readyMadeStock;

  const rawPkg =
    packagingMode === "loose" || !isLooseTierCustomer || !canUseBulk
      ? 0
      : Math.max(0, Number(linePackagingTotal) || 0);
  const pkgPerUnit = qty > 0 && rawPkg > 0 ? round2(rawPkg / qty) : 0;

  const displayCostPrice =
    isLooseTierCustomer && canUseBulk && packagingMode === "fresh_bulk"
      ? round2((Number(baseCostPrice) || 0) + pkgPerUnit)
      : round2(Number(baseCostPrice) || 0);
  const unitMargin = round2((Number(unitPrice) || 0) - displayCostPrice);

  let statusText: string;
  if (variant.is_combo) {
    statusText = isInsufficient
      ? `Stock warning: Qty (${qty}) exceeds ${avail.readyMadeStock} buildable combo(s).`
      : `${avail.readyMadeStock} combo(s) buildable from component batches`;
  } else if (!isLooseTierCustomer) {
    if (avail.supportsReadyMadeToggle) {
      if (stockSource === "ready_made") {
        statusText = isInsufficient
          ? `Only ${avail.readyMadeStock} ready-made ${pkgWord.toLowerCase()} units on hand (uncheck to draw from Bulk Tank).`
          : `Deducts from ready-made ${packLabel} ${pkgWord} stock (${avail.readyMadeStock} ready) • Bulk Tank untouched`;
      } else {
        statusText = isInsufficient
          ? `Bulk Tank has ${avail.bulkLiters} L (${avail.convertibleFromBulk} × ${packLabel}) — tick ready-made box (${avail.readyMadeStock} ready).`
          : `Deducts ${neededLiters} L from Bulk Tank (${avail.bulkLiters} L ready) • Ready-made ${pkgWord.toLowerCase()} untouched`;
      }
    } else if (isBulkMode) {
      statusText = isInsufficient
        ? `Bulk Tank has ${avail.bulkLiters} L (${avail.convertibleFromBulk} × ${packLabel}) — need ${neededLiters} L.`
        : `Deducts ${neededLiters} L from Bulk Tank (${avail.bulkLiters} L ready • ${avail.convertibleFromBulk} packs)`;
    } else {
      statusText = isInsufficient
        ? `Stock warning: Order qty (${qty}) exceeds available (${avail.readyMadeStock}).`
        : `${avail.readyMadeStock} units available in stock`;
    }
  } else if (canUseBulk) {
    if (packagingMode === "ready_made") {
      statusText = isInsufficient
        ? `Only ${avail.readyMadeStock} ready-made ${pkgWord.toLowerCase()} units on hand (switch to Fresh Pack or Loose to draw from Bulk Tank).`
        : `Deducts from ready-made ${packLabel} ${pkgWord} stock (${avail.readyMadeStock} ready) • Bulk Tank untouched`;
    } else if (packagingMode === "fresh_bulk") {
      statusText = isInsufficient
        ? `Fresh pack: Bulk Tank has ${avail.bulkLiters} L (${avail.convertibleFromBulk} × ${packLabel}) — need ${neededLiters} L.`
        : `Fresh pack / bottle: deducts ${neededLiters} L from Bulk Tank (${avail.bulkLiters} L ready) • Ready-made untouched`;
    } else {
      statusText = isInsufficient
        ? `Loose sale (No Packaging): Bulk Tank has ${avail.bulkLiters} L (${avail.convertibleFromBulk} × ${packLabel}) — need ${neededLiters} L.`
        : `Loose sale (No Packaging): deducts ${neededLiters} L from Bulk Tank (${avail.bulkLiters} L ready) • Ready-made untouched`;
    }
  } else {
    statusText = isInsufficient
      ? `Stock warning: Order qty (${qty}) exceeds available (${avail.readyMadeStock}).`
      : `${avail.readyMadeStock} units available in stock`;
  }

  const pkgInputId = `line-pkg-input-${lineKey}`;
  const radioName = `line-pkg-mode-${lineKey}`;

  const modeOptions: Array<{
    mode: LinePackagingMode;
    label: string;
  }> = [
    { mode: "loose", label: "No Packaging (Loose)" },
    ...(avail.supportsReadyMadeToggle
      ? [
          {
            mode: "ready_made" as const,
            label: `Ready-Made ${pkgWord} (${avail.readyMadeStock})`,
          },
        ]
      : []),
    { mode: "fresh_bulk", label: "Fresh Pack / Bottle" },
  ];

  const showRowPkgInput =
    isLooseTierCustomer &&
    canUseBulk &&
    (packagingMode === "ready_made" || packagingMode === "fresh_bulk");

  return (
    <div className="space-y-2.5 pt-1">
      {!isLooseTierCustomer && !variant.is_combo && avail.supportsReadyMadeToggle && (
        <label className="min-h-[44px] inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-white/85 border border-black/10 hover:border-black/25 transition-colors cursor-pointer select-none">
          <input
            type="checkbox"
            checked={stockSource === "ready_made"}
            onChange={(e) => onChangeSource(e.target.checked ? "ready_made" : "bulk")}
            className="w-4 h-4 rounded accent-black cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-black focus-visible:outline-offset-2"
          />
          <span className="text-xs font-medium text-neutral-900">
            Deduct from ready-made {packLabel} {pkgWord} stock ({avail.readyMadeStock} ready)
          </span>
        </label>
      )}

      {isLooseTierCustomer && canUseBulk && (
        <div className="space-y-2">
          <fieldset className="border-0 p-0 m-0">
            <legend className="sr-only">Packaging option for {packLabel}</legend>
            <div className="flex flex-wrap gap-2">
              {modeOptions.map((opt) => {
                const isSelected = packagingMode === opt.mode;
                return (
                  <label
                    key={opt.mode}
                    className={`min-h-[44px] inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium cursor-pointer select-none ${
                      isSelected
                        ? "bg-black text-white border-black shadow-sm"
                        : "bg-white/85 text-neutral-700 border-black/10 hover:border-black/30 hover:bg-white"
                    } focus-within:outline-2 focus-within:outline-black focus-within:outline-offset-2`}
                  >
                    <input
                      type="radio"
                      name={radioName}
                      value={opt.mode}
                      checked={isSelected}
                      onChange={() => onChangeMode(opt.mode)}
                      className="sr-only"
                    />
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isSelected ? "bg-white" : "bg-neutral-300"
                      }`}
                      aria-hidden="true"
                    />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {showRowPkgInput && (
            <div className="rounded-xl bg-white/85 border border-black/10 px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="flex items-center gap-2 min-w-0">
                <Package className="w-3.5 h-3.5 text-neutral-500 shrink-0" aria-hidden="true" />
                <label
                  htmlFor={pkgInputId}
                  className="text-xs font-medium text-neutral-800 whitespace-nowrap"
                >
                  Row Packaging Total (₹)
                </label>
              </div>
              <input
                id={pkgInputId}
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                placeholder="0"
                value={linePackagingTotal}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "") {
                    onChangeLinePackagingTotal("");
                    return;
                  }
                  const num = Number(raw);
                  onChangeLinePackagingTotal(
                    Number.isFinite(num) && num >= 0 ? num : 0
                  );
                }}
                className="w-28 sm:w-32 min-h-[40px] bg-white border border-black/15 rounded-lg px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:border-black transition-colors"
              />
              <span className="text-[11px] font-light text-neutral-600">
                {pkgPerUnit > 0 ? (
                  <>
                    <span className="font-medium text-neutral-900">
                      +{formatINR(pkgPerUnit)}/pack
                    </span>{" "}
                    folded into Unit Price →{" "}
                    <span className="font-medium text-neutral-900">
                      {formatINR(unitPrice)}
                    </span>{" "}
                    (bill shows Qty × Unit Price only)
                  </>
                ) : (
                  "Enter total pouch/bottle ₹ for this product row only (pass-through at ₹0 margin)"
                )}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="text-xs flex flex-wrap items-center justify-between gap-2">
        <span
          className={`text-[11px] font-light flex items-center gap-1.5 ${
            isInsufficient ? "text-amber-800" : "text-neutral-600"
          }`}
        >
          {isInsufficient ? (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          )}
          <span>{statusText}</span>
        </span>

        <div className="flex flex-wrap items-center gap-3">
          {extraMeta}
          {displayCostPrice > 0 && (
            <span className="text-[11px] font-light text-neutral-500">
              {packagingMode === "ready_made" && isLooseTierCustomer && canUseBulk
                ? `Ready Cost: ${formatINR(displayCostPrice)}/pack (pouch incl.)`
                : `Cost: ${formatINR(displayCostPrice)}/pack`}
              {packagingMode === "fresh_bulk" && pkgPerUnit > 0
                ? ` (incl. +${formatINR(pkgPerUnit)} pkg)`
                : ""}{" "}
              • Est. Margin:{" "}
              <span
                className={
                  unitMargin >= 0
                    ? "text-emerald-700 font-medium"
                    : "text-rose-600 font-medium"
                }
              >
                {formatINR(unitMargin)}/pack
              </span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
