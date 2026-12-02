import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session-cookie";

export interface UserSession {
  userId: string;
  email?: string;
  businessId: string;
  fullName: string;
  role: string;
}

const DEFAULT_BUSINESS_ID = "00000000-0000-0000-0000-000000000001";

/**
 * Returns the verified authenticated session for Server Components and Route Handlers.
 * Validates Supabase Auth server-side (`getUser()`) first, then checks the
 * HMAC-SHA256 signed `tazqor_session` cookie. Never trusts unsigned cookies.
 */
export async function getSession(): Promise<UserSession | null> {
  // 1. Verify Supabase Auth user server-side (guards against deleted/revoked sessions)
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (supabaseUrl && !supabaseUrl.includes("placeholder")) {
      const supabase = await createClient();
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();

      if (!error && user) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("business_id, full_name, role")
          .eq("id", user.id)
          .maybeSingle();

        const appRole =
          typeof user.app_metadata?.role === "string" && user.app_metadata.role
            ? user.app_metadata.role
            : null;

        return {
          userId: user.id,
          email: user.email,
          businessId: profile?.business_id || DEFAULT_BUSINESS_ID,
          fullName: profile?.full_name || user.email || "TAZQOR Owner",
          role: profile?.role || appRole || "admin",
        };
      }
    }
  } catch {
    // Fall through cleanly to signed session verification
  }

  // 2. Verify HMAC-signed owner session cookie
  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const verified = await verifySessionToken(sessionCookie);
    if (verified) {
      return {
        userId: verified.userId,
        email: verified.email,
        businessId: verified.businessId,
        fullName: verified.fullName,
        role: verified.role,
      };
    }
  } catch {
    // Invalid or missing cookie
  }

  return null;
}

export async function requireAuth(): Promise<UserSession> {
  const session = await getSession();
  if (!session) {
    throw new Error("Unauthorized");
  }
  return session;
}
