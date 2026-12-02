"use client";

import type { CustomerCategory } from "@/lib/customers/customer-category";
import type { StockDeductionSource } from "@/lib/orders/order-packaging";
import {
  type CategoryVariantLike,
  computeStockAvailabilityBySource,
  resolveVariantPackagingType,
  supportsGeneralPackaging,
} from "@/lib/products/variant-category";
import { formatINR } from "@/lib/formatting/currency";
import { AlertTriangle, CheckCircle2 } from "lucide-react";

interface LineStockSourceSelectorProps {
  variant: CategoryVariantLike | undefined;
  allVariants: CategoryVariantLike[];
  customerCategory: CustomerCategory;
  takePackaging: boolean;
  quantity: number;
  stockSource: StockDeductionSource;
  costPrice: number;
  unitPrice: number;
  onChangeSource: (next: StockDeductionSource) => void;
  extraMeta?: React.ReactNode;
}

export function LineStockSourceSelector({
  variant,
  allVariants,
  customerCategory,
  takePackaging,
  quantity,
  stockSource,
  costPrice,
  unitPrice,
  onChangeSource,
  extraMeta,
}: LineStockSourceSelectorProps) {
  if (!variant) return null;

  const qty = Math.max(0, Number(quantity) || 0);
  const avail = computeStockAvailabilityBySource(variant, allVariants);
  const pkgType = resolveVariantPackagingType(variant);
  const pkgWord = pkgType === "bottle" ? "Bottle" : "Pouch";
  const packLabel = variant.pack_size || variant.name || "Pack";
  const showCheckbox =
    !variant.is_combo &&
    avail.supportsReadyMadeToggle &&
    (!supportsGeneralPackaging(customerCategory) || takePackaging);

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

  const unitMargin = (Number(unitPrice) || 0) - (Number(costPrice) || 0);

  let statusText: string;
  if (variant.is_combo) {
    statusText = isInsufficient
      ? `Stock warning: Qty (${qty}) exceeds ${avail.readyMadeStock} buildable combo(s).`
      : `${avail.readyMadeStock} combo(s) buildable from component batches`;
  } else if (showCheckbox) {
    if (stockSource === "ready_made") {
      statusText = isInsufficient
        ? `Only ${avail.readyMadeStock} ready-made ${pkgWord.toLowerCase()} units on hand (need ${qty}, or uncheck to draw from Bulk Tank).`
        : `Deducts from ready-made ${packLabel} ${pkgWord} stock (${avail.readyMadeStock} ready) • Bulk Tank untouched`;
    } else {
      statusText = isInsufficient
        ? `Custom packaging: Bulk Tank has ${avail.bulkLiters} L (${avail.convertibleFromBulk} × ${packLabel}) — tick ready-made box (${avail.readyMadeStock} ready) or add bulk liquid.`
        : `Custom packaging: deducts ${neededLiters} L from Bulk Tank (${avail.bulkLiters} L ready) • Ready-made ${pkgWord.toLowerCase()} untouched`;
    }
  } else if (isBulkMode) {
    if (supportsGeneralPackaging(customerCategory) && !takePackaging && avail.readyMadeStock > 0) {
      statusText = isInsufficient
        ? `Loose sale (No Packaging): Bulk Tank has ${avail.bulkLiters} L (${avail.convertibleFromBulk} × ${packLabel}) • Ready-made packs untouched.`
        : `Loose sale (No Packaging): deducts ${neededLiters} L from Bulk Tank (${avail.bulkLiters} L ready) • Ready-made packs untouched`;
    } else {
      statusText = isInsufficient
        ? `Bulk Tank has ${avail.bulkLiters} L (${avail.convertibleFromBulk} × ${packLabel}) — need ${neededLiters} L.`
        : `Deducts ${neededLiters} L from Bulk Tank (${avail.bulkLiters} L ready • ${avail.convertibleFromBulk} packs)`;
    }
  } else {
    statusText = isInsufficient
      ? `Stock warning: Order qty (${qty}) exceeds available (${avail.readyMadeStock}).`
      : `${avail.readyMadeStock} units available in stock`;
  }

  return (
    <div className="space-y-2 pt-1">
      {showCheckbox && (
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
          {costPrice > 0 && (
            <span className="text-[11px] font-light text-neutral-500">
              Cost: {formatINR(costPrice)}/pack • Est. Margin:{" "}
              <span
                className={
                  unitMargin >= 0 ? "text-emerald-700 font-medium" : "text-rose-600 font-medium"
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
