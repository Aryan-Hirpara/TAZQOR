import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sanitizeRedirectPath } from "@/lib/auth/session-cookie";

/**
 * Handles Supabase Auth PKCE callback code exchange for email verification,
 * magic links, and password reset redirects cleanly into SSR cookies.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const nextPath = sanitizeRedirectPath(searchParams.get("next"), "/dashboard");

  if (code) {
    try {
      const supabase = await createClient();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        return NextResponse.redirect(`${origin}${nextPath}`);
      }
    } catch {
      // Fall through to login error redirect
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}
