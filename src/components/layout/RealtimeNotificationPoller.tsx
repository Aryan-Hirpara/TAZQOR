"use client";

// src/components/layout/RealtimeNotificationPoller.tsx
// Background real-time notification engine:
// 1. Automatically polls for new emails, overdue orders, low stock, and daily summaries
// 2. Dispatches alerts when app is active or regains focus
// 3. Listens to Supabase postgres_changes for instantaneous order and invoice events

import { useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";

export function RealtimeNotificationPoller() {
  const isPollingRef = useRef(false);

  // Poll server for new events (emails, stale orders, low stock, due bills)
  const pollAlerts = async () => {
    if (isPollingRef.current) return;
    isPollingRef.current = true;
    try {
      await fetch("/api/notifications/poll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
    } catch {
      // Background poll failure is non-fatal
    } finally {
      isPollingRef.current = false;
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;

    // 1. Initial poll after short delay (let initial page hydration complete)
    const initialTimer = setTimeout(() => {
      pollAlerts();
    }, 2500);

    // 2. Periodic poll every 60 seconds
    const intervalTimer = setInterval(() => {
      pollAlerts();
    }, 60 * 1000);

    // 3. Poll immediately when user unlocks phone or switches back to TAZQOR tab
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        pollAlerts();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    // 4. Supabase Realtime channel for instant in-app toasts when orders or bills change
    const supabase = createClient();
    const channel = supabase
      .channel("tazqor-realtime-alerts")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "orders" },
        (payload: any) => {
          const ord = payload.new;
          if (ord) {
            toast.info(`📦 New Order Placed: ${ord.order_number}`, {
              description: `Status: ${(ord.status || "CONFIRMED").toUpperCase()}`,
              duration: 5000,
            });
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "orders" },
        (payload: any) => {
          const ord = payload.new;
          if (ord) {
            if (ord.status === "delivered") {
              toast.success(`🚚 Order Delivered: ${ord.order_number}`, {
                description: "Stock has been deducted from inventory.",
                duration: 5000,
              });
            } else if (ord.status === "confirmed") {
              toast.info(`📋 Order Confirmed: ${ord.order_number}`, {
                description: "Awaiting fulfillment and delivery.",
                duration: 5000,
              });
            }
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "payments" },
        (payload: any) => {
          const pay = payload.new;
          if (pay) {
            toast.success(`💰 Payment Received: ₹${Number(pay.amount || 0).toFixed(2)}`, {
              description: `Method: ${(pay.method || "UPI").toUpperCase()}`,
              duration: 5000,
            });
          }
        }
      )
      .subscribe();

    return () => {
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      supabase.removeChannel(channel);
    };
  }, []);

  return null;
}
