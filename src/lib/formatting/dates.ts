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

const MONTH_KEY_RE = /^(\d{4})-(\d{2})$/;

export interface MonthOption {
  value: string;
  label: string;
  count: number;
}

/**
 * Formats a YYYY-MM month key as a human-readable month label (e.g. "December 2026")
 * using UTC calendar components so local timezones never shift the month boundary.
 */
export function formatMonthKeyLabel(monthKey: string): string {
  if (!monthKey || monthKey === "all") return "All Time";
  const match = monthKey.trim().match(MONTH_KEY_RE);
  if (!match) return monthKey;

  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return monthKey;
  }

  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

/**
 * Extracts distinct YYYY-MM month options sorted newest first from YYYY-MM-DD date strings.
 */
export function extractMonthOptionsFromDates(
  dates: readonly (string | null | undefined)[]
): MonthOption[] {
  const countsByMonth = new Map<string, number>();

  for (const rawDate of dates) {
    const clean = (rawDate || "").trim();
    const monthKey = clean.slice(0, 7);
    if (!MONTH_KEY_RE.test(monthKey)) continue;
    countsByMonth.set(monthKey, (countsByMonth.get(monthKey) || 0) + 1);
  }

  return Array.from(countsByMonth.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([value, count]) => ({
      value,
      label: formatMonthKeyLabel(value),
      count,
    }));
}


