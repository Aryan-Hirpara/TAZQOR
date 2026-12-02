import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import {
  ComboRecipeItem,
  encodeComboRecipe,
} from "@/lib/products/combo-pack";
import { mapProductRecordToEditorSource } from "@/lib/products/product-editor";
import { buildBaseProductSku } from "@/lib/identifiers/codes";
import { reconcileVariantStockLevel } from "@/lib/inventory/variant-stock";
import {
  purgeVariantsBottomUp,
  variantsHaveOrderOrInvoiceRefs,
} from "@/lib/supabase/product-cleanup";
import { isBulkLiquidVariant } from "@/lib/products/variant-category";

interface VariantSaveInput {
  id?: string;
  pack_size: string;
  name: string;
  sku: string;
  cost_price: number;
  selling_price: number;
  tax_rate?: number;
  reorder_level?: number;
  opening_stock?: number;
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id } = await context.params;
    const businessId = auth.session.businessId;

    const { data: prod, error } = await auth.db
      .from("products")
      .select("*, categories(name), product_variants(*, tax_rates(rate))")
      .eq("id", id)
      .eq("business_id", businessId)
      .neq("status", "archived")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
    if (!prod) {
      return NextResponse.json({ success: false, error: "Product not found." }, { status: 404 });
    }

    const rawVariants = (prod.product_variants || []) as any[];
    const variantIds = rawVariants.map((v) => v.id).filter(Boolean);

    const [{ data: stockRows }, comboRes] = await Promise.all([
      variantIds.length > 0
        ? auth.db
            .from("v_stock_summary")
            .select("product_variant_id, total_quantity_on_hand")
            .eq("business_id", businessId)
            .in("product_variant_id", variantIds)
        : Promise.resolve({ data: [] as any[] }),
      variantIds.length > 0
        ? auth.db
            .from("combo_pack_items" as any)
            .select("component_variant_id, quantity")
            .eq("business_id", businessId)
            .in("combo_variant_id", variantIds)
        : Promise.resolve({ data: [] as any[], error: null }),
    ]);

    return NextResponse.json({
      success: true,
      product: mapProductRecordToEditorSource({
        prod,
        stockRows,
        comboRows: comboRes.data,
        comboQueryError: comboRes.error,
      }),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load product" },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id } = await context.params;
    const businessId = auth.session.businessId;
    const body = await request.json();

    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const comboItems = Array.isArray(body?.combo_items)
      ? (body.combo_items as ComboRecipeItem[])
      : [];
    const hasComboRecipe = comboItems.length > 0;
    const baseSku =
      typeof body?.sku === "string" && body.sku.trim()
        ? body.sku.trim().toUpperCase()
        : buildBaseProductSku(name, { isCombo: hasComboRecipe });
    const hsn = typeof body?.hsn === "string" && body.hsn.trim() ? body.hsn.trim() : null;
    const description =
      typeof body?.description === "string" && body.description.trim()
        ? body.description.trim()
        : null;
    const categoryId =
      typeof body?.category_id === "string" && body.category_id.trim()
        ? body.category_id.trim()
        : null;
    const variants = Array.isArray(body?.variants)
      ? (body.variants as VariantSaveInput[])
      : [];

    if (!name || !baseSku) {
      return NextResponse.json(
        { success: false, error: "Product name and base SKU are required." },
        { status: 400 }
      );
    }

    const { data: existingProd, error: fetchErr } = await auth.db
      .from("products")
      .select("id, sku, product_variants(id, sku, name)")
      .eq("id", id)
      .eq("business_id", businessId)
      .neq("status", "archived")
      .maybeSingle();

    if (fetchErr) {
      return NextResponse.json({ success: false, error: fetchErr.message }, { status: 400 });
    }
    if (!existingProd) {
      return NextResponse.json({ success: false, error: "Product not found." }, { status: 404 });
    }

    const existingVariants = ((existingProd as any).product_variants || []) as Array<{
      id: string;
      sku: string;
      name: string;
    }>;
    const existingIdSet = new Set(existingVariants.map((v) => v.id));
    const existingSkuById = new Map(
      existingVariants.map((v) => [v.id, String(v.sku || "").trim().toUpperCase()])
    );

    // Validate submitted SKUs don't duplicate each other or another active product
    const normalizedSkus = new Set<string>();
    for (const v of variants) {
      const s = String(v.sku || "").trim().toUpperCase();
      if (!s) {
        return NextResponse.json(
          { success: false, error: "Every package variant must have a SKU." },
          { status: 400 }
        );
      }
      if (normalizedSkus.has(s)) {
        return NextResponse.json(
          { success: false, error: `Duplicate variant SKU "${s}" in product form.` },
          { status: 400 }
        );
      }
      normalizedSkus.add(s);
    }

    const { data: catalogSkuRows } = await auth.db
      .from("product_variants")
      .select("id, sku, product_id, products(id, name, status)")
      .eq("business_id", businessId);

    const activeOtherBySku = new Map<string, string>();
    const archivedBySku = new Map<string, { id: string; sku: string }>();
    for (const row of (catalogSkuRows || []) as any[]) {
      const s = String(row.sku || "").trim().toUpperCase();
      if (!s) continue;
      if (row.products?.status === "archived") {
        archivedBySku.set(s, { id: row.id, sku: row.sku });
      } else if (row.product_id !== id) {
        activeOtherBySku.set(s, row.products?.name || "another product");
      }
    }

    for (const skuCandidate of normalizedSkus) {
      const conflictOwner = activeOtherBySku.get(skuCandidate);
      if (conflictOwner) {
        return NextResponse.json(
          {
            success: false,
            error: `SKU "${skuCandidate}" is already used by "${conflictOwner}". Please choose a unique variant SKU.`,
          },
          { status: 400 }
        );
      }
      const archivedMatch = archivedBySku.get(skuCandidate);
      if (archivedMatch) {
        await auth.db
          .from("product_variants")
          .update({ sku: `${archivedMatch.sku}~ARC-${Date.now().toString().slice(-6)}` })
          .eq("id", archivedMatch.id);
      }
    }

    // Determine removed existing variants (in DB on this product, omitted from submitted variants)
    const keptExistingIds = new Set(
      variants.map((v) => v.id).filter((vid): vid is string => Boolean(vid && existingIdSet.has(vid)))
    );
    const removedVariants = existingVariants.filter((v) => !keptExistingIds.has(v.id));

    const safeToPurgeIds: string[] = [];
    const referencedBulkIdsToZero: string[] = [];
    const blockedPackageLabels: string[] = [];

    for (const rv of removedVariants) {
      const hasRefs = await variantsHaveOrderOrInvoiceRefs(auth.db, businessId, [rv.id]);
      if (!hasRefs) {
        safeToPurgeIds.push(rv.id);
      } else if (isBulkLiquidVariant({ sku: rv.sku, name: rv.name })) {
        referencedBulkIdsToZero.push(rv.id);
      } else {
        blockedPackageLabels.push(rv.sku || rv.name || rv.id);
      }
    }

    if (blockedPackageLabels.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot remove package(s) ${blockedPackageLabels.join(", ")} because they are used in existing orders or invoices. Keep them in Section 2 (you can remove their stock from Section 1 instead).`,
        },
        { status: 409 }
      );
    }

    // Update product metadata & encoded tier pricing / combo recipe
    const rawTierPricing =
      typeof body?.tier_pricing === "string" ? body.tier_pricing.trim() : null;
    const encodedImageUrl = hasComboRecipe ? encodeComboRecipe(comboItems) : rawTierPricing;

    const { error: updProdErr } = await auth.db
      .from("products")
      .update({
        name,
        sku: baseSku,
        hsn,
        description,
        category_id: categoryId,
        image_url: encodedImageUrl,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("business_id", businessId);

    if (updProdErr) {
      return NextResponse.json({ success: false, error: updProdErr.message }, { status: 400 });
    }

    // Purge safely unreferenced variants first so SKUs are freed before updating/inserting
    if (safeToPurgeIds.length > 0) {
      const purgeRes = await purgeVariantsBottomUp(auth.db, businessId, safeToPurgeIds);
      if (purgeRes.error) {
        return NextResponse.json({ success: false, error: purgeRes.error }, { status: 400 });
      }
    }

    // Zero out any referenced bulk variant when user toggled "I have bulk liquid" off
    for (const bulkId of referencedBulkIdsToZero) {
      const zeroRes = await reconcileVariantStockLevel({
        db: auth.db,
        businessId,
        variantId: bulkId,
        targetStock: 0,
        decreaseReason: "Bulk liquid unchecked in product editor",
      });
      if (!zeroRes.ok) {
        return NextResponse.json({ success: false, error: zeroRes.error }, { status: zeroRes.status });
      }
    }

    // Resolve tax rate IDs
    const { data: taxRates } = await auth.db
      .from("tax_rates")
      .select("id, rate")
      .eq("business_id", businessId);
    const rateMap = new Map<number, string>();
    let defaultTaxRateId: string | null = null;
    for (const tr of taxRates || []) {
      rateMap.set(Number(tr.rate), tr.id);
      if (Number(tr.rate) === 18) defaultTaxRateId = tr.id;
    }

    // Upsert variants and reconcile on-hand stock for single products
    const activeComboVariantIds: string[] = [];
    for (const v of variants) {
      const packSize = (v.pack_size || v.name || "Standard").trim();
      const varName = (v.name || v.pack_size || "Standard").trim();
      const skuUpper = String(v.sku || "").trim().toUpperCase();
      const taxRateId = rateMap.get(Number(v.tax_rate ?? 18)) ?? defaultTaxRateId;
      const costPrice = Math.max(0, Number(v.cost_price) || 0);
      const sellingPrice = Math.max(0, Number(v.selling_price) || 0);
      const targetStock = Math.max(0, Number(v.opening_stock) || 0);

      let targetVariantId = v.id && existingIdSet.has(v.id) ? v.id : undefined;
      let effectiveSku = skuUpper;

      if (targetVariantId) {
        effectiveSku = existingSkuById.get(targetVariantId) || skuUpper;
        const { error: varUpdErr } = await auth.db
          .from("product_variants")
          .update({
            pack_size: packSize,
            name: varName,
            cost_price: costPrice,
            selling_price: sellingPrice,
            tax_rate_id: taxRateId,
          })
          .eq("id", targetVariantId)
          .eq("business_id", businessId);

        if (varUpdErr) {
          return NextResponse.json({ success: false, error: varUpdErr.message }, { status: 400 });
        }
      } else {
        const { data: insertedVar, error: varInsErr } = await auth.db
          .from("product_variants")
          .insert({
            product_id: id,
            business_id: businessId,
            pack_size: packSize,
            name: varName,
            sku: skuUpper,
            cost_price: costPrice,
            selling_price: sellingPrice,
            tax_rate_id: taxRateId,
            reorder_level: Number(v.reorder_level ?? 0) || 0,
          })
          .select("id")
          .single();

        if (varInsErr || !insertedVar) {
          return NextResponse.json(
            { success: false, error: varInsErr?.message || "Failed to save package variant." },
            { status: 400 }
          );
        }
        targetVariantId = insertedVar.id;
      }

      if (targetVariantId) {
        activeComboVariantIds.push(targetVariantId);
        if (!hasComboRecipe) {
          const stockRes = await reconcileVariantStockLevel({
            db: auth.db,
            businessId,
            variantId: targetVariantId,
            variantSku: effectiveSku,
            productName: name,
            packSize,
            unitCost: costPrice,
            targetStock,
            openingNote: "Opening stock recorded from product editor",
            increaseNote: "Stock increased from product editor",
            decreaseReason: "Stock adjusted from product editor",
          });

          if (!stockRes.ok) {
            return NextResponse.json(
              { success: false, error: stockRes.error },
              { status: stockRes.status }
            );
          }
        }
      }
    }

    if (hasComboRecipe && activeComboVariantIds[0]) {
      const comboVarId = activeComboVariantIds[0];
      await auth.db
        .from("combo_pack_items" as any)
        .delete()
        .eq("business_id", businessId)
        .eq("combo_variant_id", comboVarId);

      const recipeRows = comboItems.map((item) => ({
        business_id: businessId,
        combo_product_id: id,
        combo_variant_id: comboVarId,
        component_variant_id: item.variant_id,
        quantity: Math.max(1, Number(item.quantity) || 1),
      }));
      if (recipeRows.length > 0) {
        await auth.db.from("combo_pack_items" as any).insert(recipeRows);
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update product" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id } = await context.params;
    const body = await request.json();
    const { name, sku, hsn, description, category_id } = body || {};

    if (!name?.trim() || !sku?.trim()) {
      return NextResponse.json(
        { success: false, error: "Product name and base SKU are required." },
        { status: 400 }
      );
    }

    const { data, error } = await auth.db
      .from("products")
      .update({
        name: name.trim(),
        sku: sku.trim(),
        hsn: hsn?.trim() || null,
        description: description?.trim() || null,
        category_id: category_id || null,
      })
      .eq("id", id)
      .eq("business_id", auth.session.businessId)
      .select("id");

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
    if (!data || data.length === 0) {
      return NextResponse.json(
        { success: false, error: "Product not found or could not be updated." },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update product" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id } = await context.params;
    const businessId = auth.session.businessId;

    if (auth.isAdmin) {
      const { data: variants } = await auth.db
        .from("product_variants")
        .select("id")
        .eq("business_id", businessId)
        .eq("product_id", id);

      const variantIds = (variants || []).map((v: any) => v.id).filter(Boolean);
      const hasRefs = await variantsHaveOrderOrInvoiceRefs(
        auth.db,
        businessId,
        variantIds
      );

      if (!hasRefs) {
        const purgeRes = await purgeVariantsBottomUp(auth.db, businessId, variantIds);
        if (purgeRes.error) {
          return NextResponse.json(
            { success: false, error: purgeRes.error },
            { status: 400 }
          );
        }

        const { data: deletedProd, error: delProdErr } = await auth.db
          .from("products")
          .delete()
          .eq("id", id)
          .eq("business_id", businessId)
          .select("id");

        if (delProdErr) {
          return NextResponse.json(
            { success: false, error: delProdErr.message },
            { status: 400 }
          );
        }
        if (!deletedProd || deletedProd.length === 0) {
          return NextResponse.json(
            { success: false, error: "Product not found." },
            { status: 404 }
          );
        }

        return NextResponse.json({ success: true, mode: "deleted" });
      }
    }

    const { data, error } = await auth.db
      .from("products")
      .update({ status: "archived" })
      .eq("id", id)
      .eq("business_id", businessId)
      .select("id");

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
    if (!data || data.length === 0) {
      return NextResponse.json(
        { success: false, error: "Product not found or could not be archived." },
        { status: 404 }
      );
    }

    // Release unique SKU constraint on archived variants so base SKUs can be reused cleanly
    const { data: archivedVars } = await auth.db
      .from("product_variants")
      .select("id, sku")
      .eq("business_id", businessId)
      .eq("product_id", id);

    const stamp = Date.now().toString().slice(-6);
    for (const v of archivedVars || []) {
      if (v.sku && !v.sku.includes("~ARC-")) {
        await auth.db
          .from("product_variants")
          .update({ sku: `${v.sku}~ARC-${stamp}` })
          .eq("id", v.id);
      }
    }

    return NextResponse.json({ success: true, mode: "archived" });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to archive product" },
      { status: 500 }
    );
  }
}

