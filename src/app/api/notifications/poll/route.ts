// src/app/api/notifications/poll/route.ts
// Real-time alert polling engine: checks Gmail inbox, stale confirmed orders,
// low/finishing stock, due/pending bills, next-day morning briefing, and EOD profit summary.
// Dispatches real-time Web Push alerts directly to mobile devices with database-backed cooldown.

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import { createAdminClient } from "@/lib/supabase/server";
import { sendPushToAllDevices } from "@/lib/notifications/push";
import { fetchGmailInbox } from "@/lib/mail/gmail";
import { formatINR } from "@/lib/formatting/currency";
import { canSendAlert, markAlertSent } from "@/lib/notifications/cooldown";
import { computeOrderTotalWithPackaging } from "@/lib/orders/order-packaging";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUSINESS_ID = "00000000-0000-0000-0000-000000000001";

export async function GET(request: NextRequest) {
  return handlePoll(request);
}

export async function POST(request: NextRequest) {
  return handlePoll(request);
}

async function handlePoll(request: NextRequest) {
  try {
    // 1. Verify authentication (user session or CRON_SECRET)
    const authHeader = request.headers.get("authorization");
    const cronSecret = process.env.CRON_SECRET;
    const isCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

    let db: any = null;
    let businessId = BUSINESS_ID;

    if (isCron) {
      db = createAdminClient();
    } else {
      const auth = await getAuthenticatedRouteDb();
      if (auth.ok) {
        db = auth.db;
        businessId = auth.session.businessId;
      } else {
        db = createAdminClient();
      }
    }

    if (!db) {
      return NextResponse.json({ success: false, error: "Database unavailable" }, { status: 500 });
    }

    const eventsFired: string[] = [];

    // ── 2. Real-Time Gmail Mailbox Alert ─────────────────────────────────────
    try {
      if (process.env.MAIL_USER && process.env.MAIL_PASS) {
        const mailResult = await fetchGmailInbox(8);
        if (mailResult.connected && mailResult.messages && mailResult.messages.length > 0) {
          // Find unread emails or emails in the last 2 hours
          const cutoffTime = Date.now() - 2 * 60 * 60 * 1000;
          const freshMails = mailResult.messages.filter((m) => {
            const mTime = new Date(m.date).getTime();
            return m.unread || mTime >= cutoffTime;
          });

          for (const mail of freshMails.slice(0, 3)) {
            const key = `mail-${mail.uid}`;
            if (await canSendAlert(db, businessId, key, 72)) {
              await markAlertSent(db, businessId, key, { subject: mail.subject });
              const fromName = mail.fromName || mail.fromEmail || "Sender";
              const subject = mail.subject || "(No Subject)";
              const snippet = mail.snippet ? ` • ${mail.snippet}` : "";

              await sendPushToAllDevices(db, businessId, {
                title: `📧 New Email: ${fromName}`,
                body: `${subject}${snippet}`.slice(0, 120),
                url: "/mail",
                tag: key,
                requireInteraction: true,
              });
              eventsFired.push(`mail:${mail.uid}`);
            }
          }
        }
      }
    } catch (mailErr) {
      console.warn("Mail poll check error:", mailErr);
    }

    // ── 3. Confirmed but Undelivered Orders Alert ─────────────────────────────
    try {
      // Find orders confirmed > 2 hours ago that are still pending delivery
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      const { data: undeliveredOrders } = await db
        .from("orders")
        .select(
          "id, order_number, notes, created_at, status, customers(name, shop_name), order_items(quantity, unit_price, product_variants(name, products(name)))"
        )
        .eq("business_id", businessId)
        .in("status", ["confirmed", "processing", "dispatched"])
        .lt("created_at", twoHoursAgo)
        .order("created_at", { ascending: true })
        .limit(3);

      if (undeliveredOrders && undeliveredOrders.length > 0) {
        for (const ord of undeliveredOrders) {
          const key = `undelivered-order-${ord.id}`;
          if (await canSendAlert(db, businessId, key, 12)) {
            await markAlertSent(db, businessId, key, { order_number: ord.order_number });
            const cust = ord.customers as any;
            const custName = cust?.shop_name || cust?.name || "Customer";
            const items = (ord.order_items as any[]) || [];
            const { totalAmount: total } = computeOrderTotalWithPackaging(items, (ord as any).notes);
            const itemsList = items
              .slice(0, 2)
              .map((it: any) => `${it.quantity}× ${it.product_variants?.products?.name || "Item"}`)
              .join(", ");

            const hoursAgo = Math.max(
              1,
              Math.round((Date.now() - new Date(ord.created_at).getTime()) / 3600000)
            );

            await sendPushToAllDevices(db, businessId, {
              title: `⏰ Delivery Pending: ${custName} (${ord.order_number})`,
              body: `${formatINR(total)} • ${itemsList} • Confirmed ${hoursAgo}h ago — pending delivery!`,
              url: `/orders/${ord.id}`,
              tag: key,
              requireInteraction: true,
            });
            eventsFired.push(`undelivered:${ord.order_number}`);
          }
        }
      }
    } catch (orderErr) {
      console.warn("Undelivered order check error:", orderErr);
    }

    // ── 4. Low Stock / Stock Finishing Alert ──────────────────────────────────
    try {
      const { data: stockItems } = await db
        .from("v_stock_summary")
        .select(
          "product_variant_id, total_quantity_on_hand, reorder_level, stock_status, product_variants(name, sku, products(name))"
        )
        .eq("business_id", businessId)
        .in("stock_status", ["low_stock", "out_of_stock"])
        .order("total_quantity_on_hand", { ascending: true })
        .limit(3);

      if (stockItems && stockItems.length > 0) {
        for (const item of stockItems) {
          const key = `low-stock-${item.product_variant_id}-${item.stock_status}`;
          if (await canSendAlert(db, businessId, key, 24)) {
            await markAlertSent(db, businessId, key);
            const pv = item.product_variants as any;
            const prodName = pv?.products?.name || "Product";
            const packName = pv?.name || "";
            const qty = Number(item.total_quantity_on_hand) || 0;
            const isOut = item.stock_status === "out_of_stock";

            await sendPushToAllDevices(db, businessId, {
              title: isOut ? `🔴 Out of Stock: ${prodName}` : `⚠️ Stock Alert: ${prodName}`,
              body: isOut
                ? `${packName}: 0 bottles remaining! Reorder immediately.`
                : `${packName}: only ${qty} bottles left in stock! Finishing soon.`,
              url: "/inventory",
              tag: key,
              requireInteraction: true,
            });
            eventsFired.push(`stock:${prodName}`);
          }
        }
      }
    } catch (stockErr) {
      console.warn("Stock alert check error:", stockErr);
    }

    // ── 5. Due / Overdue / Pending Bills Alert (Daily) ─────────────────────────
    try {
      const now = new Date();
      const todayStr = now.toISOString().split("T")[0];

      // Query all finalized invoices with an outstanding balance
      const { data: outRows } = await db
        .from("v_invoice_outstanding")
        .select("invoice_id, outstanding")
        .gt("outstanding", 0)
        .order("outstanding", { ascending: false })
        .limit(5);

      if (outRows && outRows.length > 0) {
        const { data: dueInvoices } = await db
          .from("invoices")
          .select("id, invoice_number, invoice_date, due_date, grand_total, customers(name, shop_name)")
          .in("id", outRows.map((r: any) => r.invoice_id));

        const outMap = new Map<string, number>(
          outRows.map((r: any) => [r.invoice_id, Number(r.outstanding) || 0])
        );

        for (const inv of (dueInvoices || [])) {
          const dueAmt: number = outMap.get(inv.id) || 0;
          if (dueAmt > 0) {
            // Pending if due_date is passed OR if due_date is null and invoice is > 1 day old
            const invDate = new Date(inv.invoice_date || inv.created_at);
            const isDueOrPending = !inv.due_date
              ? (Date.now() - invDate.getTime()) >= 24 * 60 * 60 * 1000
              : new Date(inv.due_date).getTime() <= Date.now();

            if (isDueOrPending) {
              // Keyed with today's date so it notifies once per day
              const key = `due-bill-${inv.id}-${todayStr}`;
              if (await canSendAlert(db, businessId, key, 20)) {
                await markAlertSent(db, businessId, key, { dueAmt, invoice_number: inv.invoice_number });
                const cust = inv.customers as any;
                const custName = cust?.shop_name || cust?.name || "Customer";
                const dateLabel = inv.due_date ? `Due: ${inv.due_date}` : `Billed: ${inv.invoice_date || "Recent"}`;

                await sendPushToAllDevices(db, businessId, {
                  title: `💸 Payment Pending: ${custName} (${inv.invoice_number})`,
                  body: `Balance Due: ${formatINR(dueAmt)} • ${dateLabel} — payment pending`,
                  url: `/invoices/${inv.id}`,
                  tag: `due-bill-${inv.id}`,
                  requireInteraction: true,
                });
                eventsFired.push(`bill:${inv.invoice_number}`);
              }
            }
          }
        }
      }
    } catch (billErr) {
      console.warn("Due bill alert error:", billErr);
    }

    // ── 6. Daily Performance Summaries ───────────────────────────────────────
    try {
      const nowUtc = Date.now();
      const istTime = new Date(nowUtc + 5.5 * 60 * 60 * 1000);
      const istHour = istTime.getUTCHours();
      const istDateStr = istTime.toISOString().split("T")[0];

      // A. Next-day morning briefing (7:00 AM - 12:00 PM IST) about YESTERDAY'S sales & profit
      if (istHour >= 7 && istHour < 12) {
        const morningKey = `morning-briefing-${istDateStr}`;
        if (await canSendAlert(db, businessId, morningKey, 20)) {
          const yDate = new Date(istTime);
          yDate.setUTCDate(yDate.getUTCDate() - 1);
          const yesterdayStr = yDate.toISOString().split("T")[0];

          const { data: yInvoices } = await db
            .from("invoices")
            .select("grand_total")
            .eq("business_id", businessId)
            .eq("status", "finalized")
            .gte("finalized_at", `${yesterdayStr}T00:00:00`)
            .lte("finalized_at", `${yesterdayStr}T23:59:59`);

          const ySales = (yInvoices || []).reduce((s: number, i: any) => s + Number(i.grand_total || 0), 0);
          const yBillsCount = (yInvoices || []).length;

          const { data: yExpenses } = await db
            .from("expenses")
            .select("amount")
            .eq("business_id", businessId)
            .eq("expense_date", yesterdayStr);

          const yExpenseTotal = (yExpenses || []).reduce((s: number, e: any) => s + Number(e.amount || 0), 0);
          const yProfit = ySales - yExpenseTotal;

          if (yBillsCount > 0 || ySales > 0) {
            await markAlertSent(db, businessId, morningKey, { yesterdayStr, ySales, yBillsCount, yProfit });
            await sendPushToAllDevices(db, businessId, {
              title: `🌅 Yesterday's Performance Briefing`,
              body: `Yesterday Sales: ${formatINR(ySales)} (${yBillsCount} bills) • Net Profit: ${formatINR(yProfit)}`,
              url: "/dashboard",
              tag: morningKey,
              requireInteraction: true,
            });
            eventsFired.push("morning-briefing");
          }
        }
      }

      // B. End-of-day summary (8:30 PM - 11:59 PM IST) about TODAY'S performance
      if (istHour >= 20) {
        const eveningKey = `evening-summary-${istDateStr}`;
        if (await canSendAlert(db, businessId, eveningKey, 20)) {
          const { data: todayInvoices } = await db
            .from("invoices")
            .select("grand_total")
            .eq("business_id", businessId)
            .eq("status", "finalized")
            .gte("finalized_at", `${istDateStr}T00:00:00`)
            .lte("finalized_at", `${istDateStr}T23:59:59`);

          const todaySales = (todayInvoices || []).reduce((s: number, i: any) => s + Number(i.grand_total || 0), 0);
          const billsCount = (todayInvoices || []).length;

          const { data: todayExpenses } = await db
            .from("expenses")
            .select("amount")
            .eq("business_id", businessId)
            .eq("expense_date", istDateStr);

          const todayExpenseTotal = (todayExpenses || []).reduce((s: number, e: any) => s + Number(e.amount || 0), 0);
          const todayProfit = todaySales - todayExpenseTotal;

          await markAlertSent(db, businessId, eveningKey, { todaySales, billsCount, todayProfit });
          await sendPushToAllDevices(db, businessId, {
            title: `📊 Daily Summary: Total Sales & Profit`,
            body: `Today Sales: ${formatINR(todaySales)} (${billsCount} bills) • Net Profit: ${formatINR(todayProfit)}`,
            url: "/dashboard",
            tag: eveningKey,
            requireInteraction: true,
          });
          eventsFired.push("daily-summary");
        }
      }
    } catch (sumErr) {
      console.warn("Daily summary alert error:", sumErr);
    }

    return NextResponse.json({
      success: true,
      eventsFired,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Poll error" },
      { status: 500 }
    );
  }
}
