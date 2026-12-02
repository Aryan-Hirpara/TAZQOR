import { NextResponse } from "next/server";
import { fetchGmailInbox, getMailConfig } from "@/lib/mail/gmail";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";

export async function GET() {
  const auth = await getAuthenticatedRouteDb();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const config = getMailConfig();

  if (!config.isConfigured) {
    return NextResponse.json({
      connected: false,
      configured: false,
      isLive: false,
      email: config.user || "",
      messages: [],
      unreadCount: 0,
      requiresAppPassword: true,
      hint: "Connect a Google App Password to sync live business emails.",
    });
  }

  const result = await fetchGmailInbox(20);

  if (!result.connected) {
    return NextResponse.json({
      connected: false,
      configured: true,
      isLive: false,
      email: config.user || "",
      messages: [],
      unreadCount: 0,
      requiresAppPassword: true,
      error: result.error,
    });
  }

  return NextResponse.json({
    connected: true,
    configured: true,
    isLive: true,
    email: result.email,
    messages: result.messages,
    unreadCount: result.unreadCount,
  });
}
