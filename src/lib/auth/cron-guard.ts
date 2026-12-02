import { getAuthenticatedRouteDb } from "@/lib/supabase/route-db";
import { createAdminClient } from "@/lib/supabase/server";

const DEFAULT_BUSINESS_ID = "00000000-0000-0000-0000-000000000001";

type CronAuthResult =
  | {
      ok: true;
      db: NonNullable<ReturnType<typeof createAdminClient>> | Extract<Awaited<ReturnType<typeof getAuthenticatedRouteDb>>, { ok: true }>["db"];
      businessId: string;
      mode: "cron" | "session";
    }
  | { ok: false; status: 401 | 500; error: string };

/**
 * Authorizes scheduled endpoints via valid `Authorization: Bearer <CRON_SECRET>`
 * OR an authenticated interactive owner session. Rejects unauthenticated callers with 401.
 */
export async function authorizeCronOrAuthenticatedRequest(
  request: Request
): Promise<CronAuthResult> {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET?.trim();

  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    const admin = createAdminClient();
    if (!admin) {
      return { ok: false, status: 500, error: "Database unavailable" };
    }
    return {
      ok: true,
      db: admin,
      businessId: DEFAULT_BUSINESS_ID,
      mode: "cron",
    };
  }

  const sessionAuth = await getAuthenticatedRouteDb();
  if (sessionAuth.ok) {
    return {
      ok: true,
      db: sessionAuth.db,
      businessId: sessionAuth.session.businessId,
      mode: "session",
    };
  }

  return { ok: false, status: 401, error: "Unauthorized" };
}
