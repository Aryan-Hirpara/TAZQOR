import {
  expandComboStockDeductions,
  parseComboRecipe,
} from "@/lib/products/combo-pack";
import {
  allocateOrderDeliveryStock,
  attachStockSourcePreferences,
  buildAllocationMetaMaps,
  type AllocationDbVariantRow,
} from "@/lib/orders/order-stock-allocation";
import {
  formatDocumentNotes,
  resolveLinePackagingTotal,
  resolveLineStockSource,
  resolveShiftedDueDate,
  type StockDeductionSource,
} from "@/lib/orders/order-packaging";

export interface SyncOrderItemRow {
  id: string;
  product_variant_id: string;
  quantity: number;
  unit_price: number;
  discount_percent: number;
}

export interface RecoverableStockMovementRow {
  batch_id: string | null;
  quantity: number | string | null;
}

/**
 * Computes FEFO/source-aware stock movements for order delivery or re-allocation
 * without mutating database state until allocation succeeds.
 */
export async function allocateStockForOrderItems(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  businessId: string;
  orderId: string;
  orderItems: SyncOrderItemRow[];
  stockSources: Record<string, StockDeductionSource>;
  extraRecoverableMovements?: RecoverableStockMovementRow[];
}): Promise<
  | {
      ok: true;
      movements: Array<{
        lineIndex: number;
        sourceItemId: string;
        targetVariantId: string;
        actualVariantId: string;
        batchId: string;
        quantity: number;
        isComboComponent: boolean;
        sourceKind: "direct" | "sibling_pack" | "bulk_liquid" | "combo_component";
      }>;
      variantsMeta: AllocationDbVariantRow[];
    }
  | { ok: false; error: string }
