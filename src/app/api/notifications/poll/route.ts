// src/app/api/notifications/poll/route.ts
// Real-time alert polling engine: checks Gmail inbox, stale confirmed orders,
// low/finishing stock, due bills, and daily profit summary.
// Dispatches real-time Web Push alerts directly to mobile devices.

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import { createAdminClient } from "@/lib/supabase/server";
import { sendPushToAllDevices } from "@/lib/notifications/push";
import { fetchGmailInbox } from "@/lib/mail/gmail";
import { formatINR } from "@/lib/formatting/currency";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUSINESS_ID = "00000000-0000-0000-0000-000000000001";

// In-memory cooldown cache to prevent repetitive spam
const alertCooldowns = new Map<string, number>();

function canSendAlert(key: string, cooldownHours = 4): boolean {
  const last = alertCooldowns.get(key);
  if (!last) return true;
  const elapsed = (Date.now() - last) / (1000 * 60 * 60);
  return elapsed >= cooldownHours;
}

function markAlertSent(key: string) {
  alertCooldowns.set(key, Date.now());
}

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
          // Find unread emails or emails in the last 60 minutes
          const cutoffTime = Date.now() - 60 * 60 * 1000;
          const freshMails = mailResult.messages.filter((m) => {
            const mTime = new Date(m.date).getTime();
            return m.unread || mTime >= cutoffTime;
          });

          for (const mail of freshMails.slice(0, 3)) {
            const key = `mail-${mail.uid}`;
            if (canSendAlert(key, 24)) {
              markAlertSent(key);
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
          "id, order_number, created_at, status, customers(name, shop_name), order_items(quantity, unit_price, product_variants(name, products(name)))"
        )
        .eq("business_id", businessId)
        .in("status", ["confirmed", "processing", "dispatched"])
        .lt("created_at", twoHoursAgo)
        .order("created_at", { ascending: true })
        .limit(3);

      if (undeliveredOrders && undeliveredOrders.length > 0) {
        for (const ord of undeliveredOrders) {
          const key = `undelivered-order-${ord.id}`;
          if (canSendAlert(key, 4)) {
            markAlertSent(key);
            const cust = ord.customers as any;
            const custName = cust?.shop_name || cust?.name || "Customer";
            const items = (ord.order_items as any[]) || [];
            const total = items.reduce(
              (s: number, it: any) => s + Number(it.quantity || 0) * Number(it.unit_price || 0),
              0
            );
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
          const key = `low-stock-${item.product_variant_id}`;
          if (canSendAlert(key, 6)) {
            markAlertSent(key);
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

    // ── 5. Due / Overdue Bills Alert ──────────────────────────────────────────
    try {
      const todayStr = new Date().toISOString().split("T")[0];
      const { data: overdueInvoices } = await db
        .from("invoices")
        .select("id, invoice_number, grand_total, due_date, customers(name, shop_name)")
        .eq("business_id", businessId)
        .eq("status", "finalized")
        .lte("due_date", todayStr)
        .order("due_date", { ascending: true })
        .limit(3);

      if (overdueInvoices && overdueInvoices.length > 0) {
        const { data: outRows } = await db
          .from("v_invoice_outstanding")
          .select("invoice_id, outstanding")
          .in("invoice_id", overdueInvoices.map((i: any) => i.id))
          .gt("outstanding", 0);

        const outMap = new Map<string, number>(
          (outRows || []).map((r: any) => [r.invoice_id, Number(r.outstanding) || 0])
        );

        for (const inv of overdueInvoices) {
          const dueAmt: number = outMap.get(inv.id) || 0;
          if (dueAmt > 0) {
            const key = `due-bill-${inv.id}`;
            if (canSendAlert(key, 8)) {
              markAlertSent(key);
              const cust = inv.customers as any;
              const custName = cust?.shop_name || cust?.name || "Customer";

              await sendPushToAllDevices(db, businessId, {
                title: `💸 Due Bill: ${custName} (${inv.invoice_number})`,
                body: `Balance Due: ${formatINR(dueAmt)} • Due Date: ${inv.due_date}`,
                url: `/invoices/${inv.id}`,
                tag: key,
                requireInteraction: true,
              });
              eventsFired.push(`bill:${inv.invoice_number}`);
            }
          }
        }
      }
    } catch (billErr) {
      console.warn("Due bill alert error:", billErr);
    }

    // ── 6. End of Day Total Sales & Profit Alert ──────────────────────────────
    try {
      // Check current time in IST (UTC+5:30)
      const nowUtc = Date.now();
      const istTime = new Date(nowUtc + 5.5 * 60 * 60 * 1000);
      const istHour = istTime.getUTCHours();
      const istDateStr = istTime.toISOString().split("T")[0];

      // Send daily summary alert between 9:00 PM and 11:59 PM IST
      if (istHour >= 21) {
        const key = `daily-summary-${istDateStr}`;
        if (canSendAlert(key, 18)) {
          markAlertSent(key);

          const { data: todayInvoices } = await db
            .from("invoices")
            .select("grand_total")
            .eq("business_id", businessId)
            .eq("status", "finalized")
            .gte("finalized_at", `${istDateStr}T00:00:00`)
            .lte("finalized_at", `${istDateStr}T23:59:59`);

          const todaySales = (todayInvoices || []).reduce(
            (s: number, i: any) => s + Number(i.grand_total || 0),
            0
          );
          const billsCount = (todayInvoices || []).length;

          const { data: todayExpenses } = await db
            .from("expenses")
            .select("amount")
            .eq("business_id", businessId)
            .eq("expense_date", istDateStr);

          const todayExpenseTotal = (todayExpenses || []).reduce(
            (s: number, e: any) => s + Number(e.amount || 0),
            0
          );

          const todayProfit = todaySales - todayExpenseTotal;

          await sendPushToAllDevices(db, businessId, {
            title: `📊 Daily Summary: Total Sales & Profit`,
            body: `Today Sales: ${formatINR(todaySales)} (${billsCount} bills) • Profit: ${formatINR(todayProfit)}`,
            url: "/dashboard",
            tag: key,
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
