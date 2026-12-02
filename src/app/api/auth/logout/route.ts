import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session-cookie";

async function clearSupabaseAndSessionCookies(
  cookieStore: Awaited<ReturnType<typeof cookies>>,
  response: NextResponse
) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";

  if (
    supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes("placeholder") &&
    !supabaseAnonKey.includes("placeholder")
  ) {
    try {
      const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
        cookies: {
          getAll() {
            return cookieStore.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
              response.cookies.set(name, value, options);
            });
          },
        },
      });
      await supabase.auth.signOut();
    } catch {
      // Best effort sign-out
    }
  }

  // Clear signed session cookie and any remaining sb-* auth cookies explicitly
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });

  for (const c of cookieStore.getAll()) {
    if (c.name.startsWith("sb-")) {
      response.cookies.set({
        name: c.name,
        value: "",
        path: "/",
        maxAge: 0,
        expires: new Date(0),
      });
    }
  }
}

export async function POST() {
  try {
    const cookieStore = await cookies();
    const response = NextResponse.json(
      { success: true },
      { headers: { "Cache-Control": "private, no-cache, no-store, must-revalidate" } }
    );
    await clearSupabaseAndSessionCookies(cookieStore, response);
    return response;
  } catch {
    return NextResponse.json({ error: "Logout failed" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const cookieStore = await cookies();
  const res = NextResponse.redirect(new URL("/login", request.url), {
    headers: { "Cache-Control": "private, no-cache, no-store, must-revalidate" },
  });
  await clearSupabaseAndSessionCookies(cookieStore, res);
  return res;
}