> {
  const {
    db,
    businessId,
    orderItems,
    stockSources,
    extraRecoverableMovements = [],
  } = params;

  const variantIds = Array.from(
    new Set(orderItems.map((it) => it.product_variant_id).filter(Boolean))
  );
  if (variantIds.length === 0) {
    return { ok: true, movements: [], variantsMeta: [] };
  }

  const [{ data: variantsMeta }, comboTableRes] = await Promise.all([
    db
      .from("product_variants")
      .select("id, product_id, sku, pack_size, name, products(id, name, image_url)")
      .in("id", variantIds),
    db
      .from("combo_pack_items")
      .select("combo_variant_id, component_variant_id, quantity")
      .eq("business_id", businessId)
      .in("combo_variant_id", variantIds),
  ]);

  const recipeByVariantId = new Map<string, Array<{ variant_id: string; quantity: number }>>();
  if (!comboTableRes.error && Array.isArray(comboTableRes.data)) {
    for (const row of comboTableRes.data as Array<{
      combo_variant_id?: string;
      component_variant_id?: string;
      quantity?: number;
    }>) {
      if (!row?.combo_variant_id || !row?.component_variant_id) continue;
      const list = recipeByVariantId.get(row.combo_variant_id) || [];
      list.push({
        variant_id: row.component_variant_id,
        quantity: Number(row.quantity) || 1,
      });
      recipeByVariantId.set(row.combo_variant_id, list);
    }
  }
  for (const vm of (variantsMeta || []) as AllocationDbVariantRow[]) {
    if (recipeByVariantId.has(vm.id)) continue;
    const parsed = parseComboRecipe(vm.products?.image_url);
    if (parsed && parsed.length > 0) recipeByVariantId.set(vm.id, parsed);
  }

  const baseDeductions = expandComboStockDeductions(
    orderItems.map((it) => ({
      itemId: it.id,
      variantId: it.product_variant_id,
      quantity: Number(it.quantity),
    })),
    recipeByVariantId
  );
  const deductions = attachStockSourcePreferences(
    baseDeductions,
    orderItems,
    stockSources
  );

  const targetVariantIds = Array.from(new Set(deductions.map((d) => d.targetVariantId)));
  const { data: targetVarRows } = await db
    .from("product_variants")
    .select("id, product_id, sku, name, pack_size, products(name, image_url)")
    .in("id", targetVariantIds);

  const productIds = Array.from(
    new Set(
      ((targetVarRows || []) as Array<{ product_id?: string }>)
        .map((r) => r.product_id)
        .filter(Boolean)
    )
  );

  const { data: siblingVarRows } =
    productIds.length > 0
      ? await db
          .from("product_variants")
          .select("id, product_id, sku, name, pack_size, products(name, image_url)")
          .eq("business_id", businessId)
          .in("product_id", productIds)
      : { data: targetVarRows || [] };

  const { variantMetaById, variantsByProductId } = buildAllocationMetaMaps(
    (siblingVarRows || []) as AllocationDbVariantRow[],
    recipeByVariantId
  );

  const poolVariantIds = Array.from(
    new Set([...targetVariantIds, ...Array.from(variantMetaById.keys())])
  );

  const [{ data: sohRows, error: sohErr }, { data: batchRows, error: batchErr }] =
    await Promise.all([
      db
        .from("v_stock_on_hand")
        .select("batch_id, product_variant_id, quantity_on_hand")
        .eq("business_id", businessId)
        .in("product_variant_id", poolVariantIds),
      db
        .from("batches")
        .select("id, product_variant_id, cost_per_unit, expiry_date, created_at")
        .eq("business_id", businessId)
        .in("product_variant_id", poolVariantIds)
        .order("expiry_date", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: true }),
    ]);

  if (sohErr || batchErr) {
    return {
      ok: false,
      error: sohErr?.message || batchErr?.message || "Could not read inventory.",
    };
  }

  const sohByBatch = new Map<string, number>();
  for (const s of (sohRows || []) as Array<{
    batch_id?: string | null;
    quantity_on_hand?: number | string | null;
  }>) {
    const qty = Number(s.quantity_on_hand) || 0;
    if (s.batch_id) sohByBatch.set(s.batch_id, qty);
  }

  // Add back stock held by this order's previous delivery movements (for atomic re-allocation during edit)
  for (const mv of extraRecoverableMovements) {
    if (!mv?.batch_id) continue;
    sohByBatch.set(
      mv.batch_id,
      Number(((sohByBatch.get(mv.batch_id) || 0) + (Number(mv.quantity) || 0)).toFixed(3))
    );
  }

  const batchesByVariant = new Map<
    string,
    Array<{ batch_id: string; product_variant_id: string; remaining: number }>
  >();
  for (const b of (batchRows || []) as Array<{
    id: string;
    product_variant_id: string;
  }>) {
    const avail = sohByBatch.get(b.id) || 0;
    if (avail <= 0) continue;
    const arr = batchesByVariant.get(b.product_variant_id) || [];
    arr.push({
      batch_id: b.id,
      product_variant_id: b.product_variant_id,
      remaining: avail,
    });
    batchesByVariant.set(b.product_variant_id, arr);
  }

  const allocRes = allocateOrderDeliveryStock({
    deductions,
    variantMetaById,
    variantsByProductId,
    batchesByVariant,
  });

  if (!allocRes.ok) {
    return { ok: false, error: allocRes.error };
  }

  const indexBySourceId = new Map<string, number>();
  orderItems.forEach((it, idx) => indexBySourceId.set(it.id, idx));

  return {
    ok: true,
    variantsMeta: (variantsMeta || []) as AllocationDbVariantRow[],
    movements: allocRes.movements.map((mv) => ({
      lineIndex: indexBySourceId.get(mv.invoiceItemId) ?? 0,
      sourceItemId: mv.invoiceItemId,
      targetVariantId: mv.targetVariantId,
      actualVariantId: mv.actualVariantId,
      batchId: mv.batchId,
      quantity: mv.quantity,
      isComboComponent: mv.isComboComponent,
      sourceKind: mv.sourceKind,
    })),
  };
}

/**
 * Builds `stock_movements` insert rows mapped to real `order_items` IDs.
 */
export function buildOrderDeliveryMovementRows(params: {
  businessId: string;
  orderId: string;
  orderItems: Array<{ id: string }>;
  movements: Array<{
    lineIndex: number;
    actualVariantId: string;
    batchId: string;
    quantity: number;
    isComboComponent: boolean;
    sourceKind: "direct" | "sibling_pack" | "bulk_liquid" | "combo_component";
  }>;
  createdAtIso?: string | null;
}): Array<Record<string, unknown>> {
  const { businessId, orderId, orderItems, movements, createdAtIso } = params;
  return movements.map((mv, i) => {
    const seqIdx = i + 1;
    const reason =
      mv.sourceKind === "combo_component"
        ? "Order delivery — combo component"
        : mv.sourceKind === "bulk_liquid"
        ? "Order delivery — drawn from bulk liquid"
        : mv.sourceKind === "sibling_pack"
        ? "Order delivery — shared pack stock"
        : "Order delivery stock deduction";
    const realLineId = orderItems[mv.lineIndex]?.id || null;
    const row: Record<string, unknown> = {
      business_id: businessId,
      product_variant_id: mv.actualVariantId,
      batch_id: mv.batchId,
      movement_type: "sale_out",
      quantity: mv.quantity,
      reason,
      reference_type: mv.isComboComponent
        ? `order_delivery_combo:${mv.actualVariantId}:${seqIdx}`
        : `order_delivery:${seqIdx}`,
      reference_id: orderId,
      reference_line_id: realLineId,
    };
    if (createdAtIso) {
      row.created_at = createdAtIso;
    }
    return row;
  });
}

