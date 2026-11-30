// src/app/api/cron/due-bills/route.ts
// Vercel Cron: runs daily at 10 AM IST — alerts on overdue and pending unpaid invoices

import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";
import { sendPushToAllDevices } from "@/lib/notifications/push";
import { formatINR } from "@/lib/formatting/currency";
import { canSendAlert, markAlertSent } from "@/lib/notifications/cooldown";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUSINESS_ID = "00000000-0000-0000-0000-000000000001";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = createAdminClient();
  if (!db) return NextResponse.json({ error: "No admin client" }, { status: 500 });

  try {
    const today = new Date().toISOString().split("T")[0];
    const cronKey = `cron-due-bills-${today}`;
    if (!(await canSendAlert(db, BUSINESS_ID, cronKey, 20))) {
      return NextResponse.json({ success: true, reason: "Already alerted today" });
    }

    // Get all invoices with positive outstanding balances
    const { data: outRows } = await db
      .from("v_invoice_outstanding")
      .select("invoice_id, outstanding")
      .gt("outstanding", 0);

    if (!outRows || outRows.length === 0) {
      return NextResponse.json({ success: true, sent: 0, reason: "All invoices are settled" });
    }

    const { data: unpaidInvs } = await db
      .from("invoices")
      .select("id, invoice_number, invoice_date, grand_total, due_date, customers(name, shop_name)")
      .eq("business_id", BUSINESS_ID)
      .eq("status", "finalized")
      .in("id", outRows.map((r: any) => r.invoice_id))
      .order("invoice_date", { ascending: true });

    if (!unpaidInvs || unpaidInvs.length === 0) {
      return NextResponse.json({ success: true, sent: 0, reason: "No matching finalized invoices" });
    }

    const outMap = new Map((outRows || []).map((r: any) => [r.invoice_id, Number(r.outstanding)]));
    const totalOverdue = unpaidInvs.reduce((s: number, i: any) => s + (outMap.get(i.id) || 0), 0);
    const first = unpaidInvs[0];
    const custName = (first.customers as any)?.shop_name || (first.customers as any)?.name || "Customer";

    let title = "";
    let body = "";

    if (unpaidInvs.length === 1) {
      title = `💸 Pending Bill: ${first.invoice_number}`;
      body = `${custName} • ${formatINR(outMap.get(first.id) || 0)} pending payment`;
    } else {
      title = `💸 ${unpaidInvs.length} Bills Pending Payment — ${formatINR(totalOverdue)}`;
      body = `${custName} +${unpaidInvs.length - 1} more • Total outstanding: ${formatINR(totalOverdue)}`;
    }

    await markAlertSent(db, BUSINESS_ID, cronKey, { count: unpaidInvs.length, totalOverdue });
    const result = await sendPushToAllDevices(db, BUSINESS_ID, {
      title,
      body,
      url: "/invoices",
      tag: "due-bills",
      requireInteraction: true,
    });

    return NextResponse.json({ success: true, ...result, unpaidCount: unpaidInvs.length, totalOverdue });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message }, { status: 500 });
  }
}
