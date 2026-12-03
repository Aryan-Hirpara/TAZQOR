/**
 * Date and time formatting helpers for TAZQOR.
 * Standard en-IN formatting with Asia/Kolkata timezone.
 */

/**
 * Formats a local Date as YYYY-MM-DD without UTC timezone drift.
 */
export function toLocalYMD(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Formats a date or timestamp as YYYY-MM-DD in Asia/Kolkata without UTC day shift.
 */
export function toIstYMD(date: Date | string | number = new Date()): string {
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
    return date.trim();
  }
  const d = typeof date === "object" ? date : new Date(date);
  if (isNaN(d.getTime())) return toLocalYMD(new Date());
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value || "1970";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${day}`;
}

/**
 * Converts a YYYY-MM-DD date string to an IST noon timestamp string
 * so stored `created_at` preserves the chosen calendar day across timezones.
 */
export function orderDateToCreatedAtIso(dateYmd: string | null | undefined): string | null {
  if (!dateYmd || !/^\d{4}-\d{2}-\d{2}$/.test(dateYmd.trim())) {
    return null;
  }
  return `${dateYmd.trim()}T12:00:00+05:30`;
}

/**
 * Formats a date into "15 Feb 2026" (en-IN).
 */
export function formatDate(date: Date | string | number | null | undefined): string {
  if (!date) return "—";

  // Handle simple YYYY-MM-DD strings directly to avoid UTC timezone day shifts
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
    const [y, m, d] = date.trim().split("-").map(Number);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const day = String(d).padStart(2, "0");
    const month = months[m - 1] || "";
    return `${day} ${month} ${y}`;
  }

  const d = typeof date === "object" ? date : new Date(date);
  if (isNaN(d.getTime())) return "—";

  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

/**
 * Formats a date and time into "15 Feb 2026, 04:30 PM" (Asia/Kolkata).
 */
export function formatDateTime(date: Date | string | number | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "object" ? date : new Date(date);
  if (isNaN(d.getTime())) return "—";

  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

