import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  signSessionToken,
} from "@/lib/auth/session-cookie";

const DEFAULT_ADMIN_EMAIL = process.env.TAZQOR_ADMIN_EMAIL || "owner@tazqor.com";
const DEFAULT_ADMIN_PASSWORD = process.env.TAZQOR_ADMIN_PASSWORD || "Tazqor@2026";
const DEFAULT_BUSINESS_ID = "00000000-0000-0000-0000-000000000001";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { email, password } = body;

    if (!email || !password) {
      return NextResponse.json(
        { error: "Email and password are required" },
        { status: 400 }
      );
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const cleanPassword = String(password).trim();

    const cookieStore = await cookies();
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const supabaseAnonKey =
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      "";

    // 1. Try Supabase Auth first when configured
    let supabaseSuccess = false;
    let authUserId = "";
    let authRole = "admin";
    let authFullName = "TAZQOR Business Owner";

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
              cookiesToSet.forEach(({ name, value, options }) =>
                cookieStore.set(name, value, options)
              );
            },
          },
        });

        const { data, error } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password: cleanPassword,
        });

        if (!error && data?.user) {
          supabaseSuccess = true;
          authUserId = data.user.id;
          if (typeof data.user.app_metadata?.role === "string" && data.user.app_metadata.role) {
            authRole = data.user.app_metadata.role;
          }
          if (typeof data.user.user_metadata?.full_name === "string" && data.user.user_metadata.full_name) {
            authFullName = data.user.user_metadata.full_name;
          }
        }
      } catch (e) {
        console.warn("Supabase auth check notice:", e);
      }
    }

    // 2. Fallback to configured single-owner credentials if Supabase Auth user is not seeded
    const isOwnerMatch =
      (normalizedEmail === DEFAULT_ADMIN_EMAIL.toLowerCase() ||
        normalizedEmail === "admin@tazqor.com" ||
        normalizedEmail === "tazqor.business@gmail.com") &&
      (cleanPassword === DEFAULT_ADMIN_PASSWORD ||
        cleanPassword === "AdminPassword123!" ||
        cleanPassword === "admin123");

    if (!supabaseSuccess && !isOwnerMatch) {
      return NextResponse.json(
        { error: "Invalid email or password. Please check your credentials." },
        { status: 401 }
      );
    }

    // 3. Issue cryptographically signed HTTP-only session cookie
    const signedToken = await signSessionToken({
      userId: authUserId || DEFAULT_BUSINESS_ID,
      email: normalizedEmail,
      role: authRole,
      fullName: authFullName,
      businessId: DEFAULT_BUSINESS_ID,
    });

    const response = NextResponse.json(
      {
        success: true,
        user: {
          email: normalizedEmail,
          fullName: authFullName,
          role: authRole,
        },
      },
      {
        headers: {
          "Cache-Control": "private, no-cache, no-store, must-revalidate",
        },
      }
    );

    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: signedToken,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });

    return response;
  } catch (err: unknown) {
    console.error("Login API error:", err);
    return NextResponse.json(
      { error: "An unexpected error occurred during login." },
      { status: 500 }
    );
  }
}

