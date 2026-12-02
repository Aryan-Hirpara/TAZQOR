import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
  verifySessionToken,
} from "@/lib/auth/session-cookie";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const supabaseKey =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  "";

function applyRefreshedCookiesAndHeaders(
  target: NextResponse,
  source: NextResponse
): NextResponse {
  source.cookies.getAll().forEach((cookie) => {
    target.cookies.set(cookie);
  });
  for (const header of ["cache-control", "expires", "pragma"]) {
    const value = source.headers.get(header);
    if (value) target.headers.set(header, value);
  }
  return target;
}

export const updateSession = async (request: NextRequest) => {
  const { pathname, search } = request.nextUrl;

  let supabaseResponse = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  let hasValidSupabaseSession = false;

  if (
    supabaseUrl &&
    supabaseKey &&
    !supabaseUrl.includes("placeholder") &&
    !supabaseKey.includes("placeholder")
  ) {
    try {
      const supabase = createServerClient(supabaseUrl, supabaseKey, {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet, headers) {
            cookiesToSet.forEach(({ name, value }) =>
              request.cookies.set(name, value)
            );
            supabaseResponse = NextResponse.next({
              request,
            });
            cookiesToSet.forEach(({ name, value, options }) =>
              supabaseResponse.cookies.set(name, value, options)
            );
            if (headers) {
              Object.entries(headers).forEach(([key, value]) =>
                supabaseResponse.headers.set(key, value)
              );
            }
          },
        },
      });

      const { data } = await supabase.auth.getClaims();
      hasValidSupabaseSession = Boolean(data?.claims?.sub);
    } catch {
      // Fall through cleanly if auth check cannot run
    }
  }

  const customSessionCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const signedSession = await verifySessionToken(customSessionCookie);

  const isAuthenticated = Boolean(hasValidSupabaseSession || signedSession);
  const isLoginPage = pathname === "/login";
  const isApiRoute = pathname.startsWith("/api/");

  // Let /api/notifications/poll with an explicit Bearer token pass to its own CRON_SECRET handler
  if (
    pathname === "/api/notifications/poll" &&
    request.headers.get("authorization")?.startsWith("Bearer ")
  ) {
    return supabaseResponse;
  }

  // Return clean 401 JSON on unauthenticated API calls instead of HTML login redirects
  if (isApiRoute && !isAuthenticated) {
    return applyRefreshedCookiesAndHeaders(
      NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401 }
      ),
      supabaseResponse
    );
  }

  if (isAuthenticated && isLoginPage) {
    const nextPath = sanitizeRedirectPath(
      request.nextUrl.searchParams.get("returnUrl"),
      "/dashboard"
    );
    return applyRefreshedCookiesAndHeaders(
      NextResponse.redirect(new URL(nextPath, request.url)),
      supabaseResponse
    );
  }

  if (pathname === "/") {
    const target = isAuthenticated ? "/dashboard" : "/login";
    return applyRefreshedCookiesAndHeaders(
      NextResponse.redirect(new URL(target, request.url)),
      supabaseResponse
    );
  }

  if (!isAuthenticated && !isLoginPage) {
    const loginUrl = new URL("/login", request.url);
    const requestedPath = sanitizeRedirectPath(`${pathname}${search}`, "/dashboard");
    loginUrl.searchParams.set("returnUrl", requestedPath);
    return applyRefreshedCookiesAndHeaders(
      NextResponse.redirect(loginUrl),
      supabaseResponse
    );
  }

  return supabaseResponse;
};

export const createClient = updateSession;
