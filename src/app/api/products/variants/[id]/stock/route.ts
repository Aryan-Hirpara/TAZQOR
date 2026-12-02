import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import { reconcileVariantStockLevel } from "@/lib/inventory/variant-stock";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id: variantId } = await context.params;
    const body = await request.json();
    const targetStockRaw = Number(body?.target_stock);

    if (!Number.isFinite(targetStockRaw) || targetStockRaw < 0) {
      return NextResponse.json(
        { success: false, error: "Stock quantity must be zero or greater." },
        { status: 400 }
      );
    }

    const { data: variant, error: varErr } = await auth.db
      .from("product_variants")
      .select("id, sku, pack_size, cost_price, business_id, products(name)")
      .eq("id", variantId)
      .eq("business_id", auth.session.businessId)
      .maybeSingle();

    if (varErr) {
      return NextResponse.json({ success: false, error: varErr.message }, { status: 400 });
    }
    if (!variant) {
      return NextResponse.json(
        { success: false, error: "Pack size variant not found." },
        { status: 404 }
      );
    }

    const prodRel = Array.isArray((variant as any).products)
      ? (variant as any).products[0]
      : (variant as any).products;

    const unitCost =
      body?.cost_price !== undefined
        ? Number(body.cost_price) || 0
        : Number(variant.cost_price) || 0;

    const result = await reconcileVariantStockLevel({
      db: auth.db,
      businessId: auth.session.businessId,
      variantId,
      variantSku: body?.sku || variant.sku,
      productName: prodRel?.name,
      packSize: variant.pack_size,
      unitCost,
      targetStock: targetStockRaw,
      openingNote: "Opening stock recorded from Products catalog",
      increaseNote: "Stock increase recorded from Products catalog",
      decreaseReason: "Manual stock adjustment from Products catalog",
    });

    if (!result.ok) {
      return NextResponse.json(
        { success: false, error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json({
      success: true,
      previous_stock: result.previousStock,
      current_stock: result.currentStock,
      changed: result.changed,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update stock balance" },
      { status: 500 }
    );
  }
}

