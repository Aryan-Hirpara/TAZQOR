import { NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import {
  type FundTransferRecord,
  validateFundTransferInput,
} from "@/lib/funds/fund-ledger";

interface RawFundTransferRow {
  id: string;
  transfer_type: FundTransferRecord["transfer_type"];
  from_party: FundTransferRecord["from_party"];
  to_party: FundTransferRecord["to_party"];
  amount: number | string;
  transfer_date: string;
  reference?: string | null;
  notes?: string | null;
  created_at?: string;
}

function isMissingFundTransfersTableError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const msg = (error.message || "").toLowerCase();
  return (
    msg.includes("fund_transfers") &&
    (msg.includes("does not exist") || msg.includes("schema cache") || msg.includes("could not find"))
  );
}

function normalizeFundTransferRow(row: RawFundTransferRow): FundTransferRecord {
  return {
    id: row.id,
    transfer_type: row.transfer_type,
    from_party: row.from_party,
    to_party: row.to_party,
    amount: Number(row.amount) || 0,
    transfer_date: row.transfer_date,
    reference: row.reference || null,
    notes: row.notes || null,
    created_at: row.created_at,
  };
}

export async function GET() {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { data, error } = await auth.db
      .from("fund_transfers")
      .select("id, transfer_type, from_party, to_party, amount, transfer_date, reference, notes, created_at")
      .eq("business_id", auth.session.businessId)
      .order("transfer_date", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) {
      if (isMissingFundTransfersTableError(error)) {
        return NextResponse.json({ transfers: [], tableReady: false });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const transfers = ((data || []) as RawFundTransferRow[]).map(normalizeFundTransferRow);
    return NextResponse.json({ transfers, tableReady: true });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load fund transfers." },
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

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = validateFundTransferInput(body);
    if (!parsed.data) {
      return NextResponse.json(
        { error: parsed.error || "Invalid fund transfer details." },
        { status: 400 }
      );
    }

    const { data, error } = await auth.db
      .from("fund_transfers")
      .insert({
        business_id: auth.session.businessId,
        transfer_type: parsed.data.transfer_type,
        from_party: parsed.data.from_party,
        to_party: parsed.data.to_party,
        amount: parsed.data.amount,
        transfer_date: parsed.data.transfer_date,
        reference: parsed.data.reference,
        notes: parsed.data.notes,
      })
      .select("id, transfer_type, from_party, to_party, amount, transfer_date, reference, notes, created_at")
      .single();

    if (error) {
      if (isMissingFundTransfersTableError(error)) {
        return NextResponse.json(
          {
            error:
              "Bank fund ledger is not migrated yet in Supabase. Run migration 20240024_business_bank_and_fund_transfers.sql in the Supabase SQL Editor.",
          },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(
      { transfer: normalizeFundTransferRow(data as RawFundTransferRow) },
      { status: 201 }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save fund entry." },
      { status: 500 }
    );
  }
}
