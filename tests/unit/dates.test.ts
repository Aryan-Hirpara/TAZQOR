import { describe, it, expect } from "vitest";
import {
  formatDate,
  formatDateTime,
  orderDateToCreatedAtIso,
  toIstYMD,
} from "@/lib/formatting/dates";

describe("Date Formatting (en-IN & Asia/Kolkata)", () => {
  it("formats ISO date string 2026-02-15 to 15 Feb 2026", () => {
    expect(formatDate("2026-02-15")).toBe("15 Feb 2026");
  });

  it("formats Date object in Asia/Kolkata", () => {
    const d = new Date("2026-02-15T10:30:00Z");
    expect(formatDate(d)).toBe("15 Feb 2026");
  });

  it("handles null and undefined gracefully", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(undefined)).toBe("—");
  });

  it("converts order YYYY-MM-DD dates to IST timestamps and back without day shifts", () => {
    const iso = orderDateToCreatedAtIso("2026-12-03");
    expect(iso).toBe("2026-12-03T12:00:00+05:30");
    expect(toIstYMD(iso!)).toBe("2026-12-03");
    expect(formatDate(iso!)).toBe("03 Dec 2026");
    // Late evening UTC converts cleanly to next IST calendar date
    expect(toIstYMD("2026-12-03T20:00:00Z")).toBe("2026-12-04");
    expect(orderDateToCreatedAtIso("bad-date")).toBeNull();
  });
});

