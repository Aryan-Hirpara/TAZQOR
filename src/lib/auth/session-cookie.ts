export const SESSION_COOKIE_NAME = "tazqor_session";
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days

export interface SignedSessionPayload {
  userId: string;
  email: string;
  role: string;
  fullName: string;
  businessId: string;
  iat: number;
  exp: number;
}

const DOMAIN_SALT = "tazqor-session-hmac-v1:";

function resolveSigningSecret(explicitSecret?: string): string {
  if (explicitSecret && explicitSecret.trim()) {
    return explicitSecret.trim();
  }
  const envSecret =
    process.env.AUTH_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.TAZQOR_ADMIN_PASSWORD ||
    process.env.CRON_SECRET ||
    "";

  return envSecret.trim();
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`${DOMAIN_SALT}${secret}`)
  );
  return globalThis.crypto.subtle.importKey(
    "raw",
    digest,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

/**
 * Signs a session payload into `<base64url(payload)>.<base64url(hmac_sha256)>`.
 * Compatible with both Next.js Edge Proxy and Node.js route handlers.
 */
export async function signSessionToken(
  input: Omit<SignedSessionPayload, "iat" | "exp">,
  options?: { secret?: string; nowMs?: number; ttlSeconds?: number }
): Promise<string> {
  const secret = resolveSigningSecret(options?.secret);
  if (!secret) {
    throw new Error(
      "Missing server session signing secret (configure AUTH_SECRET, SESSION_SECRET, or SUPABASE_SERVICE_ROLE_KEY)."
    );
  }

  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = (options?.ttlSeconds ?? SESSION_MAX_AGE_SECONDS) * 1000;
  const payload: SignedSessionPayload = {
    ...input,
    iat: nowMs,
    exp: nowMs + ttlMs,
  };

  const encoder = new TextEncoder();
  const encodedPayload = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sigBuffer = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(encodedPayload)
  );
  const encodedSig = toBase64Url(new Uint8Array(sigBuffer));
  return `${encodedPayload}.${encodedSig}`;
}

/**
 * Verifies cryptographic HMAC-SHA256 signature and expiration of a session token.
 * Rejects forged, malformed, expired, or legacy unsigned base64 cookies cleanly.
 */
export async function verifySessionToken(
  token: string | undefined | null,
  options?: { secret?: string; nowMs?: number }
): Promise<SignedSessionPayload | null> {
  if (!token || typeof token !== "string") return null;
  const trimmed = token.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx <= 0 || dotIdx !== trimmed.lastIndexOf(".")) {
    return null;
  }

  const secret = resolveSigningSecret(options?.secret);
  if (!secret) return null;

  const encodedPayload = trimmed.slice(0, dotIdx);
  const encodedSig = trimmed.slice(dotIdx + 1);
  if (!encodedPayload || !encodedSig) return null;

  const sigBytes = fromBase64Url(encodedSig);
  const payloadBytes = fromBase64Url(encodedPayload);
  if (!sigBytes || !payloadBytes) return null;

  try {
    const encoder = new TextEncoder();
    const key = await importHmacKey(secret);
    const sigCopy = new Uint8Array(sigBytes.length);
    sigCopy.set(sigBytes);

    const isValidSig = await globalThis.crypto.subtle.verify(
      "HMAC",
      key,
      sigCopy.buffer as ArrayBuffer,
      encoder.encode(encodedPayload)
    );
    if (!isValidSig) return null;

    const decoded = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<SignedSessionPayload>;
    if (
      !decoded ||
      typeof decoded.email !== "string" ||
      !decoded.email.trim() ||
      typeof decoded.userId !== "string" ||
      !decoded.userId.trim() ||
      typeof decoded.businessId !== "string" ||
      !decoded.businessId.trim() ||
      typeof decoded.exp !== "number" ||
      !Number.isFinite(decoded.exp)
    ) {
      return null;
    }

    const nowMs = options?.nowMs ?? Date.now();
    if (decoded.exp <= nowMs) {
      return null;
    }

    return {
      userId: decoded.userId,
      email: decoded.email,
      role: typeof decoded.role === "string" && decoded.role ? decoded.role : "admin",
      fullName: typeof decoded.fullName === "string" && decoded.fullName ? decoded.fullName : "TAZQOR Owner",
      businessId: decoded.businessId,
      iat: typeof decoded.iat === "number" ? decoded.iat : 0,
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}

/**
 * Prevents Open Redirect vulnerabilities by ensuring post-auth redirects target
 * local application paths only (never protocol-relative `//evil.com` or external URLs).
 */
export function sanitizeRedirectPath(
  raw: string | null | undefined,
  fallback = "/dashboard"
): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    /[\r\n\0]/.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}
