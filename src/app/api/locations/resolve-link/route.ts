import { NextResponse } from "next/server";
import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import {
  isGoogleShortMapsUrl,
  parseCoordinatesOrMapsUrl,
} from "@/lib/customers/location-picker";

export async function GET(request: Request) {
  try {
    const auth = await getAuthenticatedRouteDb();
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(request.url);
    const rawUrl = (searchParams.get("url") || "").trim();

    if (!isGoogleShortMapsUrl(rawUrl)) {
      return NextResponse.json(
        { error: "Only Google Maps short links are supported." },
        { status: 400 }
      );
    }

    let currentUrl = rawUrl;
    for (let hop = 0; hop < 4; hop += 1) {
      const parsed = parseCoordinatesOrMapsUrl(currentUrl);
      if (parsed) {
        return NextResponse.json({ result: parsed });
      }

      const res = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });

      const location = res.headers.get("location");
      if (!location) break;

      const resolved = new URL(location, currentUrl).toString();
      currentUrl = resolved;

      const afterRedirect = parseCoordinatesOrMapsUrl(currentUrl);
      if (afterRedirect) {
        return NextResponse.json({ result: afterRedirect });
      }
    }

    return NextResponse.json({ result: null });
  } catch {
    return NextResponse.json({ result: null });
  }
}
