import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import { toIstYMD } from "@/lib/formatting/dates";
import { resolveEffectivePaymentDate } from "@/lib/orders/order-packaging";
import {
  formatPaymentNotesWithCollector,
  isValidPaymentCollector,
  normalizePaymentCollector,
  parsePaymentCollectorAndNotes,
  type PaymentCollectorStatus,
} from "@/lib/payments/payment-collector";
import {
  isValidIsoDate,
  isValidPaymentMethod,
  persistPaymentCollectorOnRow,
  roundMoney,
} from "@/lib/invoices/payment-settlement";

interface RawPaymentDbQueryRow {
  id: string;
  customer_id: string;
  amount: number | string;
  payment_date: string;
  created_at?: string;
  method?: string | null;
  reference?: string | null;
  notes?: string | null;
  collected_by?: string | null;
  customers?: { id?: string; name?: string | null; shop_name?: string | null } | null;
  payment_allocations?: Array<{
    invoice_id?: string;
    amount_allocated?: number | string;
    invoices?: {
      id?: string;
      invoice_number?: string | null;
      invoice_date?: string | null;
      order_id?: string | null;
      notes?: string | null;
      orders?: {
        id?: string;
        order_number?: string | null;
        created_at?: string | null;
        notes?: string | null;
      } | null;
    } | null;
  }> | null;
}

export interface NormalizedPaymentRow {
  id: string;
  customer_id: string;
  customer_name: string;
  amount: number;
  payment_date: string;
  method: "cash" | "upi" | "bank_transfer" | "cheque" | "other";
  reference: string;
  raw_reference: string | null;
  collected_by: PaymentCollectorStatus;
  notes: string;
  allocated_to: string;
  allocations: Array<{
    invoice_id: string;
    invoice_number: string;
    amount_allocated: number;
    order_id: string | null;
    order_number: string | null;
  }>;
  order_id: string | null;
  order_number: string | null;
  invoice_id: string | null;
  invoice_number: string | null;
  advance: number;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const orderIdFilter = request.nextUrl.searchParams.get("orderId")?.trim() || null;
    const businessId = auth.session.businessId;

    const [{ data, error }, { data: balData }, { data: settingsData }] = await Promise.all([
      auth.db
        .from("payments")
        .select(
          "*, customers(id, name, shop_name), payment_allocations(id, invoice_id, amount_allocated, invoices(id, invoice_number, invoice_date, order_id, notes, orders(id, order_number, created_at, notes)))"
        )
        .eq("business_id", businessId)
        .order("payment_date", { ascending: false })
        .order("created_at", { ascending: false }),
      auth.db
        .from("v_customer_balances")
        .select("advance")
        .eq("business_id", businessId),
      auth.db
        .from("business_settings")
        .select("legal_name, email")
        .eq("business_id", businessId)
        .maybeSingle(),
    ]);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const totalAdvances = (balData || []).reduce(
      (sum: number, row: { advance?: number }) => sum + (Number(row.advance) || 0),
      0
    );

    const normalized: NormalizedPaymentRow[] = ((data || []) as RawPaymentDbQueryRow[]).map((p) => {
      const custName = p.customers?.shop_name || p.customers?.name || "Customer";
      const parsed = parsePaymentCollectorAndNotes(p.collected_by, p.notes);

      const allocRows = p.payment_allocations || [];

      const allocations = allocRows
        .filter((a) => Boolean(a?.invoice_id))
        .map((a) => ({
          invoice_id: String(a.invoice_id),
          invoice_number: a.invoices?.invoice_number || "Bill",
          amount_allocated: roundMoney(Number(a.amount_allocated) || 0),
          order_id: a.invoices?.order_id || a.invoices?.orders?.id || null,
          order_number: a.invoices?.orders?.order_number || null,
        }));

      const allocLabels = allocations.map((a) => a.invoice_number).filter(Boolean);
      const orderNumbers = Array.from(
        new Set(allocations.map((a) => a.order_number).filter(Boolean) as string[])
      );
      const firstAlloc = allocations[0] || null;
      const allocatedTotal = allocations.reduce((s, a) => s + a.amount_allocated, 0);
      const amt = roundMoney(Number(p.amount) || 0);
      const adv = Math.max(0, roundMoney(amt - allocatedTotal));

      return {
        id: p.id,
        customer_id: p.customer_id,
        customer_name: custName,
        amount: amt,
        payment_date: resolveEffectivePaymentDate(p),
        method: (p.method as NormalizedPaymentRow["method"]) || "upi",
        reference: p.reference || "—",
        raw_reference: p.reference || null,
        collected_by: parsed.collectedBy,
        notes: parsed.cleanNotes,
        allocated_to:
          allocLabels.length > 0
            ? allocLabels.join(", ")
            : adv > 0
            ? parsed.cleanNotes || "On-account advance"
            : parsed.cleanNotes || "Unallocated",
        allocations,
        order_id: firstAlloc?.order_id || null,
        order_number: orderNumbers.length > 0 ? orderNumbers.join(", ") : null,
        invoice_id: firstAlloc?.invoice_id || null,
        invoice_number: firstAlloc?.invoice_number || null,
        advance: adv,
      };
    });

