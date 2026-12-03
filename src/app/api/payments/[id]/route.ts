import { NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import {
  computeProportionalSplitAllocations,
  formatPaymentNotesWithCollector,
  isValidPaymentCollector,
  normalizePaymentCollector,
  parsePaymentCollectorAndNotes,
  type PaymentCollector,
} from "@/lib/payments/payment-collector";
import {
  isValidIsoDate,
  isValidPaymentMethod,
  type PaymentMethod,
  persistPaymentCollectorOnRow,
  roundMoney,
} from "@/lib/invoices/payment-settlement";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
    }

    const { id: paymentId } = await context.params;
    const businessId = auth.session.businessId;

    const [{ data: existing, error: fetchErr }, { data: existingAllocRows, error: allocErr }] =
      await Promise.all([
        auth.db
          .from("payments")
          .select("*")
          .eq("id", paymentId)
          .eq("business_id", businessId)
          .maybeSingle(),
        auth.db
          .from("payment_allocations")
          .select("id, invoice_id, amount_allocated")
          .eq("payment_id", paymentId)
          .eq("business_id", businessId),
      ]);

    if (fetchErr || allocErr) {
      return NextResponse.json(
        { success: false, error: (fetchErr || allocErr)?.message || "Could not load payment." },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        { success: false, error: "Payment record not found." },
        { status: 404 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const existingAmount = roundMoney(Number(existing.amount) || 0);
    const parsedExisting = parsePaymentCollectorAndNotes(
      (existing as { collected_by?: unknown }).collected_by,
      existing.notes
    );

    // Mode 1: Split a single existing payment across multiple collector slices (sum must equal original amount)
    if (Array.isArray(body.split)) {
      const rawSlices = body.split as Array<Record<string, unknown>>;
      const slices: Array<{
        collected_by: PaymentCollector;
        amount: number;
        method: PaymentMethod;
        reference: string | null;
        notes: string | null;
      }> = [];

      for (const s of rawSlices) {
        const collector = normalizePaymentCollector(s?.collected_by);
        const sliceAmt = roundMoney(Number(s?.amount) || 0);
        if (!collector || !isValidPaymentCollector(collector)) {
          return NextResponse.json(
            { success: false, error: "Every split entry must choose Aryan, Yug, Business Bank, or Other." },
            { status: 400 }
          );
        }
        if (!Number.isFinite(sliceAmt) || sliceAmt <= 0) {
          return NextResponse.json(
            { success: false, error: "Every split amount must be greater than zero." },
            { status: 400 }
          );
        }
        const m = s?.method ?? existing.method;
        if (!isValidPaymentMethod(m)) {
          return NextResponse.json(
            { success: false, error: "Invalid payment method in split entry." },
            { status: 400 }
          );
        }
        slices.push({
          collected_by: collector,
          amount: sliceAmt,
          method: m,
          reference:
            typeof s?.reference === "string" && s.reference.trim()
              ? s.reference.trim().slice(0, 120)
              : existing.reference || null,
          notes:
            typeof s?.notes === "string" && s.notes.trim()
              ? s.notes.trim().slice(0, 500)
              : parsedExisting.cleanNotes || null,
        });
      }

      if (slices.length < 2) {
        return NextResponse.json(
          { success: false, error: "Provide at least 2 collector entries to split a payment." },
          { status: 400 }
        );
      }

      const sliceTotal = roundMoney(slices.reduce((sum, s) => sum + s.amount, 0));
      if (Math.abs(sliceTotal - existingAmount) > 0.01) {
        return NextResponse.json(
          {
            success: false,
            error: `Split amounts (₹${sliceTotal.toFixed(2)}) must equal the original payment (₹${existingAmount.toFixed(2)}).`,
          },
          { status: 400 }
        );
      }

      const existingAllocs = (existingAllocRows || []).map((a) => ({
        id: String(a.id),
        invoice_id: String(a.invoice_id),
        amount_allocated: roundMoney(Number(a.amount_allocated) || 0),
      }));

      const perSliceAllocs = computeProportionalSplitAllocations(
        existingAmount,
        slices.map((s) => s.amount),
        existingAllocs
      );

      // Step A: Update primary payment & reduce its allocations FIRST to release invoice room
      const firstSlice = slices[0];
      const firstAllocs = perSliceAllocs[0] || [];
      const firstAllocMap = new Map(firstAllocs.map((a) => [a.invoice_id, a.amount]));

      for (const allocRow of existingAllocs) {
        const nextAmt = firstAllocMap.get(allocRow.invoice_id) || 0;
        if (nextAmt <= 0) {
          const { error: delAllocErr } = await auth.db
            .from("payment_allocations")
            .delete()
            .eq("id", allocRow.id)
            .eq("business_id", businessId);
          if (delAllocErr) {
            return NextResponse.json({ success: false, error: delAllocErr.message }, { status: 400 });
          }
        } else {
          const { error: updAllocErr } = await auth.db
            .from("payment_allocations")
            .update({ amount_allocated: nextAmt })
            .eq("id", allocRow.id)
            .eq("business_id", businessId);
          if (updAllocErr) {
            return NextResponse.json({ success: false, error: updAllocErr.message }, { status: 400 });
          }
        }
      }

      const { error: updPrimaryErr } = await auth.db
        .from("payments")
        .update({
          amount: firstSlice.amount,
          method: firstSlice.method,
          reference: firstSlice.reference,
        })
        .eq("id", paymentId)
        .eq("business_id", businessId);

      if (updPrimaryErr) {
        return NextResponse.json({ success: false, error: updPrimaryErr.message }, { status: 400 });
      }

      await persistPaymentCollectorOnRow({
        db: auth.db,
        businessId,
        paymentId,
        collectedBy: firstSlice.collected_by,
        notes: firstSlice.notes,
      });

      // Step B: Create remaining slices atomically via record_payment
      const createdIds: string[] = [];
      for (let i = 1; i < slices.length; i++) {
        const sl = slices[i];
        const { data: rpcRes, error: rpcErr } = await auth.db.rpc("record_payment", {
          p_business_id: businessId,
          p_customer_id: existing.customer_id,
          p_amount: sl.amount,
          p_payment_date: existing.payment_date,
          p_method: sl.method,
          p_reference: sl.reference ?? undefined,
          p_notes: formatPaymentNotesWithCollector(sl.collected_by, sl.notes),
          p_allocations: perSliceAllocs[i] || [],
        });

        if (rpcErr) {
          return NextResponse.json(
            { success: false, error: rpcErr.message || "Failed to create split payment slice." },
            { status: 400 }
          );
        }

        const newId =
          typeof rpcRes === "object" && rpcRes && "payment_id" in rpcRes
            ? String((rpcRes as { payment_id?: unknown }).payment_id ?? "") || null
            : null;
        if (newId) {
          createdIds.push(newId);
          await persistPaymentCollectorOnRow({
            db: auth.db,
            businessId,
            paymentId: newId,
            collectedBy: sl.collected_by,
            notes: sl.notes,
          });
        }
      }

      return NextResponse.json({
        success: true,
        split_count: slices.length,
        primary_payment_id: paymentId,
        created_payment_ids: createdIds,
      });
    }

    // Mode 2: Standard update (assign/change collector + optional method/date/reference/notes)
    const collectedBy = normalizePaymentCollector(body.collected_by);
    if (!collectedBy || !isValidPaymentCollector(collectedBy)) {
      return NextResponse.json(
        {
          success: false,
          error: "Please select who collected this payment (Aryan, Yug, Business Bank, or Other).",
        },
        { status: 400 }
      );
    }

    const fieldUpdates: Record<string, unknown> = {};
    if (body.method !== undefined) {
      if (!isValidPaymentMethod(body.method)) {
        return NextResponse.json(
          { success: false, error: "Invalid payment method." },
          { status: 400 }
        );
      }
      fieldUpdates.method = body.method;
    }
    if (body.payment_date !== undefined) {
      if (!isValidIsoDate(body.payment_date)) {
        return NextResponse.json(
          { success: false, error: "Invalid payment date." },
          { status: 400 }
        );
      }
      fieldUpdates.payment_date = body.payment_date.trim();
    }
    if (body.reference !== undefined) {
      fieldUpdates.reference =
        typeof body.reference === "string" && body.reference.trim()
          ? body.reference.trim().slice(0, 120)
          : null;
    }

    if (Object.keys(fieldUpdates).length > 0) {
      const { error: updErr } = await auth.db
        .from("payments")
        .update(fieldUpdates)
        .eq("id", paymentId)
        .eq("business_id", businessId);
      if (updErr) {
        return NextResponse.json({ success: false, error: updErr.message }, { status: 400 });
      }
    }

    const nextNotes =
      body.notes !== undefined
        ? typeof body.notes === "string"
          ? body.notes.trim() || null
          : null
        : parsedExisting.cleanNotes || null;

    const persistRes = await persistPaymentCollectorOnRow({
      db: auth.db,
      businessId,
      paymentId,
      collectedBy,
      notes: nextNotes,
    });

    if (!persistRes.ok) {
      return NextResponse.json(
        { success: false, error: persistRes.error || "Could not update payment collector." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      payment_id: paymentId,
      collected_by: collectedBy,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Failed to update payment.",
      },
      { status: 500 }
    );
  }
}
