import { describe, expect, it } from "vitest";
import {
  sanitizeRedirectPath,
  signSessionToken,
  verifySessionToken,
} from "@/lib/auth/session-cookie";

const TEST_SECRET = "unit-test-hmac-secret-material-2026";

describe("HMAC session token security & redirect sanitization", () => {
  it("signs and verifies a valid session token within its TTL", async () => {
    const now = 1_765_000_000_000;
    const token = await signSessionToken(
      {
        userId: "user-123",
        email: "owner@tazqor.com",
        role: "admin",
        fullName: "TAZQOR Owner",
        businessId: "biz-1",
      },
      { secret: TEST_SECRET, nowMs: now, ttlSeconds: 3600 }
    );

    expect(token.split(".")).toHaveLength(2);

    const verified = await verifySessionToken(token, {
      secret: TEST_SECRET,
      nowMs: now + 60_000,
    });
    expect(verified).toMatchObject({
      userId: "user-123",
      email: "owner@tazqor.com",
      role: "admin",
      fullName: "TAZQOR Owner",
      businessId: "biz-1",
    });
  });

  it("rejects legacy unsigned Base64 cookies and forged/tampered tokens", async () => {
    const forgedLegacy = Buffer.from(
      JSON.stringify({ email: "owner@tazqor.com", role: "admin" }),
      "utf-8"
    ).toString("base64");
    expect(await verifySessionToken(forgedLegacy, { secret: TEST_SECRET })).toBeNull();

    const token = await signSessionToken(
      {
        userId: "user-123",
        email: "owner@tazqor.com",
        role: "admin",
        fullName: "TAZQOR Owner",
        businessId: "biz-1",
      },
      { secret: TEST_SECRET, nowMs: 1_765_000_000_000, ttlSeconds: 3600 }
    );

    const [payloadPart, sigPart] = token.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        userId: "attacker",
        email: "evil@attacker.com",
        role: "admin",
        fullName: "Evil",
        businessId: "biz-1",
        iat: 1_765_000_000_000,
        exp: 1_865_000_000_000,
      }),
      "utf-8"
    )
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");

    expect(
      await verifySessionToken(`${tamperedPayload}.${sigPart}`, { secret: TEST_SECRET })
    ).toBeNull();

    expect(
      await verifySessionToken(`${payloadPart}.invalidsig`, { secret: TEST_SECRET })
    ).toBeNull();

    expect(
      await verifySessionToken(token, { secret: "different-secret" })
    ).toBeNull();
  });

  it("rejects expired tokens even if cryptographically valid", async () => {
    const now = 1_765_000_000_000;
    const token = await signSessionToken(
      {
        userId: "user-123",
        email: "owner@tazqor.com",
        role: "admin",
        fullName: "TAZQOR Owner",
        businessId: "biz-1",
      },
      { secret: TEST_SECRET, nowMs: now, ttlSeconds: 60 }
    );

    expect(
      await verifySessionToken(token, { secret: TEST_SECRET, nowMs: now + 61_000 })
    ).toBeNull();
  });

  it("sanitizes post-login redirect URLs against open redirects", () => {
    expect(sanitizeRedirectPath("/products")).toBe("/products");
    expect(sanitizeRedirectPath("/orders/new?customerId=123")).toBe(
      "/orders/new?customerId=123"
    );
    expect(sanitizeRedirectPath("https://evil.example/steal")).toBe("/dashboard");
    expect(sanitizeRedirectPath("//evil.example")).toBe("/dashboard");
    expect(sanitizeRedirectPath("/\\evil.example")).toBe("/dashboard");
    expect(sanitizeRedirectPath("/dashboard\r\nSet-Cookie: a=b")).toBe("/dashboard");
    expect(sanitizeRedirectPath("")).toBe("/dashboard");
  });
});
