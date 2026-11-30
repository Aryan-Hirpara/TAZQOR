// src/lib/notifications/cooldown.ts
// Persistent database-backed alert cooldown manager using Supabase audit_logs.
// Survives Vercel serverless cold starts so notifications never repeat on app open.

import crypto from "crypto";

function keyToUuid(key: string): string {
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Checks whether an alert with the given key can be sent.
 * Returns true if the alert has never been sent, or if the cooldown period (in hours) has elapsed.
 */
export async function canSendAlert(
  db: any,
  businessId: string,
  key: string,
  cooldownHours = 4
): Promise<boolean> {
  try {
    const rowId = keyToUuid(key);
    const { data, error } = await db
      .from("audit_logs")
      .select("created_at")
      .eq("business_id", businessId)
      .eq("table_name", "notifications")
      .eq("row_id", rowId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) return true;
    const elapsed = (Date.now() - new Date(data.created_at).getTime()) / (1000 * 60 * 60);
    return elapsed >= cooldownHours;
  } catch {
    return true;
  }
}

/**
 * Records that an alert was sent in the database.
 */
export async function markAlertSent(
  db: any,
  businessId: string,
  key: string,
  metadata?: Record<string, any>
): Promise<void> {
  try {
    const rowId = keyToUuid(key);
    await db.from("audit_logs").insert({
      business_id: businessId,
      table_name: "notifications",
      operation: "INSERT",
      row_id: rowId,
      new_values: { alert_key: key, sent_at: new Date().toISOString(), ...(metadata || {}) },
    });
  } catch (err) {
    console.warn("markAlertSent error:", err);
  }
}