    const filteredByOrder = orderIdFilter
      ? normalized.filter((p) =>
          p.allocations.some((a) => a.order_id === orderIdFilter)
        )
      : normalized;

    return NextResponse.json({
      payments: filteredByOrder,
      totalAdvances: roundMoney(totalAdvances),
      businessName: settingsData?.legal_name || "",
      businessEmail: settingsData?.email || "",
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load payments" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const customerId = typeof body.customer_id === "string" ? body.customer_id.trim() : "";
    const amount = roundMoney(Number(body.amount));
    const paymentDate = isValidIsoDate(body.payment_date)
      ? body.payment_date.trim()
      : toIstYMD();
    const methodRaw = body.method ?? "upi";
    const collectedBy = normalizePaymentCollector(body.collected_by);
    const reference =
      typeof body.reference === "string" && body.reference.trim()
        ? body.reference.trim().slice(0, 120)
        : null;
    const rawNotes =
      typeof body.notes === "string" && body.notes.trim()
        ? body.notes.trim().slice(0, 500)
        : null;
    const idempotencyKey =
      typeof body.idempotency_key === "string" && body.idempotency_key.trim()
        ? body.idempotency_key.trim().slice(0, 160)
        : null;

    if (!customerId) {
      return NextResponse.json(
        { success: false, error: "Please select a customer first." },
        { status: 400 }
      );
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json(
        { success: false, error: "Payment amount must be greater than zero." },
        { status: 400 }
      );
    }
    if (!isValidPaymentMethod(methodRaw)) {
      return NextResponse.json(
        { success: false, error: "Invalid payment method." },
        { status: 400 }
      );
    }
    if (!collectedBy || !isValidPaymentCollector(collectedBy)) {
      return NextResponse.json(
        {
          success: false,
          error: "Please select who collected this payment (Aryan, Yug, Business Bank, or Other).",
        },
        { status: 400 }
      );
    }

    const rawAllocs: Array<{ invoice_id?: unknown; amount?: unknown }> = Array.isArray(body.allocations)
      ? (body.allocations as Array<{ invoice_id?: unknown; amount?: unknown }>)
      : [];
    const allocations = rawAllocs
      .map((a) => ({
        invoice_id: typeof a?.invoice_id === "string" ? a.invoice_id.trim() : "",
        amount: roundMoney(Number(a?.amount) || 0),
      }))
      .filter((a) => Boolean(a.invoice_id) && a.amount > 0);

    const totalAllocated = roundMoney(allocations.reduce((s, a) => s + a.amount, 0));
    if (totalAllocated > amount + 0.001) {
      return NextResponse.json(
        { success: false, error: "Allocated amounts cannot exceed payment amount." },
        { status: 400 }
      );
    }

    const businessId = auth.session.businessId;
    const notesForRpc = formatPaymentNotesWithCollector(collectedBy, rawNotes);

    const { data: rpcRes, error: rpcErr } = await auth.db.rpc("record_payment", {
      p_business_id: businessId,
      p_customer_id: customerId,
      p_amount: amount,
      p_payment_date: paymentDate,
      p_method: methodRaw,
      p_reference: reference ?? undefined,
      p_notes: notesForRpc,
      p_idempotency_key: idempotencyKey ?? undefined,
      p_allocations: allocations,
    });

    if (rpcErr) {
      return NextResponse.json(
        { success: false, error: rpcErr.message || "Failed to record payment." },
        { status: 400 }
      );
    }

    const paymentId =
      typeof rpcRes === "object" && rpcRes && "payment_id" in rpcRes
        ? String((rpcRes as { payment_id?: unknown }).payment_id ?? "") || null
        : null;

    if (paymentId) {
      await persistPaymentCollectorOnRow({
        db: auth.db,
        businessId,
        paymentId,
        collectedBy,
        notes: rawNotes,
      });
    }

    return NextResponse.json({
      success: true,
      payment_id: paymentId,
      collected_by: collectedBy,
      amount,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Failed to record payment.",
      },
      { status: 500 }
    );
  }
}
