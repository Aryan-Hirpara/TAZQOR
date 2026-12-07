import { NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import {
  EXPENSE_BILLS_BUCKET,
  isOwnedBillPath,
  parseExpenseRow,
  validateExpenseRequestBody,
} from "@/lib/expenses/expense-record";
import { executeExpenseWriteWithFallback } from "@/lib/expenses/expense-persistence";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { id } = await context.params;
    const { data: existing, error: fetchErr } = await auth.db
      .from("expenses")
      .select("id, receipt_url")
      .eq("id", id)
      .eq("business_id", auth.session.businessId)
      .maybeSingle();

    if (fetchErr) {
      return NextResponse.json({ error: fetchErr.message }, { status: 500 });
    }
    if (!existing) {
      return NextResponse.json({ error: "Expense not found." }, { status: 404 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const validation = validateExpenseRequestBody(body, {
      businessId: auth.session.businessId,
      defaultReceiptUrl: existing.receipt_url,
    });
    if (!validation.data) {
      return NextResponse.json(
        { error: validation.error || "Invalid expense payload." },
        { status: 400 }
      );
    }

    const { data, error } = await executeExpenseWriteWithFallback(validation.data, (payload) =>
      auth.db
        .from("expenses")
        .update(payload)
        .eq("id", id)
        .eq("business_id", auth.session.businessId)
        .select("*")
        .single()
    );

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || "Failed to update expense" },
        { status: 500 }
      );
    }

    // Delete orphaned bill file from bucket if replaced or cleared
    const previousPath = existing.receipt_url;
    const nextReceiptUrl = validation.data.receipt_url;
    if (
      previousPath &&
      previousPath !== nextReceiptUrl &&
      isOwnedBillPath(previousPath, auth.session.businessId)
    ) {
      await auth.db.storage.from(EXPENSE_BILLS_BUCKET).remove([previousPath]);
    }

    return NextResponse.json({ expense: parseExpenseRow(data) });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update expense" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { id } = await context.params;
    const { data: existing, error: fetchErr } = await auth.db
      .from("expenses")
      .select("id, receipt_url")
      .eq("id", id)
      .eq("business_id", auth.session.businessId)
      .maybeSingle();

    if (fetchErr) {
      return NextResponse.json({ error: fetchErr.message }, { status: 500 });
    }
    if (!existing) {
      return NextResponse.json({ error: "Expense not found." }, { status: 404 });
    }

    const { error: deleteErr } = await auth.db
      .from("expenses")
      .delete()
      .eq("id", id)
      .eq("business_id", auth.session.businessId);

    if (deleteErr) {
      return NextResponse.json({ error: deleteErr.message }, { status: 500 });
    }

    if (existing.receipt_url && isOwnedBillPath(existing.receipt_url, auth.session.businessId)) {
      await auth.db.storage.from(EXPENSE_BILLS_BUCKET).remove([existing.receipt_url]);
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete expense" },
      { status: 500 }
    );
  }
}
