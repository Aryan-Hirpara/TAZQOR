import { NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";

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
    if (!id || !id.trim()) {
      return NextResponse.json({ error: "Fund entry ID is required." }, { status: 400 });
    }

    const { data, error } = await auth.db
      .from("fund_transfers")
      .delete()
      .eq("id", id)
      .eq("business_id", auth.session.businessId)
      .select("id")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json({ error: "Fund entry not found." }, { status: 404 });
    }

    return NextResponse.json({ success: true, id: data.id });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete fund entry." },
      { status: 500 }
    );
  }
}
