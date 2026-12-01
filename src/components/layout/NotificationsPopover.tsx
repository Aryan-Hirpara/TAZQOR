"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Boxes,
  FileText,
  Wallet,
  ShoppingCart,
  X,
  CheckCheck,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/utils";

import { createClient } from "@/lib/supabase/client";
import { formatINR } from "@/lib/formatting/currency";
import { computeOrderTotalWithPackaging } from "@/lib/orders/order-packaging";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { toast } from "sonner";

export interface NotificationItem {
  id: string;
  category: "inventory" | "billing" | "payment" | "orders";
  type: "warning" | "alert" | "success" | "info";
  title: string;
  message: string;
  time: string;
  link: string;
  unread: boolean;
}

interface NotificationsPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  onUnreadCountChange?: (count: number) => void;
  anchorPosition?: "sidebar" | "header";
}

export function NotificationsPopover({
  isOpen,
  onClose,
  onUnreadCountChange,
  anchorPosition = "sidebar",
}: NotificationsPopoverProps) {
  const router = useRouter();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"all" | "unread" | "alerts">("all");
  const [businessEmail, setBusinessEmail] = useState("");
  const { status: pushStatus, subscribe: subscribePush } = usePushNotifications();
  const [testingPush, setTestingPush] = useState(false);

  const handleTestPush = async () => {
    setTestingPush(true);
    const toastId = toast.loading("Sending test mobile alert...");
    try {
      const res = await fetch("/api/notifications/test", { method: "POST" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        toast.success(data.message || "Test alert sent to your screen!", { id: toastId });
      } else {
        toast.error(data?.error || "Could not send test alert", { id: toastId });
      }
    } catch {
      toast.error("Failed to connect to notification server", { id: toastId });
    } finally {
      setTestingPush(false);
    }
  };

  useEffect(() => {
    async function loadRealNotifications() {
      try {
        const supabase = createClient();
        const items: NotificationItem[] = [];

        const [{ data: settingsData }, { data: invoices }, { data: outstandingRows }] = await Promise.all([
          supabase.from("business_settings").select("email").maybeSingle(),
          supabase
            .from("invoices")
            .select("id, invoice_number, grand_total, status, due_date, created_at, customers(name, shop_name)")
            .neq("status", "cancelled")
            .order("created_at", { ascending: false })
            .limit(4),
          supabase
            .from("v_invoice_outstanding")
            .select("invoice_id, outstanding, is_overdue"),
        ]);

        if (settingsData?.email) {
          setBusinessEmail(settingsData.email);
        }

        const outMap = new Map<string, { outstanding: number; is_overdue: boolean }>();
        for (const r of outstandingRows || []) {
          outMap.set(r.invoice_id, {
            outstanding: Number(r.outstanding) || 0,
            is_overdue: Boolean(r.is_overdue),
          });
        }

        if (invoices) {
          invoices.forEach((inv: any) => {
            const custName = inv.customers?.shop_name || inv.customers?.name || "Customer";
            const out = outMap.get(inv.id);
            const isDraft = inv.status === "draft";
            const outstanding = out ? out.outstanding : Number(inv.grand_total) || 0;
            const isSettled = !isDraft && outstanding <= 0;
            items.push({
              id: `notif-inv-${inv.id}`,
              category: "billing",
              type: isSettled ? "success" : "alert",
              title: isDraft
                ? `Draft Invoice: ${custName}`
                : isSettled
                ? `Invoice Settled: ${custName}`
                : out?.is_overdue
                ? `Overdue Balance: ${custName}`
                : `Pending Balance: ${custName}`,
              message: isDraft
                ? `Draft bill ${inv.invoice_number || "pending"} for ${formatINR(Number(inv.grand_total) || 0)}.`
                : isSettled
                ? `Invoice ${inv.invoice_number} for ${formatINR(Number(inv.grand_total) || 0)} is paid in full.`
                : `Invoice ${inv.invoice_number} has ${formatINR(outstanding)} outstanding.`,
              time: formatRelativeTime(inv.created_at),
              link: `/invoices/${inv.id}`,
              unread: !isSettled && !isDraft,
            });
          });
        }

        // 2. Fetch live batches with actual stock on hand
        const [{ data: batches }, { data: batchStock }] = await Promise.all([
          supabase
            .from("batches")
            .select("id, batch_number, quantity_received, expiry_date, created_at, product_variants(name, sku, products(name))")
            .order("created_at", { ascending: false })
            .limit(3),
          supabase.from("v_stock_on_hand").select("batch_id, quantity_on_hand"),
        ]);

        const qtyMap = new Map<string, number>();
        for (const s of batchStock || []) {
          if (s.batch_id) qtyMap.set(s.batch_id, Number(s.quantity_on_hand) || 0);
        }

        if (batches) {
          batches.forEach((b: any) => {
            const prodName = (b.product_variants as any)?.products?.name || "Product";
            const qty = qtyMap.has(b.id) ? qtyMap.get(b.id)! : 0;
            const isLow = qty <= 0;
            items.push({
              id: `notif-batch-${b.id}`,
              category: "inventory",
              type: isLow ? "warning" : "info",
              title: isLow ? `Low Stock: ${prodName}` : `Batch Active: ${b.batch_number}`,
              message: `${qty} units on hand in batch ${b.batch_number}. Expiry: ${b.expiry_date || "N/A"}.`,
              time: formatRelativeTime(b.created_at),
              link: "/inventory",
              unread: isLow,
            });
          });
        }

        // 3. Fetch live orders with meaningful customer, items, and total details
        const { data: orders } = await supabase
          .from("orders")
          .select("id, order_number, status, notes, created_at, customers(name, shop_name), order_items(quantity, unit_price, product_variants(name, products(name)))")
          .order("created_at", { ascending: false })
          .limit(4);

        if (orders) {
          orders.forEach((ord: any) => {
            const custName = ord.customers?.shop_name || ord.customers?.name || "Customer";
            const ordItems = (ord.order_items as any[]) || [];
            const { totalAmount: total } = computeOrderTotalWithPackaging(ordItems, ord.notes);
            const itemsSummary = ordItems
              .slice(0, 2)
              .map((it: any) => `${it.quantity}× ${it.product_variants?.products?.name || "Item"}`)
              .join(", ") + (ordItems.length > 2 ? ` +${ordItems.length - 2} more` : "");

            const isDelivered = ord.status === "delivered";
            const isConfirmed = ord.status === "confirmed";

            items.push({
              id: `notif-ord-${ord.id}`,
              category: "orders",
              type: isDelivered ? "success" : isConfirmed ? "alert" : "info",
              title: `${ord.order_number}: ${custName} (${formatINR(total)})`,
              message: `${itemsSummary || "Order booked"} • Status: ${ord.status.toUpperCase()}`,
              time: formatRelativeTime(ord.created_at),
              link: `/orders/${ord.id}`,
              unread: isConfirmed,
            });
          });
        }

        // 4. Fetch live payments
        const { data: payments } = await supabase
          .from("payments")
          .select("id, amount, method, payment_date, created_at, customers(name, shop_name)")
          .order("payment_date", { ascending: false })
          .limit(2);

        if (payments) {
          payments.forEach((p: any) => {
            const custName = p.customers?.shop_name || p.customers?.name || "Customer";
            items.push({
              id: `notif-pay-${p.id}`,
              category: "payment",
              type: "success",
              title: `Payment Received: ${formatINR(Number(p.amount) || 0)}`,
              message: `Recorded from ${custName} via ${(p.method || "UPI").toUpperCase()}.`,
              time: formatRelativeTime(p.created_at || p.payment_date),
              link: "/payments",
              unread: false,
            });
          });
        }

        setNotifications(items);
        const unread = items.filter((i) => i.unread).length;
        onUnreadCountChange?.(unread);
      } catch (err) {
        console.warn("Could not load real notifications:", err);
      } finally {
        setLoading(false);
      }
    }

    loadRealNotifications();
  }, []);

  function formatRelativeTime(dateStr?: string) {
    if (!dateStr) return "recently";
    try {
      const d = new Date(dateStr);
      const diffMs = Date.now() - d.getTime();
      const diffMins = Math.floor(diffMs / 60000);
      if (diffMins < 1) return "just now";
      if (diffMins < 60) return `${diffMins}m ago`;
      const diffHours = Math.floor(diffMins / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      const diffDays = Math.floor(diffHours / 24);
      return `${diffDays}d ago`;
    } catch {
      return "recently";
    }
  }

  const unreadCount = notifications.filter((n) => n.unread).length;

  const handleMarkAllAsRead = () => {
    const updated = notifications.map((n) => ({ ...n, unread: false }));
    setNotifications(updated);
    onUnreadCountChange?.(0);
  };

  const handleItemClick = (item: NotificationItem) => {
    // Mark as read
    const updated = notifications.map((n) =>
      n.id === item.id ? { ...n, unread: false } : n
    );
    setNotifications(updated);
    const newUnread = updated.filter((n) => n.unread).length;
    onUnreadCountChange?.(newUnread);

    // Close and navigate
    onClose();
    router.push(item.link);
  };

  const handleDismiss = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const updated = notifications.filter((n) => n.id !== id);
    setNotifications(updated);
    const newUnread = updated.filter((n) => n.unread).length;
    onUnreadCountChange?.(newUnread);
  };

  if (!isOpen) return null;

  const filtered = notifications.filter((item) => {
    if (activeTab === "unread") return item.unread;
    if (activeTab === "alerts") return item.type === "warning" || item.type === "alert";
    return true;
  });

  const getIcon = (category: NotificationItem["category"], type: NotificationItem["type"]) => {
    if (category === "inventory") {
      return (
        <div className="w-8 h-8 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
          <Boxes className="w-4 h-4" />
        </div>
      );
    }
    if (category === "billing") {
      return (
        <div className="w-8 h-8 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
          <AlertTriangle className="w-4 h-4" />
        </div>
      );
    }
    if (category === "payment") {
      return (
        <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
          <Wallet className="w-4 h-4" />
        </div>
      );
    }
    return (
      <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
        <ShoppingCart className="w-4 h-4" />
      </div>
    );
  };

  const containerClasses =
    anchorPosition === "sidebar"
      ? "fixed md:absolute left-3 md:left-16 bottom-20 md:bottom-12 z-50 w-[calc(100vw-24px)] max-w-[390px]"
      : "fixed md:absolute right-3 top-16 z-50 w-[calc(100vw-24px)] max-w-[390px]";

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40 bg-black/10 backdrop-blur-[2px] transition-opacity"
        onClick={onClose}
      />

      {/* Popover Sheet */}
      <div
        className={cn(
          "bg-white/95 dark:bg-neutral-900/95 backdrop-blur-2xl rounded-[28px] border border-white/80 dark:border-neutral-800 shadow-[0_20px_50px_rgba(0,0,0,0.15)] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200 select-none",
          containerClasses
        )}
        style={{ maxHeight: "calc(100dvh - 120px)" }}
      >
        {/* Header */}
        <div className="p-4 pb-3 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-neutral-900 text-[#D7FF00] flex items-center justify-center">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 leading-none">
                Notifications
              </h3>
              <span className="text-[10px] text-neutral-500 font-light">
                {unreadCount > 0 ? `${unreadCount} unread store alerts` : "All caught up"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllAsRead}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium text-neutral-600 hover:text-black dark:text-neutral-300 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors flex items-center gap-1"
                title="Mark all as read"
              >
                <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>Mark read</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-full text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center transition-colors"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Real-time Push & Email Notifications Bar */}
        <div className="px-4 py-2 bg-neutral-50 dark:bg-neutral-950/40 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-[11px] gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {pushStatus === "subscribed" ? (
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0 animate-pulse" />
            ) : pushStatus === "denied" ? (
              <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
            ) : (
              <span className="w-2 h-2 rounded-full bg-neutral-400 shrink-0" />
            )}
            <span className="text-neutral-700 dark:text-neutral-300 font-medium truncate">
              {pushStatus === "subscribed"
                ? "Mobile Screen Alerts Active"
                : pushStatus === "denied"
                ? "Alerts Blocked in Settings"
                : "Get Alerts on Mobile Screen"}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {pushStatus === "subscribed" ? (
              <button
                type="button"
                onClick={handleTestPush}
                disabled={testingPush}
                className="text-[10px] px-2.5 py-1 rounded-full bg-neutral-200 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 font-semibold hover:bg-neutral-300 dark:hover:bg-neutral-700 transition-all cursor-pointer disabled:opacity-50"
              >
                {testingPush ? "Sending..." : "Test Alert"}
              </button>
            ) : pushStatus === "unsubscribed" ? (
              <button
                type="button"
                onClick={async () => {
                  const ok = await subscribePush();
                  if (ok) {
                    toast.success("Mobile alerts enabled! You will receive live notifications.");
                  }
                }}
                className="text-[10px] px-3 py-1 rounded-full bg-black text-[#D7FF00] font-semibold hover:brightness-110 active:scale-95 transition-all cursor-pointer"
              >
                Enable Alerts
              </button>
            ) : pushStatus === "denied" ? (
              <span className="text-[10px] text-rose-500 font-light">Allow in browser</span>
            ) : null}
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="px-4 py-2 border-b border-neutral-100 dark:border-neutral-800 flex items-center gap-1.5 bg-neutral-50/50 dark:bg-neutral-950/30">
          <button
            type="button"
            onClick={() => setActiveTab("all")}
            className={cn(
              "px-3 py-1 rounded-full text-xs transition-all",
              activeTab === "all"
                ? "bg-black text-white font-medium shadow-sm"
                : "text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white"
            )}
          >
            All ({notifications.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("unread")}
            className={cn(
              "px-3 py-1 rounded-full text-xs transition-all flex items-center gap-1",
              activeTab === "unread"
                ? "bg-black text-white font-medium shadow-sm"
                : "text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white"
            )}
          >
            <span>Unread</span>
            {unreadCount > 0 && (
              <span className="w-4 h-4 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                {unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("alerts")}
            className={cn(
              "px-3 py-1 rounded-full text-xs transition-all",
              activeTab === "alerts"
                ? "bg-black text-white font-medium shadow-sm"
                : "text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white"
            )}
          >
            Alerts
          </button>
        </div>

        {/* Notification Items List */}
        <div className="flex-1 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800/80 p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-12 px-4 text-center">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2 opacity-80" />
              <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                No notifications in this view
              </p>
              <p className="text-[11px] text-neutral-500 mt-0.5 font-light">
                All inventory and store operations are running normally.
              </p>
            </div>
          ) : (
            filtered.map((item) => (
              <div
                key={item.id}
                onClick={() => handleItemClick(item)}
                className={cn(
                  "group relative p-3 rounded-2xl flex items-start gap-3 cursor-pointer transition-all hover:bg-neutral-100/70 dark:hover:bg-neutral-800/50",
                  item.unread ? "bg-amber-50/40 dark:bg-amber-950/20" : ""
                )}
              >
                {getIcon(item.category, item.type)}

                <div className="flex-1 min-w-0 pr-6">
                  <div className="flex items-center gap-1.5">
                    <h4 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                      {item.title}
                    </h4>
                    {item.unread && (
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-neutral-600 dark:text-neutral-400 line-clamp-2 mt-0.5 leading-relaxed font-light">
                    {item.message}
                  </p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className="text-[10px] text-neutral-400 dark:text-neutral-500 font-mono">
                      {item.time}
                    </span>
                    <span className="text-[10px] font-medium text-neutral-900 dark:text-neutral-200 group-hover:underline flex items-center">
                      View details <ChevronRight className="w-3 h-3 ml-0.5" />
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => handleDismiss(e, item.id)}
                  className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 opacity-0 group-hover:opacity-100 hover:bg-neutral-200/60 dark:hover:bg-neutral-700 flex items-center justify-center transition-all"
                  title="Dismiss notification"
                  aria-label="Dismiss"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}

