import { NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import {
  parseExpenseRow,
  validateExpenseRequestBody,
  type RawExpenseDbRow,
} from "@/lib/expenses/expense-record";
import { executeExpenseWriteWithFallback } from "@/lib/expenses/expense-persistence";

export async function GET() {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { data, error } = await auth.db
      .from("expenses")
      .select("*")
      .eq("business_id", auth.session.businessId)
      .order("expense_date", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const expenses = ((data || []) as RawExpenseDbRow[]).map(parseExpenseRow);
    return NextResponse.json({ expenses });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load expenses" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const validation = validateExpenseRequestBody(body, {
      businessId: auth.session.businessId,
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
        .insert({
          business_id: auth.session.businessId,
          ...payload,
        })
        .select("*")
        .single()
    );

    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || "Failed to record expense" },
        { status: 500 }
      );
    }

    return NextResponse.json({ expense: parseExpenseRow(data) }, { status: 201 });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to record expense" },
      { status: 500 }
    );
  }
}
