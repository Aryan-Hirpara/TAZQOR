import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import { extractBatchPrefix } from "@/lib/identifiers/codes";

function getIstTodayIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const businessId = auth.session.businessId;
    const body = await request.json();

    const sourceVariantId =
      typeof body?.source_variant_id === "string"
        ? body.source_variant_id.trim()
        : "";
    const targetVariantId =
      typeof body?.target_variant_id === "string"
        ? body.target_variant_id.trim()
        : "";
    let sourceBatchId =
      typeof body?.source_batch_id === "string"
        ? body.source_batch_id.trim()
        : null;

    const quantityToPack = Number(body?.quantity_to_pack);
    const unitsConsumedPerPack =
      body?.units_consumed_per_pack !== undefined &&
      Number(body.units_consumed_per_pack) > 0
        ? Number(body.units_consumed_per_pack)
        : 1;

    const packagingCostPerUnit =
      body?.packaging_cost_per_unit !== undefined
        ? Number(body.packaging_cost_per_unit) || 0
        : 0;

    const notes = typeof body?.notes === "string" ? body.notes.trim() : "";

    if (!sourceVariantId || !targetVariantId) {
      return NextResponse.json(
        { success: false, error: "Source bulk variant and target package variant are required." },
        { status: 400 }
      );
    }

    if (!quantityToPack || quantityToPack <= 0) {
      return NextResponse.json(
        { success: false, error: "Quantity to pack must be greater than zero." },
        { status: 400 }
      );
    }

    const totalBulkNeeded = quantityToPack * unitsConsumedPerPack;

    // 1. Fetch Source Variant and Target Variant
    const [{ data: sourceVariant, error: svErr }, { data: targetVariant, error: tvErr }] =
      await Promise.all([
        auth.db
          .from("product_variants")
          .select("id, name, sku, pack_size, cost_price, products(name)")
          .eq("id", sourceVariantId)
          .eq("business_id", businessId)
          .single(),
        auth.db
          .from("product_variants")
          .select("id, name, sku, pack_size, cost_price, products(name)")
          .eq("id", targetVariantId)
          .eq("business_id", businessId)
          .single(),
      ]);

    if (svErr || !sourceVariant) {
      return NextResponse.json(
        { success: false, error: "Source bulk variant not found." },
        { status: 404 }
      );
    }

    if (tvErr || !targetVariant) {
      return NextResponse.json(
        { success: false, error: "Target package variant not found." },
        { status: 404 }
      );
    }

    // 2. Determine source batch if not explicitly specified
    if (!sourceBatchId) {
      // Find oldest batch with available stock
      const { data: availBatches } = await auth.db
        .from("v_stock_on_hand")
        .select("batch_id, quantity_on_hand, batches!inner(id, batch_number, expiry_date, cost_per_unit)")
        .eq("business_id", businessId)
        .eq("product_variant_id", sourceVariantId)
        .gt("quantity_on_hand", 0)
        .order("quantity_on_hand", { ascending: false });

      if (!availBatches || availBatches.length === 0) {
        return NextResponse.json(
          {
            success: false,
            error: `No stock available in bulk variant "${sourceVariant.name}".`,
          },
          { status: 400 }
        );
      }

      // Check if enough total stock
      const totalAvailable = availBatches.reduce(
        (sum, b) => sum + Number(b.quantity_on_hand || 0),
        0
      );
      if (totalAvailable < totalBulkNeeded) {
        return NextResponse.json(
          {
            success: false,
            error: `Insufficient bulk stock. Required: ${totalBulkNeeded}, Available: ${totalAvailable}`,
          },
          { status: 400 }
        );
      }

      // Pick the batch that has enough, or the one with largest stock
      const sufficientBatch = availBatches.find(
        (b) => Number(b.quantity_on_hand) >= totalBulkNeeded
      );
      sourceBatchId = sufficientBatch ? sufficientBatch.batch_id : availBatches[0].batch_id;
    }

    // Check specific source batch available stock
    const { data: stockRow } = await auth.db
      .from("v_stock_on_hand")
      .select("quantity_on_hand")
      .eq("business_id", businessId)
      .eq("product_variant_id", sourceVariantId)
      .eq("batch_id", sourceBatchId)
      .maybeSingle();

    const onHand = Number(stockRow?.quantity_on_hand || 0);
    if (onHand < totalBulkNeeded) {
      return NextResponse.json(
        {
          success: false,
          error: `Selected source batch has only ${onHand} units available, but ${totalBulkNeeded} is needed.`,
        },
        { status: 400 }
      );
    }

    // Fetch batch details
    const { data: sourceBatch } = await auth.db
      .from("batches")
      .select("id, batch_number, cost_per_unit")
      .eq("id", sourceBatchId)
      .single();

    const sourceBatchNumber = sourceBatch?.batch_number || "Bulk Batch";
    const sourceUnitCost = Number(sourceBatch?.cost_per_unit) || Number(sourceVariant.cost_price) || 0;

    // 3. Deduct totalBulkNeeded from Source Batch
    const { error: deductErr } = await auth.db.rpc("adjust_stock", {
      p_business_id: businessId,
      p_product_variant_id: sourceVariantId,
      p_batch_id: sourceBatchId,
      p_movement_type: "adjustment_out",
      p_quantity: totalBulkNeeded,
      p_reason: `Packaged into ${quantityToPack}x ${targetVariant.name || targetVariant.pack_size}`,
      p_actor_id: auth.session.userId || null,
    });

    if (deductErr) {
      return NextResponse.json(
        { success: false, error: `Failed to deduct bulk stock: ${deductErr.message}` },
        { status: 500 }
      );
    }

    // 4. Calculate cost per unit for target package
    // (Source cost per kg * kg per pack) + packaging material cost
    const targetUnitCost =
      (sourceUnitCost * unitsConsumedPerPack) + packagingCostPerUnit;

    const mfgDateStr = getIstTodayIso();
    const expiry = new Date(Date.now() + 730 * 86400000);
    const expiryDateStr = expiry.toISOString().split("T")[0];

    const prodRel = Array.isArray((targetVariant as any).products)
      ? (targetVariant as any).products[0]
      : (targetVariant as any).products;

    const prefix = extractBatchPrefix({
      variantSku: targetVariant.sku,
      productName: prodRel?.name,
      packSize: targetVariant.pack_size,
    });

    const { data: targetBatchNumber, error: seqErr } = await auth.db.rpc(
      "next_batch_number",
      {
        p_business_id: businessId,
        p_variant_id: targetVariant.id,
        p_prefix: prefix,
        p_batch_date: mfgDateStr,
      }
    );

    if (seqErr || !targetBatchNumber) {
      // Revert deduction
      await auth.db.rpc("adjust_stock", {
        p_business_id: businessId,
        p_product_variant_id: sourceVariantId,
        p_batch_id: sourceBatchId,
        p_movement_type: "adjustment_in",
        p_quantity: totalBulkNeeded,
        p_reason: "Reversal: Failed to allocate target batch",
      });
      return NextResponse.json(
        { success: false, error: "Failed to generate target batch number." },
        { status: 500 }
      );
    }

    // 5. Create new batch for Target Variant
    const { data: newBatch, error: batchErr } = await auth.db
      .from("batches")
      .insert({
        business_id: businessId,
        product_variant_id: targetVariant.id,
        batch_number: String(targetBatchNumber),
        manufacturing_date: mfgDateStr,
        expiry_date: expiryDateStr,
        quantity_received: quantityToPack,
        cost_per_unit: Number(targetUnitCost.toFixed(2)),
        notes: notes || `Packed from ${sourceVariant.name} (Batch ${sourceBatchNumber})`,
      })
      .select()
      .single();

    if (batchErr || !newBatch) {
      // Revert deduction
      await auth.db.rpc("adjust_stock", {
        p_business_id: businessId,
        p_product_variant_id: sourceVariantId,
        p_batch_id: sourceBatchId,
        p_movement_type: "adjustment_in",
        p_quantity: totalBulkNeeded,
        p_reason: "Reversal: Target batch creation failed",
      });
      return NextResponse.json(
        { success: false, error: batchErr?.message || "Failed to create target batch." },
        { status: 500 }
      );
    }

    // 6. Log addition stock movement on target batch
    const { error: addMovErr } = await auth.db.from("stock_movements").insert({
      business_id: businessId,
      product_variant_id: targetVariant.id,
      batch_id: newBatch.id,
      movement_type: "adjustment_in",
      quantity: quantityToPack,
      reason: `Packed from Bulk (${sourceBatchNumber})`,
      notes: notes || null,
      actor_id: auth.session.userId || null,
    });

    if (addMovErr) {
      return NextResponse.json(
        {
          success: false,
          error: `Stock addition movement logging failed: ${addMovErr.message}`,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `Successfully packed ${quantityToPack} units into Batch ${targetBatchNumber}. Deducted ${totalBulkNeeded} from bulk.`,
      batch: newBatch,
      bulkDeducted: totalBulkNeeded,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to pack stock" },
      { status: 500 }
    );
  }
}
