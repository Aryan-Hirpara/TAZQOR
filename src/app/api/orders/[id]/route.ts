import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import { deleteOrderAndRecoverStock } from "@/lib/supabase/document-cleanup";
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
  parseOrderDocumentMetadata,
  resolveLinePackagingTotal,
  resolveLineStockSource,
  type StockDeductionSource,
} from "@/lib/orders/order-packaging";

// ============================================================
// DELETE — permanently delete order + recover stock
// ============================================================
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const { id: orderId } = await context.params;
    const url = new URL(request.url);
    const deleteLinkedInvoices = url.searchParams.get("delete_linked_invoices") !== "false";

    const res = await deleteOrderAndRecoverStock(
      auth.db,
      auth.session.businessId,
      orderId,
      deleteLinkedInvoices
    );

    if (!res.ok) {
      return NextResponse.json(
        { success: false, error: res.error || "Failed to delete order" },
        { status: res.status }
      );
    }

    return NextResponse.json({
      success: true,
      deletedInvoices: res.deletedInvoices || 0,
      stockMovementsRemoved: res.stockMovementsRemoved || 0,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to delete order" },
      { status: 500 }
    );
  }
}

// ============================================================
// PATCH — update order status (handles delivery + cancellation)
// - delivered:  FEFO stock deduction + auto-create draft invoice
// - cancelled:  revert stock movements + cancel draft invoice
// - other:      simple status update
// ============================================================
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const { id: orderId } = await context.params;
    const businessId = auth.session.businessId;
    const body = await request.json().catch(() => ({}));
    const newStatus: string = typeof body?.status === "string" ? body.status.trim() : "";

    const VALID_STATUSES = ["draft", "confirmed", "processing", "dispatched", "delivered", "cancelled"];
    if (!newStatus || !VALID_STATUSES.includes(newStatus)) {
      return NextResponse.json(
        { success: false, error: `Invalid status: "${newStatus}".` },
        { status: 400 }
      );
    }

    // Fetch order with its items
    const { data: order, error: ordErr } = await auth.db
      .from("orders")
      .select("id, order_number, status, delivery_stock_deducted, customer_id, notes, order_items(id, product_variant_id, quantity, unit_price, discount_percent)")
      .eq("id", orderId)
      .eq("business_id", businessId)
      .maybeSingle();

    if (ordErr) {
      return NextResponse.json({ success: false, error: ordErr.message }, { status: 400 });
    }
    if (!order) {
      return NextResponse.json({ success: false, error: "Order not found." }, { status: 404 });
    }

    const previousStatus: string = order.status;
    const {
      packagingCharge,
      stockSources,
      linePackagingTotals,
      cleanNotes,
    } = parseOrderDocumentMetadata((order as any).notes);

    // No-op guard
    if (previousStatus === newStatus) {
      return NextResponse.json({ success: true, status: newStatus, order_id: orderId });
    }

    // ── DELIVERED: deduct stock + create draft invoice ──────────────────
    if (newStatus === "delivered" && !order.delivery_stock_deducted) {
      const orderItems: Array<{ id: string; product_variant_id: string; quantity: number; unit_price: number; discount_percent: number }> =
        (order.order_items || []).filter((it: any) => it.product_variant_id);

      if (orderItems.length > 0) {
        const variantIds = Array.from(new Set(orderItems.map((it) => it.product_variant_id)));

        // Resolve combo recipes + variant metadata for invoice snapshot
        const [{ data: variantsMeta }, comboTableRes] = await Promise.all([
          auth.db
            .from("product_variants")
            .select("id, product_id, sku, pack_size, name, products(id, name, image_url)")
            .in("id", variantIds),
          auth.db
            .from("combo_pack_items" as any)
            .select("combo_variant_id, component_variant_id, quantity")
            .eq("business_id", businessId)
            .in("combo_variant_id", variantIds),
        ]);

        const recipeByVariantId = new Map<string, Array<{ variant_id: string; quantity: number }>>();
        if (!comboTableRes.error && Array.isArray(comboTableRes.data)) {
          for (const row of comboTableRes.data as any[]) {
            if (!row?.combo_variant_id || !row?.component_variant_id) continue;
            const list = recipeByVariantId.get(row.combo_variant_id) || [];
            list.push({ variant_id: row.component_variant_id, quantity: Number(row.quantity) || 1 });
            recipeByVariantId.set(row.combo_variant_id, list);
          }
        }
        for (const vm of (variantsMeta || []) as any[]) {
          if (recipeByVariantId.has(vm.id)) continue;
          const parsed = parseComboRecipe(vm.products?.image_url);
          if (parsed && parsed.length > 0) recipeByVariantId.set(vm.id, parsed);
        }

        // Build deductions (handle combo expansions + explicit line stock-source selection)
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

        // Fetch metadata for target variants & sibling variants on the same product (for shared packs / bulk liquid)
        const { data: targetVarRows } = await auth.db
          .from("product_variants")
          .select("id, product_id, sku, name, pack_size, products(name, image_url)")
          .in("id", targetVariantIds);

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

        const { variantMetaById, variantsByProductId } = buildAllocationMetaMaps(
          (siblingVarRows || []) as AllocationDbVariantRow[],
          recipeByVariantId
        );

        const poolVariantIds = Array.from(
          new Set([...targetVariantIds, ...Array.from(variantMetaById.keys())])
        );

        // Fetch stock on hand + batches across target & sibling/bulk variants
        const [{ data: sohRows, error: sohErr }, { data: batchRows, error: batchErr }] = await Promise.all([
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
            { success: false, error: sohErr?.message || batchErr?.message || "Could not read inventory." },
            { status: 400 }
          );
        }

        const sohByBatch = new Map<string, number>();
        for (const s of (sohRows || []) as any[]) {
          const qty = Number(s.quantity_on_hand) || 0;
          if (s.batch_id) sohByBatch.set(s.batch_id, qty);
        }

        // Build FEFO batch pool per variant
        const batchesByVariant = new Map<
          string,
          Array<{ batch_id: string; product_variant_id: string; remaining: number }>
        >();
        for (const b of (batchRows || []) as any[]) {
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

        const movementRows: Array<Record<string, unknown>> = allocRes.movements.map((mv, i) => {
          const seqIdx = i + 1;
          const reason =
            mv.sourceKind === "combo_component"
              ? "Order delivery — combo component"
              : mv.sourceKind === "bulk_liquid"
              ? "Order delivery — drawn from bulk liquid"
              : mv.sourceKind === "sibling_pack"
              ? "Order delivery — shared pack stock"
              : "Order delivery stock deduction";
          return {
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
            reference_line_id: mv.invoiceItemId,
          };
        });

        // Insert stock movements
        if (movementRows.length > 0) {
          const { error: movErr } = await auth.db.from("stock_movements").insert(movementRows);
          if (movErr) {
            return NextResponse.json({ success: false, error: movErr.message }, { status: 400 });
          }
        }

        // Mark delivery_stock_deducted = true + set status
        const { error: updOrdErr } = await auth.db
          .from("orders")
          .update({ status: "delivered", delivery_stock_deducted: true, updated_at: new Date().toISOString() })
          .eq("id", orderId)
          .eq("business_id", businessId);

        if (updOrdErr) {
          // Rollback all delivery movements for this order (reference_type has sequence suffixes)
          await auth.db.from("stock_movements").delete()
            .eq("reference_id", orderId)
            .eq("business_id", businessId)
            .like("reference_type", "order_delivery%");
          return NextResponse.json({ success: false, error: updOrdErr.message }, { status: 400 });
        }

        // Auto-create draft invoice for the delivered order (if none exists)
        const { data: existingInv } = await auth.db
          .from("invoices")
          .select("id")
          .eq("order_id", orderId)
          .eq("business_id", businessId)
          .neq("status", "cancelled")
          .maybeSingle();

        let linkedInvoice: { id: string; invoice_number: string; status: string } | null = null;

        if (!existingInv) {
          // Fetch business settings to determine mode
          const { data: bizSettings } = await auth.db
            .from("business_settings")
            .select("gst_enabled, gst_confirmed, gstin, state")
            .eq("business_id", businessId)
            .maybeSingle();

          const isGstReady = Boolean(
            bizSettings?.gst_enabled &&
            bizSettings?.gst_confirmed &&
            bizSettings?.gstin &&
            String(bizSettings.gstin).trim().length === 15
          );
          const invoiceMode = isGstReady ? "gst" : "non_gst";

          // Calculate totals from order items + order-level general packaging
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
          const today = new Date().toISOString().split("T")[0];

          // Get customer's state for place of supply
          const { data: custData } = await auth.db
            .from("customers")
            .select("state")
            .eq("id", order.customer_id)
            .maybeSingle();

          const { data: invRow, error: invErr } = await auth.db
            .from("invoices")
            .insert({
              business_id: businessId,
              customer_id: order.customer_id,
              order_id: orderId,
              mode: invoiceMode,
              place_of_supply: custData?.state || bizSettings?.state || null,
              invoice_date: today,
              due_date: null,
              subtotal: Number(subtotal.toFixed(2)),
              discount_total: 0,
              tax_total: 0,
              round_off: 0,
              grand_total: Number(grandTotal.toFixed(2)),
              status: "draft",
              notes: formatDocumentNotes({
                packagingCharge,
                rawNotes: cleanNotes,
              }),
            })
            .select("id, invoice_number, status")
            .single();

          if (!invErr && invRow) {
            const variantMetaMap = new Map<string, { name: string; sku: string }>();
            for (const vm of (variantsMeta || []) as any[]) {
              const pName = vm.products?.name || "Product";
              const size = vm.pack_size || vm.name || "";
              const fullName = size ? `${pName} (${size})` : pName;
              variantMetaMap.set(vm.id, { name: fullName, sku: vm.sku || "—" });
            }

            // Insert invoice items
            const invoiceItemRows = orderItems.map((it, idx) => ({
              business_id: businessId,
              invoice_id: invRow.id,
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
            const { data: insertedInvItems } = await auth.db
              .from("invoice_items")
              .insert(invoiceItemRows)
              .select("id, product_variant_id");

            const invStockSources: Record<string, StockDeductionSource> = {};
            const invLinePkgTotals: Record<string, number> = {};
            (insertedInvItems || []).forEach(
              (invIt: { id: string; product_variant_id: string }, idx: number) => {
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

            if (
              Object.keys(invStockSources).length > 0 ||
              Object.keys(invLinePkgTotals).length > 0
            ) {
              await auth.db
                .from("invoices")
                .update({
                  notes: formatDocumentNotes({
                    packagingCharge,
                    stockSources: invStockSources,
                    linePackagingTotals: invLinePkgTotals,
                    rawNotes: cleanNotes,
                  }),
                })
                .eq("id", invRow.id)
                .eq("business_id", businessId);
            }
            linkedInvoice = invRow;
          }
        } else {
          linkedInvoice = { id: existingInv.id, invoice_number: "", status: "draft" };
        }

        // Trigger real-time mobile push notification
        (async () => {
          try {
            const { data: custRow } = await auth.db
              .from("customers")
              .select("name, shop_name")
              .eq("id", order.customer_id)
              .maybeSingle();
            const custName = custRow?.shop_name || custRow?.name || "Customer";

            const orderTotal =
              (orderItems || []).reduce(
                (s: number, it: any) => s + Number(it.quantity || 0) * Number(it.unit_price || 0),
                0
              ) + packagingCharge;
            const itemsSummary = (orderItems || [])
              .slice(0, 2)
              .map((it: any) => `${it.quantity}× ${it.product_variants?.products?.name || "Item"}`)
              .join(", ") + ((orderItems || []).length > 2 ? ` +${(orderItems || []).length - 2} more` : "");

            const { sendPushToAllDevices } = await import("@/lib/notifications/push");
            const { formatINR } = await import("@/lib/formatting/currency");

            await sendPushToAllDevices(auth.db, businessId, {
              title: `🚚 Delivered: ${custName} (${formatINR(orderTotal)})`,
              body: `${order.order_number} • ${itemsSummary} • Stock deducted & bill created`,
              url: `/orders/${orderId}`,
              tag: `order-delivered-${orderId}`,
              requireInteraction: true,
            });

            // Check if any stock finished or is low after this delivery
            const { data: lowStock } = await auth.db
              .from("v_stock_summary")
              .select("total_quantity_on_hand, stock_status, product_variants(name, products(name))")
              .eq("business_id", businessId)
              .in("stock_status", ["low_stock", "out_of_stock"])
              .limit(1);

            if (lowStock && lowStock.length > 0) {
              const ls = lowStock[0];
              const p = ls.product_variants as any;
              const prodName = p?.products?.name || "Product";
              const packName = p?.name || "";
              const rem = Number(ls.total_quantity_on_hand) || 0;
              await sendPushToAllDevices(auth.db, businessId, {
                title: `⚠️ Stock Alert: ${prodName} ${packName}`,
                body: `Only ${rem} units remaining in stock!`,
                url: "/inventory",
                tag: `stock-low-auto`,
                requireInteraction: true,
              });
            }
          } catch (e) {
            console.warn("Delivery push error:", e);
          }
        })();

        return NextResponse.json({
          success: true,
          status: "delivered",
          order_id: orderId,
          stock_deducted: true,
          movements_created: movementRows.length,
          linked_invoice: linkedInvoice,
        });
      }

      // No order items — just update status
      await auth.db.from("orders").update({ status: "delivered", updated_at: new Date().toISOString() }).eq("id", orderId).eq("business_id", businessId);
      return NextResponse.json({ success: true, status: "delivered", order_id: orderId, stock_deducted: false });
    }

    // ── CANCELLED: revert delivery stock movements + cancel linked draft invoice ─
    if (newStatus === "cancelled") {
      // Reverse any delivery stock movements (reference_type has sequence suffixes like order_delivery:1, order_delivery_combo:...)
      if (order.delivery_stock_deducted) {
        await auth.db
          .from("stock_movements")
          .delete()
          .eq("reference_id", orderId)
          .eq("business_id", businessId)
          .like("reference_type", "order_delivery%");
      }

      // Cancel linked draft invoices (don't touch finalized ones)
      await auth.db
        .from("invoices")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("order_id", orderId)
        .eq("business_id", businessId)
        .eq("status", "draft");

      const { error: updErr } = await auth.db
        .from("orders")
        .update({ status: "cancelled", delivery_stock_deducted: false, updated_at: new Date().toISOString() })
        .eq("id", orderId)
        .eq("business_id", businessId);

      if (updErr) {
        return NextResponse.json({ success: false, error: updErr.message }, { status: 400 });
      }

      // Trigger real-time mobile push notification
      (async () => {
        try {
          const { data: custRow } = await auth.db
            .from("customers")
            .select("name, shop_name")
            .eq("id", order.customer_id)
            .maybeSingle();
          const custName = custRow?.shop_name || custRow?.name || "Customer";
          const { sendPushToAllDevices } = await import("@/lib/notifications/push");
          await sendPushToAllDevices(auth.db, businessId, {
            title: `❌ Cancelled: ${custName}`,
            body: `${order.order_number} cancelled${order.delivery_stock_deducted ? " • Stock restored to inventory" : ""}`,
            url: `/orders/${orderId}`,
            tag: `order-cancelled-${orderId}`,
          });
        } catch (e) {
          console.warn("Cancel push error:", e);
        }
      })();

      return NextResponse.json({
        success: true,
        status: "cancelled",
        order_id: orderId,
        stock_reverted: order.delivery_stock_deducted,
      });
    }

    // ── ALL OTHER STATUS CHANGES: simple update ──────────────────────────
    const { error: updErr } = await auth.db
      .from("orders")
      .update({ status: newStatus as any, updated_at: new Date().toISOString() })
      .eq("id", orderId)
      .eq("business_id", businessId);

    if (updErr) {
      return NextResponse.json({ success: false, error: updErr.message }, { status: 400 });
    }

    if (newStatus === "confirmed") {
      (async () => {
        try {
          const { data: custRow } = await auth.db
            .from("customers")
            .select("name, shop_name")
            .eq("id", order.customer_id)
            .maybeSingle();
          const custName = custRow?.shop_name || custRow?.name || "Customer";
          const { data: ordItems } = await auth.db
            .from("order_items")
            .select("quantity, unit_price, product_variants(name, products(name))")
            .eq("order_id", orderId);

          const itemsList = ordItems || [];
          const orderTotal =
            itemsList.reduce(
              (s: number, it: any) => s + Number(it.quantity || 0) * Number(it.unit_price || 0),
              0
            ) + packagingCharge;
          const itemsSummary = itemsList
            .slice(0, 2)
            .map((it: any) => `${it.quantity}× ${it.product_variants?.products?.name || "Item"}`)
            .join(", ") + (itemsList.length > 2 ? ` +${itemsList.length - 2} more` : "");

          const { sendPushToAllDevices } = await import("@/lib/notifications/push");
          const { formatINR } = await import("@/lib/formatting/currency");
          await sendPushToAllDevices(auth.db, businessId, {
            title: `📋 Order Confirmed: ${custName} (${formatINR(orderTotal)})`,
            body: `${order.order_number} • ${itemsSummary} • Awaiting delivery`,
            url: `/orders/${orderId}`,
            tag: `order-confirmed-${orderId}`,
            requireInteraction: true,
          });
        } catch (e) {
          console.warn("Confirmed push error:", e);
        }
      })();
    }

    return NextResponse.json({ success: true, status: newStatus, order_id: orderId });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update order" },
      { status: 500 }
    );
  }
}
