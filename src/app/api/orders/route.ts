import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import { orderDateToCreatedAtIso, toIstYMD } from "@/lib/formatting/dates";
import {
  formatDocumentNotes,
  type StockDeductionSource,
} from "@/lib/orders/order-packaging";

interface OrderLineInput {
  product_variant_id: string;
  quantity: number;
  unit_price: number;
  stock_source?: StockDeductionSource;
  line_packaging_total?: number;
}

export async function POST(request: NextRequest) {
  let createdOrderId: string | null = null;
  let dbClient: Awaited<ReturnType<typeof getAuthenticatedRouteDb>> | null = null;

  try {
    const auth = await getAuthenticatedRouteDb();
    dbClient = auth;
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status }
      );
    }

    const businessId = auth.session.businessId;
    const body = await request.json();

    const customerId =
      typeof body?.customer_id === "string" ? body.customer_id.trim() : "";
    const status = body?.status === "draft" ? "draft" : "confirmed";
    const rawOrderDate =
      typeof body?.order_date === "string" ? body.order_date.trim() : "";
    const customCreatedAt =
      rawOrderDate && rawOrderDate !== toIstYMD()
        ? orderDateToCreatedAtIso(rawOrderDate)
        : null;
    const rawNotes =
      typeof body?.notes === "string" && body.notes.trim()
        ? body.notes.trim()
        : null;
    const rawPkg = Number(body?.packaging_charge);
    const packagingCharge = Number.isFinite(rawPkg) && rawPkg > 0 ? Math.round(rawPkg * 100) / 100 : 0;
    const notes = formatDocumentNotes({ packagingCharge, rawNotes });
    const rawItems: OrderLineInput[] = Array.isArray(body?.items)
      ? body.items
      : [];

    if (!customerId) {
      return NextResponse.json(
        { success: false, error: "Customer is required." },
        { status: 400 }
      );
    }

    if (
      rawItems.length === 0 ||
      rawItems.some(
        (item) =>
          !item?.product_variant_id ||
          !(Number(item.quantity) > 0) ||
          Number(item.unit_price) < 0
      )
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Order requires at least one item with positive quantity.",
        },
        { status: 400 }
      );
    }

    const { data: orderNumberData, error: seqErr } = await auth.db.rpc(
      "next_order_number",
      { p_business_id: businessId }
    );

    if (seqErr || !orderNumberData) {
      return NextResponse.json(
        {
          success: false,
          error:
            seqErr?.message || "Could not allocate sequential order number.",
        },
        { status: 500 }
      );
    }

    const orderNumber = String(orderNumberData);

    const insertOrderPayload: {
      business_id: string;
      customer_id: string;
      order_number: string;
      status: "draft" | "confirmed";
      notes: string | null;
      created_at?: string;
    } = {
      business_id: businessId,
      customer_id: customerId,
      order_number: orderNumber,
      status,
      notes,
    };
    if (customCreatedAt) {
      insertOrderPayload.created_at = customCreatedAt;
    }

    const { data: insertedOrder, error: orderErr } = await auth.db
      .from("orders")
      .insert(insertOrderPayload)
      .select("*")
      .single();

    if (orderErr || !insertedOrder) {
      return NextResponse.json(
        {
          success: false,
          error: orderErr?.message || "Failed to create order.",
        },
        { status: 400 }
      );
    }

    createdOrderId = insertedOrder.id;

    const itemRows = rawItems.map((item) => ({
      business_id: businessId,
      order_id: insertedOrder.id,
      product_variant_id: String(item.product_variant_id),
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price) || 0,
    }));

    const { data: insertedItems, error: itemsErr } = await auth.db
      .from("order_items")
      .insert(itemRows)
      .select("id, product_variant_id");

    if (itemsErr) {
      await auth.db.from("orders").delete().eq("id", insertedOrder.id);
      createdOrderId = null;
      return NextResponse.json(
        {
          success: false,
          error: itemsErr.message || "Failed to save order line items.",
        },
        { status: 400 }
      );
    }

    const stockSources: Record<string, StockDeductionSource> = {};
    const linePackagingTotals: Record<string, number> = {};
    (insertedItems || []).forEach((row: { id: string; product_variant_id: string }, idx: number) => {
      const src = rawItems[idx]?.stock_source;
      if (src === "ready_made" || src === "bulk") {
        stockSources[row.id] = src;
        stockSources[`#${idx}:${row.product_variant_id}`] = src;
      }
      const linePkg = Number(rawItems[idx]?.line_packaging_total);
      if (Number.isFinite(linePkg) && linePkg > 0) {
        const roundedPkg = Math.round(linePkg * 100) / 100;
        linePackagingTotals[row.id] = roundedPkg;
        linePackagingTotals[`#${idx}:${row.product_variant_id}`] = roundedPkg;
      }
    });

    if (Object.keys(stockSources).length > 0 || Object.keys(linePackagingTotals).length > 0) {
      const updatedNotes = formatDocumentNotes({
        packagingCharge,
        stockSources,
        linePackagingTotals,
        rawNotes,
      });
      await auth.db
        .from("orders")
        .update({ notes: updatedNotes })
        .eq("id", insertedOrder.id)
        .eq("business_id", businessId);
      insertedOrder.notes = updatedNotes;
    }

    // Trigger real-time mobile push notification
    (async () => {
      try {
        const [{ data: custRow }, { data: variantsData }] = await Promise.all([
          auth.db
            .from("customers")
            .select("name, shop_name")
            .eq("id", customerId)
            .maybeSingle(),
          auth.db
            .from("product_variants")
            .select("id, name, pack_size, products(name)")
            .in("id", rawItems.map((i) => i.product_variant_id)),
        ]);

        const custName = custRow?.shop_name || custRow?.name || "Customer";
        const vMap = new Map<string, string>();
        for (const v of (variantsData || []) as any[]) {
          const pName = v.products?.name || "Item";
          const pSize = v.pack_size || v.name || "";
          vMap.set(v.id, pSize ? `${pName} (${pSize})` : pName);
        }

        const itemsTotal = rawItems.reduce(
          (s, it) => s + (Number(it.quantity) || 0) * (Number(it.unit_price) || 0),
          0
        );
        const orderTotal = itemsTotal + packagingCharge;

        const itemsSummary = rawItems
          .slice(0, 3)
          .map((it) => `${it.quantity}× ${vMap.get(it.product_variant_id) || "Item"}`)
          .join(", ") + (rawItems.length > 3 ? ` +${rawItems.length - 3} more` : "");

        const { sendPushToAllDevices } = await import("@/lib/notifications/push");
        const { formatINR } = await import("@/lib/formatting/currency");

        await sendPushToAllDevices(auth.db, businessId, {
          title: `📦 New Order: ${custName} (${formatINR(orderTotal)})`,
          body: `${orderNumber} • ${itemsSummary} • ${status.toUpperCase()}`,
          url: `/orders/${insertedOrder.id}`,
          tag: `order-${insertedOrder.id}`,
          requireInteraction: true,
        });
      } catch (pushErr) {
        console.warn("Could not dispatch order push notification:", pushErr);
      }
    })();

    return NextResponse.json(
      {
        success: true,
        order: insertedOrder,
      },
      { status: 201 }
    );
  } catch (err: any) {
    if (createdOrderId && dbClient?.ok) {
      await dbClient.db.from("orders").delete().eq("id", createdOrderId);
    }
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to create order" },
      { status: 500 }
    );
  }
}