/**
 * Creates a new linked draft invoice OR synchronizes an existing draft invoice
 * after order delivery or full order edit.
 */
export async function syncDraftInvoiceForOrder(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  businessId: string;
  orderId: string;
  customerId: string;
  orderItems: SyncOrderItemRow[];
  variantsMeta?: AllocationDbVariantRow[];
  packagingCharge: number;
  stockSources: Record<string, StockDeductionSource>;
  linePackagingTotals: Record<string, number>;
  cleanNotes: string | undefined;
  existingDraftInvoiceId?: string | null;
  orderDate?: string | null;
  syncedInvoiceDate?: string | null;
}): Promise<{ id: string; invoice_number: string; status: string } | null> {
  const {
    db,
    businessId,
    orderId,
    customerId,
    orderItems,
    packagingCharge,
    stockSources,
    linePackagingTotals,
    cleanNotes,
    existingDraftInvoiceId,
    orderDate,
    syncedInvoiceDate,
  } = params;
  const validOrderDate =
    typeof orderDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(orderDate.trim())
      ? orderDate.trim()
      : null;
  const resolvedSyncedDate = syncedInvoiceDate ?? validOrderDate ?? null;

  const variantIds = Array.from(
    new Set(orderItems.map((it) => it.product_variant_id).filter(Boolean))
  );

  let resolvedVariantsMeta = params.variantsMeta;
  if (!resolvedVariantsMeta || resolvedVariantsMeta.length < variantIds.length) {
    const { data: vmRows } =
      variantIds.length > 0
        ? await db
            .from("product_variants")
            .select("id, product_id, sku, pack_size, name, products(id, name, image_url)")
            .in("id", variantIds)
        : { data: [] };
    resolvedVariantsMeta = (vmRows || []) as AllocationDbVariantRow[];
  }

  const [{ data: bizSettings }, { data: custData }] = await Promise.all([
    db
      .from("business_settings")
      .select("gst_enabled, gst_confirmed, gstin, state")
      .eq("business_id", businessId)
      .maybeSingle(),
    db.from("customers").select("state").eq("id", customerId).maybeSingle(),
  ]);

  const isGstReady = Boolean(
    bizSettings?.gst_enabled &&
      bizSettings?.gst_confirmed &&
      bizSettings?.gstin &&
      String(bizSettings.gstin).trim().length === 15
  );
  const invoiceMode = isGstReady ? "gst" : "non_gst";

  const lineSubtotals = orderItems.map((it) => {
    const lineBase = Number(it.quantity) * Number(it.unit_price);
    const afterDiscount = lineBase * (1 - (Number(it.discount_percent) || 0) / 100);
    return {
      line_subtotal: Number(afterDiscount.toFixed(2)),
      line_total: Number(afterDiscount.toFixed(2)),
    };
  });
  const itemsSubtotal = lineSubtotals.reduce((s, l) => s + l.line_subtotal, 0);
  const subtotal = itemsSubtotal + packagingCharge;
  const grandTotal = subtotal;

  let targetInvoiceId = existingDraftInvoiceId || null;
  let linkedInvoice: { id: string; invoice_number: string; status: string } | null = null;
  let oldInvItemIds: string[] = [];

  if (targetInvoiceId) {
    const [{ data: existingInvRow }, { data: oldInvItems }] = await Promise.all([
      db
        .from("invoices")
        .select("invoice_date, due_date")
        .eq("id", targetInvoiceId)
        .maybeSingle(),
      db
        .from("invoice_items")
        .select("id")
        .eq("invoice_id", targetInvoiceId),
    ]);
    oldInvItemIds = ((oldInvItems || []) as Array<{ id: string }>).map((r) => r.id);

    const invUpdatePayload: Record<string, unknown> = {
      customer_id: customerId,
      place_of_supply: custData?.state || bizSettings?.state || null,
      subtotal: Number(subtotal.toFixed(2)),
      discount_total: 0,
      tax_total: 0,
      round_off: 0,
      grand_total: Number(grandTotal.toFixed(2)),
      notes: formatDocumentNotes({
        packagingCharge,
        syncedInvoiceDate: resolvedSyncedDate,
        rawNotes: cleanNotes,
      }),
      updated_at: new Date().toISOString(),
    };
    if (validOrderDate) {
      invUpdatePayload.invoice_date = validOrderDate;
      if (existingInvRow?.due_date) {
        invUpdatePayload.due_date = resolveShiftedDueDate(
          existingInvRow.due_date,
          existingInvRow.invoice_date,
          validOrderDate
        );
      }
    }

    const { data: updInv, error: updInvErr } = await db
      .from("invoices")
      .update(invUpdatePayload)
      .eq("id", targetInvoiceId)
      .eq("business_id", businessId)
      .eq("status", "draft")
      .select("id, invoice_number, status")
      .single();

    if (updInvErr || !updInv) return null;
    linkedInvoice = updInv;
  } else {
    const today = new Date().toISOString().split("T")[0];
    const { data: invRow, error: invErr } = await db
      .from("invoices")
      .insert({
        business_id: businessId,
        customer_id: customerId,
        order_id: orderId,
        mode: invoiceMode,
        place_of_supply: custData?.state || bizSettings?.state || null,
        invoice_date: validOrderDate || today,
        due_date: null,
        subtotal: Number(subtotal.toFixed(2)),
        discount_total: 0,
        tax_total: 0,
        round_off: 0,
        grand_total: Number(grandTotal.toFixed(2)),
        status: "draft",
        notes: formatDocumentNotes({
          packagingCharge,
          syncedInvoiceDate: resolvedSyncedDate,
          rawNotes: cleanNotes,
        }),
      })
      .select("id, invoice_number, status")
      .single();

    if (invErr || !invRow) return null;
    targetInvoiceId = invRow.id;
    linkedInvoice = invRow;
  }

  const variantMetaMap = new Map<string, { name: string; sku: string }>();
  for (const vm of resolvedVariantsMeta) {
    const pName = vm.products?.name || "Product";
    const size = vm.pack_size || vm.name || "";
    const fullName = size ? `${pName} (${size})` : pName;
    variantMetaMap.set(vm.id, { name: fullName, sku: vm.sku || "—" });
  }

  const invoiceItemRows = orderItems.map((it, idx) => ({
    business_id: businessId,
    invoice_id: targetInvoiceId,
    product_variant_id: it.product_variant_id,
    description: variantMetaMap.get(it.product_variant_id)?.name || null,
    sku_snapshot: variantMetaMap.get(it.product_variant_id)?.sku || null,
    quantity: Number(it.quantity),
    unit_price: Number(it.unit_price),
    discount_percent: Number(it.discount_percent) || 0,
    tax_rate: 0,
    cgst_rate: 0,
    sgst_rate: 0,
    igst_rate: 0,
    line_subtotal: lineSubtotals[idx].line_subtotal,
    line_tax: 0,
    line_total: lineSubtotals[idx].line_total,
  }));

  const { data: insertedInvItems, error: insInvErr } = await db
    .from("invoice_items")
    .insert(invoiceItemRows)
    .select("id, product_variant_id");

  if (!insInvErr && oldInvItemIds.length > 0) {
    await db.from("invoice_items").delete().in("id", oldInvItemIds);
  }

  const invStockSources: Record<string, StockDeductionSource> = {};
  const invLinePkgTotals: Record<string, number> = {};
  ((insertedInvItems || []) as Array<{ id: string; product_variant_id: string }>).forEach(
    (invIt, idx) => {
      const srcOrderItem = orderItems[idx];
      if (!srcOrderItem) return;
      const resolvedSrc = resolveLineStockSource(
        stockSources,
        srcOrderItem.id,
        idx,
        srcOrderItem.product_variant_id
      );
      if (resolvedSrc === "ready_made" || resolvedSrc === "bulk") {
        invStockSources[invIt.id] = resolvedSrc;
        invStockSources[`#${idx}:${invIt.product_variant_id}`] = resolvedSrc;
      }
      const resolvedPkg = resolveLinePackagingTotal(
        linePackagingTotals,
        srcOrderItem.id,
        idx,
        srcOrderItem.product_variant_id
      );
      if (resolvedPkg > 0) {
        invLinePkgTotals[invIt.id] = resolvedPkg;
        invLinePkgTotals[`#${idx}:${invIt.product_variant_id}`] = resolvedPkg;
      }
    }
  );

  if (Object.keys(invStockSources).length > 0 || Object.keys(invLinePkgTotals).length > 0) {
    await db
      .from("invoices")
      .update({
        notes: formatDocumentNotes({
          packagingCharge,
          stockSources: invStockSources,
          linePackagingTotals: invLinePkgTotals,
          syncedInvoiceDate: resolvedSyncedDate,
          rawNotes: cleanNotes,
        }),
      })
      .eq("id", targetInvoiceId)
      .eq("business_id", businessId);
  }

  return linkedInvoice;
}
