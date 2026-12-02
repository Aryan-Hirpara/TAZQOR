import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import { extractBatchPrefix } from "@/lib/identifiers/codes";

type RouteDb = Extract<
  Awaited<ReturnType<typeof getAuthenticatedRouteDb>>,
  { ok: true }
>["db"];

export function getIstTodayIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export interface ReconcileVariantStockResult {
  ok: true;
  previousStock: number;
  currentStock: number;
  changed: boolean;
}

export interface ReconcileVariantStockError {
  ok: false;
  error: string;
  status: number;
}

/**
 * Sets a variant's on-hand stock balance to `targetStock` by recording audited
 * `batches` + `stock_movements` entries (`opening_stock` / `adjustment_in` / `adjustment_out`).
 */
export async function reconcileVariantStockLevel(params: {
  db: RouteDb;
  businessId: string;
  variantId: string;
  variantSku?: string | null;
  productName?: string | null;
  packSize?: string | null;
  unitCost?: number | null;
  targetStock: number;
  increaseNote?: string;
  openingNote?: string;
  decreaseReason?: string;
}): Promise<ReconcileVariantStockResult | ReconcileVariantStockError> {
  const targetStock = Math.round(Math.max(0, Number(params.targetStock) || 0) * 1000) / 1000;

  const [{ data: stockRows, error: sohErr }, { data: existingBatches }] = await Promise.all([
    params.db
      .from("v_stock_on_hand")
      .select("batch_id, quantity_on_hand")
      .eq("business_id", params.businessId)
      .eq("product_variant_id", params.variantId),
    params.db
      .from("batches")
      .select("id")
      .eq("business_id", params.businessId)
      .eq("product_variant_id", params.variantId)
      .limit(1),
  ]);

  if (sohErr) {
    return { ok: false, error: sohErr.message, status: 400 };
  }

  const currentTotal = (stockRows || []).reduce(
    (sum, row: any) => sum + (Number(row.quantity_on_hand) || 0),
    0
  );
  const delta = Math.round((targetStock - currentTotal) * 1000) / 1000;

  if (Math.abs(delta) < 0.001) {
    return {
      ok: true,
      previousStock: currentTotal,
      currentStock: currentTotal,
      changed: false,
    };
  }

  if (delta > 0) {
    const mfgDateStr = getIstTodayIso();
    const expiry = new Date(Date.now() + 730 * 86400000);
    const expiryDateStr = expiry.toISOString().split("T")[0];
    const batchPrefix = extractBatchPrefix({
      variantSku: params.variantSku,
      productName: params.productName,
      packSize: params.packSize,
    });

    const { data: allocatedBatch, error: seqErr } = await params.db.rpc("next_batch_number", {
      p_business_id: params.businessId,
      p_variant_id: params.variantId,
      p_prefix: batchPrefix,
      p_batch_date: mfgDateStr,
    });

    if (seqErr || !allocatedBatch) {
      return {
        ok: false,
        error: seqErr?.message || "Failed to allocate sequential batch number.",
        status: 500,
      };
    }

    const isOpening = currentTotal === 0 && (!existingBatches || existingBatches.length === 0);
    const unitCost = Math.max(0, Number(params.unitCost) || 0);

    const { data: createdBatch, error: batchErr } = await params.db
      .from("batches")
      .insert({
        business_id: params.businessId,
        product_variant_id: params.variantId,
        batch_number: String(allocatedBatch),
        manufacturing_date: mfgDateStr,
        expiry_date: expiryDateStr,
        quantity_received: delta,
        cost_per_unit: unitCost,
        notes: isOpening
          ? params.openingNote || "Opening stock recorded on product creation"
          : params.increaseNote || "Stock increase recorded from product editor",
      })
      .select("id")
      .single();

    if (batchErr || !createdBatch) {
      return {
        ok: false,
        error: batchErr?.message || "Failed to create stock batch.",
        status: 400,
      };
    }

    const { error: movErr } = await params.db.from("stock_movements").insert({
      business_id: params.businessId,
      product_variant_id: params.variantId,
      batch_id: createdBatch.id,
      movement_type: isOpening ? "opening_stock" : "adjustment_in",
      quantity: delta,
      reason: isOpening
        ? "Opening stock balance"
        : params.increaseNote || "Manual stock increase from product editor",
    });

    if (movErr) {
      return { ok: false, error: movErr.message, status: 400 };
    }

    return {
      ok: true,
      previousStock: currentTotal,
      currentStock: targetStock,
      changed: true,
    };
  }

  let remainingToDeduct = Math.abs(delta);
  const positiveRows = (stockRows || []).filter(
    (r: any) => (Number(r.quantity_on_hand) || 0) > 0
  );

  for (const row of positiveRows) {
    if (remainingToDeduct <= 0) break;
    const avail = Number(row.quantity_on_hand) || 0;
    const take = Math.min(remainingToDeduct, avail);
    const { error: outErr } = await params.db.from("stock_movements").insert({
      business_id: params.businessId,
      product_variant_id: params.variantId,
      batch_id: row.batch_id || null,
      movement_type: "adjustment_out",
      quantity: take,
      reason: params.decreaseReason || "Manual stock adjustment from product editor",
    });

    if (outErr) {
      return { ok: false, error: outErr.message, status: 400 };
    }
    remainingToDeduct = Math.round((remainingToDeduct - take) * 1000) / 1000;
  }

  return {
    ok: true,
    previousStock: currentTotal,
    currentStock: targetStock,
    changed: true,
  };
}
