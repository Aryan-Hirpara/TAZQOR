import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import { deleteOrderAndRecoverStock } from "@/lib/supabase/document-cleanup";
import { orderDateToCreatedAtIso, toIstYMD } from "@/lib/formatting/dates";
import { round2 } from "@/lib/calculations/money";
import {
  allocateStockForOrderItems,
  buildOrderDeliveryMovementRows,
  syncDraftInvoiceForOrder,
  type RecoverableStockMovementRow,
  type SyncOrderItemRow,
} from "@/lib/orders/order-server-sync";
import {
  formatDocumentNotes,
  parseOrderDocumentMetadata,
  type StockDeductionSource,
} from "@/lib/orders/order-packaging";

const VALID_STATUSES = [
  "draft",
  "confirmed",
  "processing",
  "dispatched",
  "delivered",
  "cancelled",
] as const;

interface OrderEditLineInput {
  product_variant_id: string;
  quantity: number;
  unit_price: number;
  discount_percent?: number;
  stock_source?: StockDeductionSource;
  line_packaging_total?: number;
}

function buildLineMetadataMaps(
  insertedItems: Array<{ id: string; product_variant_id: string }>,
  rawItems: OrderEditLineInput[]
): {
  stockSources: Record<string, StockDeductionSource>;
  linePackagingTotals: Record<string, number>;
} {
  const stockSources: Record<string, StockDeductionSource> = {};
  const linePackagingTotals: Record<string, number> = {};

  insertedItems.forEach((row, idx) => {
    const src = rawItems[idx]?.stock_source;
    if (src === "ready_made" || src === "bulk") {
      stockSources[row.id] = src;
      stockSources[`#${idx}:${row.product_variant_id}`] = src;
    }
    const linePkg = Number(rawItems[idx]?.line_packaging_total);
    if (Number.isFinite(linePkg) && linePkg > 0) {
      const rounded = round2(linePkg);
      linePackagingTotals[row.id] = rounded;
      linePackagingTotals[`#${idx}:${row.product_variant_id}`] = rounded;
    }
  });

  return { stockSources, linePackagingTotals };
}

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
// PUT — full order edit (customer, date, status, notes, items, prices, packaging)
// ============================================================
export async function PUT(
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

    const customerId =
      typeof body?.customer_id === "string" ? body.customer_id.trim() : "";
    const newStatus =
      typeof body?.status === "string" ? body.status.trim() : "";
    const rawOrderDate =
      typeof body?.order_date === "string" ? body.order_date.trim() : "";
    const rawNotes =
      typeof body?.notes === "string" && body.notes.trim()
        ? body.notes.trim()
        : null;
    const rawItems: OrderEditLineInput[] = Array.isArray(body?.items)
      ? body.items
      : [];

    if (!customerId) {
      return NextResponse.json(
        { success: false, error: "Customer is required." },
        { status: 400 }
      );
    }
    if (!newStatus || !VALID_STATUSES.includes(newStatus as (typeof VALID_STATUSES)[number])) {
      return NextResponse.json(
        { success: false, error: `Invalid order status: "${newStatus}".` },
        { status: 400 }
      );
    }
    if (
      rawItems.length === 0 ||
      rawItems.some(
        (it) =>
          !it?.product_variant_id ||
          !(Number(it.quantity) > 0) ||
          Number(it.unit_price) < 0
      )
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Order requires at least one item with positive quantity and non-negative price.",
        },
        { status: 400 }
      );
    }

    const [{ data: order, error: ordErr }, { data: linkedInvoices }] = await Promise.all([
      auth.db
        .from("orders")
        .select(
          "id, order_number, status, delivery_stock_deducted, customer_id, notes, created_at, order_items(id, product_variant_id, quantity, unit_price, discount_percent)"
        )
        .eq("id", orderId)
        .eq("business_id", businessId)
        .maybeSingle(),
      auth.db
        .from("invoices")
        .select("id, invoice_number, status")
        .eq("order_id", orderId)
        .eq("business_id", businessId)
        .neq("status", "cancelled"),
    ]);

    if (ordErr) {
      return NextResponse.json({ success: false, error: ordErr.message }, { status: 400 });
    }
    if (!order) {
      return NextResponse.json({ success: false, error: "Order not found." }, { status: 404 });
    }

    const existingItems = ((order.order_items || []) as SyncOrderItemRow[]).filter((it) =>
      Boolean(it.product_variant_id)
    );
    const existingMeta = parseOrderDocumentMetadata((order as any).notes);

    const finalizedInv = (linkedInvoices || []).find(
      (inv: { status?: string }) => inv.status === "finalized"
    ) as { id: string; invoice_number?: string; status: string } | undefined;
    const draftInv = (linkedInvoices || []).find(
      (inv: { status?: string }) => inv.status === "draft"
    ) as { id: string; invoice_number?: string; status: string } | undefined;

    const existingOrderDateYmd = toIstYMD(order.created_at);
    const targetOrderDate =
      rawOrderDate && /^\d{4}-\d{2}-\d{2}$/.test(rawOrderDate)
        ? rawOrderDate
        : existingOrderDateYmd;
    const customCreatedAt =
      targetOrderDate !== existingOrderDateYmd
        ? orderDateToCreatedAtIso(targetOrderDate)
        : null;

    if (finalizedInv) {
      const sameCustomer = customerId === order.customer_id;
      const sameStatus = newStatus === order.status;
      const sameItems =
        rawItems.length === existingItems.length &&
        rawItems.every((it, idx) => {
          const ex = existingItems[idx];
          return (
            ex &&
            it.product_variant_id === ex.product_variant_id &&
            Number(it.quantity) === Number(ex.quantity) &&
            round2(Number(it.unit_price) || 0) === round2(Number(ex.unit_price) || 0)
          );
        });

      if (!sameCustomer || !sameStatus || !sameItems) {
        return NextResponse.json(
          {
            success: false,
            error: `Cannot edit customer, items, prices, or status after invoice ${
              finalizedInv.invoice_number || ""
            } is finalized. Date and delivery instructions can still be updated.`,
          },
          { status: 400 }
        );
      }

      const updatedNotes = formatDocumentNotes({
        packagingCharge: existingMeta.packagingCharge,
        stockSources: existingMeta.stockSources,
        linePackagingTotals: existingMeta.linePackagingTotals,
        syncedInvoiceDate: targetOrderDate,
        rawNotes,
      });

      const metaUpdatePayload: Record<string, unknown> = {
        notes: updatedNotes,
        updated_at: new Date().toISOString(),
      };
      if (customCreatedAt) {
        metaUpdatePayload.created_at = customCreatedAt;
      }

      const { error: updMetaErr } = await auth.db
        .from("orders")
        .update(metaUpdatePayload)
        .eq("id", orderId)
        .eq("business_id", businessId);

      if (updMetaErr) {
        return NextResponse.json({ success: false, error: updMetaErr.message }, { status: 400 });
      }

      // Cascade date to linked finalized invoice, payments, and stock movements cleanly via RPC
      const targetTs = orderDateToCreatedAtIso(targetOrderDate);
      const { error: rpcSyncErr } = await auth.db.rpc(
        "sync_order_document_dates" as any,
        {
          p_business_id: businessId,
          p_order_id: orderId,
          p_new_date: targetOrderDate,
        }
      );

      if (rpcSyncErr && targetTs) {
        // Fallback when 20240022 SQL migration hasn't been applied yet:
        // update stock_movements created_at directly; [SyncedDate] in orders.notes
        // synchronizes Dashboard, Reports, Invoices, Bill PDF, Customer Ledger, and Payments.
        await Promise.all([
          auth.db
            .from("stock_movements")
            .update({ created_at: targetTs })
            .eq("reference_id", orderId)
            .eq("business_id", businessId)
            .like("reference_type", "order_delivery%"),
          auth.db
            .from("stock_movements")
            .update({ created_at: targetTs })
            .eq("reference_id", finalizedInv.id)
            .eq("business_id", businessId)
            .eq("movement_type", "sale_out"),
        ]);
      }

      return NextResponse.json({
        success: true,
        order_id: orderId,
        status: order.status,
        metadata_only: true,
        synced_invoice_date: targetOrderDate,
      });
    }

    // Check prior delivery movements so delivered orders can be re-allocated atomically
    let priorMovements: RecoverableStockMovementRow[] = [];
    if (order.delivery_stock_deducted) {
      const { data: prevMoves } = await auth.db
        .from("stock_movements")
        .select("batch_id, quantity")
        .eq("reference_id", orderId)
        .eq("business_id", businessId)
        .like("reference_type", "order_delivery%");
      priorMovements = (prevMoves || []) as RecoverableStockMovementRow[];
    }

    let preAllocResult: Awaited<ReturnType<typeof allocateStockForOrderItems>> | null = null;
    if (newStatus === "delivered") {
      const syntheticItems: SyncOrderItemRow[] = rawItems.map((it, idx) => ({
        id: `tmp-${idx}`,
        product_variant_id: String(it.product_variant_id),
        quantity: Number(it.quantity),
        unit_price: Number(it.unit_price) || 0,
        discount_percent: Number(it.discount_percent) || 0,
      }));
      const syntheticStockSources: Record<string, StockDeductionSource> = {};
      rawItems.forEach((it, idx) => {
        if (it.stock_source === "ready_made" || it.stock_source === "bulk") {
          syntheticStockSources[`tmp-${idx}`] = it.stock_source;
          syntheticStockSources[`#${idx}:${it.product_variant_id}`] = it.stock_source;
        }
      });

      preAllocResult = await allocateStockForOrderItems({
        db: auth.db,
        businessId,
        orderId,
        orderItems: syntheticItems,
        stockSources: syntheticStockSources,
        extraRecoverableMovements: priorMovements,
      });

      if (!preAllocResult.ok) {
        return NextResponse.json(
          { success: false, error: preAllocResult.error },
          { status: 400 }
        );
      }
    }

    // Insert new order items first, then clean up old item IDs so failed inserts never lose data
    const newItemRows = rawItems.map((it) => ({
      business_id: businessId,
      order_id: orderId,
      product_variant_id: String(it.product_variant_id),
      quantity: Number(it.quantity),
      unit_price: Number(it.unit_price) || 0,
      discount_percent: Number(it.discount_percent) || 0,
    }));

    const { data: insertedItemsData, error: insItemsErr } = await auth.db
      .from("order_items")
      .insert(newItemRows)
      .select("id, product_variant_id, quantity, unit_price, discount_percent");

    if (insItemsErr || !insertedItemsData) {
      return NextResponse.json(
        { success: false, error: insItemsErr?.message || "Failed to update order items." },
        { status: 400 }
      );
    }

    const insertedItems = insertedItemsData as SyncOrderItemRow[];
    const oldItemIds = existingItems.map((it) => it.id);
    if (oldItemIds.length > 0) {
      await auth.db
        .from("order_items")
        .delete()
        .in("id", oldItemIds)
        .eq("business_id", businessId);
    }

    if (order.delivery_stock_deducted) {
      await auth.db
        .from("stock_movements")
        .delete()
        .eq("reference_id", orderId)
        .eq("business_id", businessId)
        .like("reference_type", "order_delivery%");
    }

    const { stockSources, linePackagingTotals } = buildLineMetadataMaps(insertedItems, rawItems);
    const shouldCarrySyncedDate = Boolean(draftInv || newStatus === "delivered");
    const updatedNotes = formatDocumentNotes({
      packagingCharge: 0,
      stockSources,
      linePackagingTotals,
      syncedInvoiceDate: shouldCarrySyncedDate
        ? targetOrderDate
        : existingMeta.syncedInvoiceDate,
      rawNotes,
    });
    const parsedUpdatedMeta = parseOrderDocumentMetadata(updatedNotes);

    if (newStatus === "delivered" && preAllocResult?.ok && preAllocResult.movements.length > 0) {
      const movementRows = buildOrderDeliveryMovementRows({
        businessId,
        orderId,
        orderItems: insertedItems,
        movements: preAllocResult.movements,
        createdAtIso:
          targetOrderDate !== toIstYMD()
            ? orderDateToCreatedAtIso(targetOrderDate)
            : null,
      });
      if (movementRows.length > 0) {
        const { error: movErr } = await auth.db.from("stock_movements").insert(movementRows);
        if (movErr) {
          return NextResponse.json({ success: false, error: movErr.message }, { status: 400 });
        }
      }
    }

    const orderUpdatePayload: Record<string, unknown> = {
      customer_id: customerId,
      status: newStatus,
      notes: updatedNotes,
      delivery_stock_deducted: newStatus === "delivered" && insertedItems.length > 0,
      updated_at: new Date().toISOString(),
    };
    if (customCreatedAt) {
      orderUpdatePayload.created_at = customCreatedAt;
    }

    const { error: updOrderErr } = await auth.db
      .from("orders")
      .update(orderUpdatePayload)
      .eq("id", orderId)
      .eq("business_id", businessId);

    if (updOrderErr) {
      return NextResponse.json({ success: false, error: updOrderErr.message }, { status: 400 });
    }

    let linkedInvoice: { id: string; invoice_number: string; status: string } | null = null;
    if (newStatus === "cancelled" && draftInv) {
      await auth.db
        .from("invoices")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("id", draftInv.id)
        .eq("business_id", businessId);
    } else if (draftInv || newStatus === "delivered") {
      linkedInvoice = await syncDraftInvoiceForOrder({
        db: auth.db,
        businessId,
        orderId,
        customerId,
        orderItems: insertedItems,
        variantsMeta: preAllocResult?.ok ? preAllocResult.variantsMeta : undefined,
        packagingCharge: parsedUpdatedMeta.packagingCharge,
        stockSources: parsedUpdatedMeta.stockSources,
        linePackagingTotals: parsedUpdatedMeta.linePackagingTotals,
        cleanNotes: parsedUpdatedMeta.cleanNotes,
        existingDraftInvoiceId: draftInv?.id || null,
        orderDate: targetOrderDate,
        syncedInvoiceDate: targetOrderDate,
      });
    }

    return NextResponse.json({
      success: true,
      order_id: orderId,
      status: newStatus,
      linked_invoice: linkedInvoice,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update order" },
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

    if (!newStatus || !VALID_STATUSES.includes(newStatus as (typeof VALID_STATUSES)[number])) {
      return NextResponse.json(
        { success: false, error: `Invalid status: "${newStatus}".` },
        { status: 400 }
      );
    }

    const { data: order, error: ordErr } = await auth.db
      .from("orders")
      .select(
        "id, order_number, status, delivery_stock_deducted, customer_id, notes, created_at, order_items(id, product_variant_id, quantity, unit_price, discount_percent)"
      )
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

    if (previousStatus === newStatus) {
      return NextResponse.json({ success: true, status: newStatus, order_id: orderId });
    }

    // ── DELIVERED: deduct stock + create draft invoice ──────────────────
    if (newStatus === "delivered" && !order.delivery_stock_deducted) {
      const orderItems: SyncOrderItemRow[] = (order.order_items || []).filter(
        (it: any) => Boolean(it.product_variant_id)
      );

      if (orderItems.length > 0) {
        const allocRes = await allocateStockForOrderItems({
          db: auth.db,
          businessId,
          orderId,
          orderItems,
          stockSources,
        });

        if (!allocRes.ok) {
          return NextResponse.json(
            { success: false, error: allocRes.error },
            { status: 400 }
          );
        }

        const orderYmd = toIstYMD(order.created_at);
        const orderCreatedIso =
          orderYmd !== toIstYMD() ? orderDateToCreatedAtIso(orderYmd) : null;
        const movementRows = buildOrderDeliveryMovementRows({
          businessId,
          orderId,
          orderItems,
          movements: allocRes.movements,
          createdAtIso: orderCreatedIso,
        });

        if (movementRows.length > 0) {
          const { error: movErr } = await auth.db.from("stock_movements").insert(movementRows);
          if (movErr) {
            return NextResponse.json({ success: false, error: movErr.message }, { status: 400 });
          }
        }

        const { error: updOrdErr } = await auth.db
          .from("orders")
          .update({
            status: "delivered",
            delivery_stock_deducted: true,
            updated_at: new Date().toISOString(),
          })
          .eq("id", orderId)
          .eq("business_id", businessId);

        if (updOrdErr) {
          await auth.db
            .from("stock_movements")
            .delete()
            .eq("reference_id", orderId)
            .eq("business_id", businessId)
            .like("reference_type", "order_delivery%");
          return NextResponse.json({ success: false, error: updOrdErr.message }, { status: 400 });
        }

        const { data: existingInv } = await auth.db
          .from("invoices")
          .select("id")
          .eq("order_id", orderId)
          .eq("business_id", businessId)
          .neq("status", "cancelled")
          .maybeSingle();

        let linkedInvoice: { id: string; invoice_number: string; status: string } | null = null;
        if (!existingInv) {
          linkedInvoice = await syncDraftInvoiceForOrder({
            db: auth.db,
            businessId,
            orderId,
            customerId: order.customer_id,
            orderItems,
            variantsMeta: allocRes.variantsMeta,
            packagingCharge,
            stockSources,
            linePackagingTotals,
            cleanNotes,
            orderDate: orderYmd,
            syncedInvoiceDate: orderYmd,
          });
        } else {
          linkedInvoice = { id: existingInv.id, invoice_number: "", status: "draft" };
        }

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
            const itemsSummary =
              (orderItems || [])
                .slice(0, 2)
                .map((it: any) => `${it.quantity}× ${it.product_variants?.products?.name || "Item"}`)
                .join(", ") +
              ((orderItems || []).length > 2 ? ` +${(orderItems || []).length - 2} more` : "");

            const { sendPushToAllDevices } = await import("@/lib/notifications/push");
            const { formatINR } = await import("@/lib/formatting/currency");

            await sendPushToAllDevices(auth.db, businessId, {
              title: `🚚 Delivered: ${custName} (${formatINR(orderTotal)})`,
              body: `${order.order_number} • ${itemsSummary} • Stock deducted & bill created`,
              url: `/orders/${orderId}`,
              tag: `order-delivered-${orderId}`,
              requireInteraction: true,
            });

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

      await auth.db
        .from("orders")
        .update({ status: "delivered", updated_at: new Date().toISOString() })
        .eq("id", orderId)
        .eq("business_id", businessId);
      return NextResponse.json({
        success: true,
        status: "delivered",
        order_id: orderId,
        stock_deducted: false,
      });
    }

    // ── CANCELLED: revert delivery stock movements + cancel linked draft invoice ─
    if (newStatus === "cancelled") {
      if (order.delivery_stock_deducted) {
        await auth.db
          .from("stock_movements")
          .delete()
          .eq("reference_id", orderId)
          .eq("business_id", businessId)
          .like("reference_type", "order_delivery%");
      }

      await auth.db
        .from("invoices")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("order_id", orderId)
        .eq("business_id", businessId)
        .eq("status", "draft");

      const { error: updErr } = await auth.db
        .from("orders")
        .update({
          status: "cancelled",
          delivery_stock_deducted: false,
          updated_at: new Date().toISOString(),
        })
        .eq("id", orderId)
        .eq("business_id", businessId);

      if (updErr) {
        return NextResponse.json({ success: false, error: updErr.message }, { status: 400 });
      }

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
            body: `${order.order_number} cancelled${
              order.delivery_stock_deducted ? " • Stock restored to inventory" : ""
            }`,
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
          const itemsSummary =
            itemsList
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
