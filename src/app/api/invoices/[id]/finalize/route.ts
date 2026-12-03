import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import {
  ComboRecipeItem,
  expandComboStockDeductions,
  parseComboRecipe,
} from "@/lib/products/combo-pack";
import {
  type AllocationBatchPoolItem,
  type AllocationDbVariantRow,
  allocateOrderDeliveryStock,
  attachStockSourcePreferences,
  buildAllocationMetaMaps,
} from "@/lib/orders/order-stock-allocation";
import {
  computeEffectiveAllocUnitCost,
  parseOrderDocumentMetadata,
  resolveLinePackagingTotal,
  resolveLineStockSource,
} from "@/lib/orders/order-packaging";
import {
  getTodayIsoDate,
  ParsedInvoicePayment,
  parseInvoicePaymentInput,
  settleInvoiceWithPayment,
} from "@/lib/invoices/payment-settlement";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const createdBatchAllocIds: string[] = [];
  const createdMovementIds: string[] = [];

  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const { id: invoiceId } = await context.params;
    const body = await request.json().catch(() => ({}));
    const idempotencyKey =
      typeof body?.idempotency_key === "string" && body.idempotency_key.trim()
        ? body.idempotency_key.trim()
        : null;

    const businessId = auth.session.businessId;

    const { data: invoice, error: invErr } = await auth.db
      .from("invoices")
      .select("*")
      .eq("id", invoiceId)
      .eq("business_id", businessId)
      .maybeSingle();

    if (invErr) {
      return NextResponse.json(
        { success: false, error: invErr.message },
        { status: 400 }
      );
    }
    if (!invoice) {
      return NextResponse.json(
        { success: false, error: "Invoice not found." },
        { status: 404 }
      );
    }

    if (invoice.status === "finalized") {
      return NextResponse.json({
        success: true,
        status: "already_finalized",
        invoice_id: invoice.id,
        invoice_number: invoice.invoice_number,
      });
    }

    if (invoice.status !== "draft") {
      return NextResponse.json(
        {
          success: false,
          error: `Only draft invoices can be finalized (current status: ${invoice.status}).`,
        },
        { status: 400 }
      );
    }

    // ── ORDER-LINKED INVOICE PATH ───────────────────────────────────────────
    // Stock deduction is owned by the order (deducted upon order delivery).
    // An invoice linked to an order NEVER deducts stock to prevent double deductions.
    if (invoice.order_id) {
      const parsedPaymentEarly = parseInvoicePaymentInput(body?.payment, {
        defaultDate:
          typeof invoice.invoice_date === "string" && invoice.invoice_date
            ? invoice.invoice_date
            : getTodayIsoDate(),
        maxAmount: Number(invoice.grand_total) || 0,
        requirePositiveWhenPresent: false,
        requireCollector: true,
      });
      if (parsedPaymentEarly.error) {
        return NextResponse.json(
          { success: false, error: parsedPaymentEarly.error },
          { status: 400 }
        );
      }

      // Check GST settings if mode === 'gst'
      if (invoice.mode === "gst") {
        const { data: settings } = await auth.db
          .from("business_settings")
          .select("gst_enabled, gst_confirmed, gstin")
          .eq("business_id", businessId)
          .maybeSingle();

        if (
          !settings?.gst_enabled ||
          !settings?.gst_confirmed ||
          !settings?.gstin ||
          settings.gstin.trim().length !== 15
        ) {
          return NextResponse.json(
            {
              success: false,
              error:
                "GST mode is disabled: Business must confirm GST eligibility and configure a valid 15-character GSTIN.",
            },
            { status: 400 }
          );
        }
      }

      // Generate invoice number
      const [{ data: invNumber, error: numErr }, { data: businessRow }, { data: customerRow }] =
        await Promise.all([
          auth.db.rpc("next_invoice_number", {
            p_business_id: businessId,
            p_mode: invoice.mode,
          }),
          auth.db.from("businesses").select("*").eq("id", businessId).maybeSingle(),
          auth.db.from("customers").select("*").eq("id", invoice.customer_id).maybeSingle(),
        ]);

      if (numErr || !invNumber) {
        return NextResponse.json(
          { success: false, error: numErr?.message || "Failed to generate invoice number." },
          { status: 400 }
        );
      }

      // Mark finalized without creating duplicate stock movements!
      const { error: updErr } = await auth.db
        .from("invoices")
        .update({
          status: "finalized",
          invoice_number: invNumber,
          idempotency_key: idempotencyKey || invoice.idempotency_key || crypto.randomUUID(),
          snapshot_business: businessRow || null,
          snapshot_customer: customerRow || null,
          finalized_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", invoiceId)
        .eq("business_id", businessId)
        .eq("status", "draft");

      if (updErr) {
        return NextResponse.json({ success: false, error: updErr.message }, { status: 400 });
      }

      // Backfill invoice_item_batches from order delivery stock movements if not already present
      const [
        { data: orderMovements },
        { data: orderItems },
        { data: invItems },
        { data: sourceOrderRow },
      ] = await Promise.all([
        auth.db
          .from("stock_movements")
          .select("id, product_variant_id, batch_id, quantity, reason, reference_line_id, batches(cost_per_unit)")
          .eq("reference_id", invoice.order_id)
          .eq("movement_type", "sale_out")
          .not("batch_id", "is", null),
        auth.db
          .from("order_items")
          .select("id, product_variant_id")
          .eq("order_id", invoice.order_id),
        auth.db
          .from("invoice_items")
          .select("id, product_variant_id")
          .eq("invoice_id", invoiceId),
        auth.db
          .from("orders")
          .select("notes")
          .eq("id", invoice.order_id)
          .maybeSingle(),
      ]);

      if (orderMovements && orderMovements.length > 0 && invItems && invItems.length > 0) {
        const invoiceMeta = parseOrderDocumentMetadata((invoice as any).notes);
        const orderMeta = parseOrderDocumentMetadata((sourceOrderRow as any)?.notes);
        const batchAllocRows: Array<{
          invoice_item_id: string;
          batch_id: string;
          quantity_allocated: number;
          cost_per_unit: number;
        }> = [];

        invItems.forEach((item: any, idx: number) => {
          const oiList = orderItems || [];
          const indexedOi = oiList[idx];
          const matchingOi =
            indexedOi && indexedOi.product_variant_id === item.product_variant_id
              ? indexedOi
              : oiList.find((oi: any) => oi.product_variant_id === item.product_variant_id);
          const itemMovements = orderMovements.filter(
            (m: any) =>
              (matchingOi && m.reference_line_id === matchingOi.id) ||
              (!m.reference_line_id && m.product_variant_id === item.product_variant_id)
          );

          const invPkg = resolveLinePackagingTotal(
            invoiceMeta.linePackagingTotals,
            item.id,
            idx,
            item.product_variant_id
          );
          const orderPkg = matchingOi
            ? resolveLinePackagingTotal(
                orderMeta.linePackagingTotals,
                matchingOi.id,
                oiList.indexOf(matchingOi),
                matchingOi.product_variant_id
              )
            : 0;
          const linePkg = invPkg > 0 ? invPkg : orderPkg;

          const uniqueMoves: any[] = [];
          const seenBatchIds = new Set<string>();
          for (const mv of itemMovements) {
            if (!seenBatchIds.has(mv.batch_id)) {
              uniqueMoves.push(mv);
              seenBatchIds.add(mv.batch_id);
            }
          }

          const totalBulkQty = uniqueMoves
            .filter((mv) => String(mv.reason || "").toLowerCase().includes("bulk liquid"))
            .reduce((s, mv) => s + (Number(mv.quantity) || 0), 0);

          for (const mv of uniqueMoves) {
            const isBulkMove = String(mv.reason || "")
              .toLowerCase()
              .includes("bulk liquid");
            batchAllocRows.push({
              invoice_item_id: item.id,
              batch_id: mv.batch_id,
              quantity_allocated: mv.quantity,
              cost_per_unit: computeEffectiveAllocUnitCost({
                batchCostPerUnit: (mv.batches as any)?.cost_per_unit || 0,
                linePackagingTotal: linePkg,
                totalAllocatedQtyForLine: totalBulkQty,
                isFromReadyMadeBatch: !isBulkMove,
              }),
            });
          }
        });

        if (batchAllocRows.length > 0) {
          await auth.db.from("invoice_item_batches").insert(batchAllocRows);
        }
      }

      const triggerFinalizePush = async (invNum: string, paidAmt?: number) => {
        try {
          const custName = customerRow?.shop_name || customerRow?.name || "Customer";
          const { sendPushToAllDevices } = await import("@/lib/notifications/push");
          const { formatINR } = await import("@/lib/formatting/currency");
          const total = Number(invoice.grand_total) || 0;
          const isPaid = (paidAmt || 0) >= total && total > 0;
          await sendPushToAllDevices(auth.db, businessId, {
            title: isPaid ? `💰 Paid: ${custName} (${formatINR(total)})` : `🧾 Bill Finalized: ${custName}`,
            body: `Bill ${invNum} • ${formatINR(total)}${isPaid ? " • Paid in Full" : " • Payment Pending"}`,
            url: `/invoices/${invoiceId}`,
            tag: `invoice-${invoiceId}`,
          });
        } catch (e) {
          console.warn("Finalize push notification error:", e);
        }
      };

      if (!parsedPaymentEarly.payment) {
        triggerFinalizePush(invNumber);
        return NextResponse.json({
          success: true,
          status: "finalized",
          invoice_id: invoiceId,
          invoice_number: invNumber,
        });
      }

      const settlement = await settleInvoiceWithPayment({
        db: auth.db,
        businessId,
        invoiceId,
        customerId: invoice.customer_id,
        payment: parsedPaymentEarly.payment,
      });

      if (!settlement.ok) {
        triggerFinalizePush(invNumber);
        return NextResponse.json(
          {
            success: false,
            status: "finalized",
            invoice_id: invoiceId,
            invoice_number: invNumber,
            payment_recorded: false,
            error: `Invoice finalized, but recording payment failed: ${settlement.error}`,
          },
          { status: 400 }
        );
      }

      triggerFinalizePush(invNumber, settlement.amount);
      return NextResponse.json({
        success: true,
        status: "finalized",
        invoice_id: invoiceId,
        invoice_number: invNumber,
        payment_recorded: true,
        payment_id: settlement.paymentId,
        paid_amount: settlement.amount,
      });
    }
    // ─────────────────────────────────────────────────────────────────────────

    const parsedPayment = parseInvoicePaymentInput(body?.payment, {
      defaultDate:
        typeof invoice.invoice_date === "string" && invoice.invoice_date
          ? invoice.invoice_date
          : getTodayIsoDate(),
      maxAmount: Number(invoice.grand_total) || 0,
      requirePositiveWhenPresent: false,
      requireCollector: true,
    });
    if (parsedPayment.error) {
      return NextResponse.json(
        { success: false, error: parsedPayment.error },
        { status: 400 }
      );
    }

    const applyOptionalPayment = async (
      finalizedPayload: Record<string, unknown>,
      payment: ParsedInvoicePayment | null
    ) => {
      const finalNum = String(finalizedPayload.invoice_number || invoice.invoice_number || "Bill");
      const triggerFinalizePushGeneral = async (invNum: string, paidAmt?: number) => {
        try {
          const { data: custRow } = await auth.db
            .from("customers")
            .select("name, shop_name")
            .eq("id", invoice.customer_id)
            .maybeSingle();
          const custName = custRow?.shop_name || custRow?.name || "Customer";
          const { sendPushToAllDevices } = await import("@/lib/notifications/push");
          const { formatINR } = await import("@/lib/formatting/currency");
          const total = Number(invoice.grand_total) || 0;
          const isPaid = (paidAmt || 0) >= total && total > 0;
          await sendPushToAllDevices(auth.db, businessId, {
            title: isPaid ? `💰 Paid: ${custName} (${formatINR(total)})` : `🧾 Bill Finalized: ${custName}`,
            body: `Bill ${invNum} • ${formatINR(total)}${isPaid ? " • Paid in Full" : " • Payment Pending"}`,
            url: `/invoices/${invoiceId}`,
            tag: `invoice-${invoiceId}`,
          });
        } catch (e) {
          console.warn("Finalize push notification error:", e);
        }
      };

      if (!payment) {
        triggerFinalizePushGeneral(finalNum);
        return NextResponse.json({ success: true, ...finalizedPayload });
      }
      const settlement = await settleInvoiceWithPayment({
        db: auth.db,
        businessId,
        invoiceId,
        customerId: invoice.customer_id,
        payment,
      });
      if (!settlement.ok) {
        triggerFinalizePushGeneral(finalNum);
        return NextResponse.json(
          {
            success: false,
            ...finalizedPayload,
            payment_recorded: false,
            error: `Invoice was finalized, but recording payment failed: ${settlement.error}`,
          },
          { status: 400 }
        );
      }
      triggerFinalizePushGeneral(finalNum, settlement.amount);
      return NextResponse.json({
        success: true,
        ...finalizedPayload,
        payment_recorded: true,
        payment_id: settlement.paymentId,
        paid_amount: settlement.amount,
      });
    };

    const { data: items, error: itemsErr } = await auth.db
      .from("invoice_items")
      .select("id, product_variant_id, quantity, description")
      .eq("invoice_id", invoiceId);

    if (itemsErr) {
      return NextResponse.json(
        { success: false, error: itemsErr.message },
        { status: 400 }
      );
    }

    const lineItems = (items || []).filter((it: any) => Boolean(it.product_variant_id));
    const variantIds = Array.from(
      new Set(lineItems.map((it: any) => it.product_variant_id as string))
    );
    const { stockSources, linePackagingTotals } = parseOrderDocumentMetadata(
      (invoice as any).notes
    );
    const linePkgByItemId = new Map<string, number>();
    lineItems.forEach((it: any, idx: number) => {
      const pkg = resolveLinePackagingTotal(
        linePackagingTotals,
        it.id,
        idx,
        it.product_variant_id
      );
      if (pkg > 0) {
        linePkgByItemId.set(it.id, pkg);
      }
    });

    const [{ data: variantsMeta }, comboTableRes] = await Promise.all([
      variantIds.length > 0
        ? auth.db
            .from("product_variants")
            .select("id, product_id, products(id, name, image_url)")
            .in("id", variantIds)
        : Promise.resolve({ data: [] as any[] }),
      variantIds.length > 0
        ? auth.db
            .from("combo_pack_items" as any)
            .select("combo_variant_id, component_variant_id, quantity")
            .eq("business_id", businessId)
            .in("combo_variant_id", variantIds)
        : Promise.resolve({ data: [] as any[], error: null }),
    ]);

    const recipeByVariantId = new Map<string, ComboRecipeItem[]>();
    if (!comboTableRes.error && Array.isArray(comboTableRes.data)) {
      for (const row of comboTableRes.data as any[]) {
        if (!row?.combo_variant_id || !row?.component_variant_id) continue;
        const list = recipeByVariantId.get(row.combo_variant_id) || [];
        list.push({
          variant_id: row.component_variant_id,
          quantity: Number(row.quantity) || 1,
        });
        recipeByVariantId.set(row.combo_variant_id, list);
      }
    }

    for (const vm of (variantsMeta || []) as any[]) {
      if (recipeByVariantId.has(vm.id)) continue;
      const parsed = parseComboRecipe(vm.products?.image_url);
      if (parsed && parsed.length > 0) {
        recipeByVariantId.set(vm.id, parsed);
      }
    }

    const baseDeductions = expandComboStockDeductions(
      lineItems.map((it: any) => ({
        itemId: it.id,
        variantId: it.product_variant_id,
        quantity: Number(it.quantity) || 0,
      })),
      recipeByVariantId
    );
    const deductions = attachStockSourcePreferences(
      baseDeductions,
      lineItems,
      stockSources
    );
    const targetVariantIds = Array.from(
      new Set(deductions.map((d) => d.targetVariantId))
    );

    const { data: targetVarRows } =
      targetVariantIds.length > 0
        ? await auth.db
            .from("product_variants")
            .select("id, product_id, sku, name, pack_size, products(name, image_url)")
            .in("id", targetVariantIds)
        : { data: [] as any[] };

    const productIds = Array.from(
      new Set(((targetVarRows || []) as any[]).map((r) => r.product_id).filter(Boolean))
    );

    const { data: siblingVarRows } =
      productIds.length > 0
        ? await auth.db
            .from("product_variants")
            .select("id, product_id, sku, name, pack_size, products(name, image_url)")
            .eq("business_id", businessId)
            .in("product_id", productIds)
        : { data: targetVarRows || [] };

    const hasAnyCombo = lineItems.some((it: any) =>
      recipeByVariantId.has(it.product_variant_id)
    );
    const hasExplicitStockSource = lineItems.some((it: any, idx: number) => {
      const src = resolveLineStockSource(stockSources, it.id, idx, it.product_variant_id);
      return src === "ready_made" || src === "bulk";
    });
    const hasSharedOrBulkVariants =
      (siblingVarRows || []).length > targetVariantIds.length;
    const hasLinePkg = linePkgByItemId.size > 0;

    // Delegate simple single-variant invoices without custom sources/pools to Postgres finalize_invoice RPC;
    // route combos, multi-variant / bulk tank products, and explicit stock-source lines through our shared allocator.
    if (!hasAnyCombo && !hasExplicitStockSource && !hasSharedOrBulkVariants && !hasLinePkg) {
      const { data: rpcRes, error: rpcErr } = await auth.db.rpc("finalize_invoice", {
        p_invoice_id: invoiceId,
        p_idempotency_key: idempotencyKey || undefined,
      });
      if (rpcErr) {
        return NextResponse.json(
          { success: false, error: rpcErr.message },
          { status: 400 }
        );
      }
      return applyOptionalPayment(
        typeof rpcRes === "object" && rpcRes ? (rpcRes as Record<string, unknown>) : {},
        parsedPayment.payment
      );
    }

    // Combo / Bulk / Multi-pool path: check GST settings if mode === 'gst'
    if (invoice.mode === "gst") {
      const { data: settings } = await auth.db
        .from("business_settings")
        .select("gst_enabled, gst_confirmed, gstin")
        .eq("business_id", businessId)
        .maybeSingle();

      if (
        !settings?.gst_enabled ||
        !settings?.gst_confirmed ||
        !settings?.gstin ||
        settings.gstin.trim().length !== 15
      ) {
        return NextResponse.json(
          {
            success: false,
            error:
              "GST mode is disabled: Business must confirm GST eligibility and configure a valid 15-character GSTIN.",
          },
          { status: 400 }
        );
      }
    }

    if (targetVariantIds.length > 0) {
      const { variantMetaById, variantsByProductId } = buildAllocationMetaMaps(
        (siblingVarRows || []) as AllocationDbVariantRow[],
        recipeByVariantId
      );

      const poolVariantIds = Array.from(
        new Set([...targetVariantIds, ...Array.from(variantMetaById.keys())])
      );

      const [{ data: sohRows, error: sohErr }, { data: batchRows, error: batchErr }] =
        await Promise.all([
          auth.db
            .from("v_stock_on_hand")
            .select("batch_id, product_variant_id, quantity_on_hand")
            .eq("business_id", businessId)
            .in("product_variant_id", poolVariantIds),
          auth.db
            .from("batches")
            .select("id, product_variant_id, cost_per_unit, expiry_date, created_at")
            .eq("business_id", businessId)
            .in("product_variant_id", poolVariantIds)
            .order("expiry_date", { ascending: true, nullsFirst: false })
            .order("created_at", { ascending: true }),
        ]);

      if (sohErr || batchErr) {
        return NextResponse.json(
          {
            success: false,
            error: sohErr?.message || batchErr?.message || "Could not verify inventory batches.",
          },
          { status: 400 }
        );
      }

      const sohByBatch = new Map<string, number>();
      for (const s of (sohRows || []) as any[]) {
        const qty = Number(s.quantity_on_hand) || 0;
        if (s.batch_id) {
          sohByBatch.set(s.batch_id, qty);
        }
      }

      const batchCostById = new Map<string, number>();
      const batchesByVariant = new Map<string, AllocationBatchPoolItem[]>();
      for (const b of (batchRows || []) as any[]) {
        batchCostById.set(b.id, Number(b.cost_per_unit) || 0);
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
        return NextResponse.json(
          { success: false, error: allocRes.error },
          { status: 400 }
        );
      }

      const totalBulkQtyByItemId = new Map<string, number>();
      for (const mv of allocRes.movements) {
        if (mv.sourceKind === "bulk_liquid") {
          totalBulkQtyByItemId.set(
            mv.invoiceItemId,
            Number(((totalBulkQtyByItemId.get(mv.invoiceItemId) || 0) + mv.quantity).toFixed(3))
          );
        }
      }

      const batchAllocRows = allocRes.movements.map((mv) => ({
        invoice_item_id: mv.invoiceItemId,
        batch_id: mv.batchId,
        quantity_allocated: mv.quantity,
        cost_per_unit: computeEffectiveAllocUnitCost({
          batchCostPerUnit: batchCostById.get(mv.batchId) || 0,
          linePackagingTotal: linePkgByItemId.get(mv.invoiceItemId) || 0,
          totalAllocatedQtyForLine: totalBulkQtyByItemId.get(mv.invoiceItemId) || 0,
          isFromReadyMadeBatch: mv.sourceKind !== "bulk_liquid",
        }),
      }));

      const movementRows = allocRes.movements.map((mv, i) => {
        const seqIdx = i + 1;
        return {
          business_id: businessId,
          product_variant_id: mv.actualVariantId,
          batch_id: mv.batchId,
          movement_type: "sale_out" as const,
          quantity: mv.quantity,
          reason: mv.isComboComponent
            ? "Combo pack sale component deduction"
            : mv.sourceKind === "bulk_liquid"
            ? "Invoice finalization — drawn from bulk liquid"
            : mv.sourceKind === "sibling_pack"
            ? "Invoice finalization — shared pack stock"
            : "Invoice finalization",
          reference_type: mv.isComboComponent
            ? `invoice_combo:${mv.actualVariantId}:${seqIdx}`
            : `invoice:${seqIdx}`,
          reference_id: invoiceId,
          reference_line_id: mv.invoiceItemId,
        };
      });

      if (batchAllocRows.length > 0) {
        const { data: insertedAllocs, error: allocInsertErr } = await auth.db
          .from("invoice_item_batches")
          .insert(batchAllocRows)
          .select("id");

        if (allocInsertErr) {
          return NextResponse.json(
            { success: false, error: allocInsertErr.message },
            { status: 400 }
          );
        }
        for (const r of insertedAllocs || []) {
          createdBatchAllocIds.push(r.id);
        }
      }

      if (movementRows.length > 0) {
        const { data: insertedMoves, error: moveInsertErr } = await auth.db
          .from("stock_movements")
          .insert(movementRows)
          .select("id");

        if (moveInsertErr) {
          if (createdBatchAllocIds.length > 0) {
            await auth.db
              .from("invoice_item_batches")
              .delete()
              .in("id", createdBatchAllocIds);
          }
          return NextResponse.json(
            { success: false, error: moveInsertErr.message },
            { status: 400 }
          );
        }
        for (const m of insertedMoves || []) {
          createdMovementIds.push(m.id);
        }
      }
    }

    const [{ data: invNumber, error: numErr }, { data: businessRow }, { data: customerRow }] =
      await Promise.all([
        auth.db.rpc("next_invoice_number", {
          p_business_id: businessId,
          p_mode: invoice.mode,
        }),
        auth.db.from("businesses").select("*").eq("id", businessId).maybeSingle(),
        auth.db.from("customers").select("*").eq("id", invoice.customer_id).maybeSingle(),
      ]);

    if (numErr || !invNumber) {
      if (createdMovementIds.length > 0) {
        await auth.db.from("stock_movements").delete().in("id", createdMovementIds);
      }
      if (createdBatchAllocIds.length > 0) {
        await auth.db.from("invoice_item_batches").delete().in("id", createdBatchAllocIds);
      }
      return NextResponse.json(
        { success: false, error: numErr?.message || "Failed to generate invoice number." },
        { status: 400 }
      );
    }

    const { error: updErr } = await auth.db
      .from("invoices")
      .update({
        status: "finalized",
        invoice_number: invNumber,
        idempotency_key: idempotencyKey || invoice.idempotency_key || crypto.randomUUID(),
        snapshot_business: businessRow || null,
        snapshot_customer: customerRow || null,
        finalized_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", invoiceId)
      .eq("business_id", businessId)
      .eq("status", "draft");

    if (updErr) {
      if (createdMovementIds.length > 0) {
        await auth.db.from("stock_movements").delete().in("id", createdMovementIds);
      }
      if (createdBatchAllocIds.length > 0) {
        await auth.db.from("invoice_item_batches").delete().in("id", createdBatchAllocIds);
      }
      return NextResponse.json(
        { success: false, error: updErr.message },
        { status: 400 }
      );
    }

    return applyOptionalPayment(
      {
        status: "finalized",
        invoice_id: invoiceId,
        invoice_number: invNumber,
      },
      parsedPayment.payment
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to finalize invoice" },
      { status: 500 }
    );
  }
}

