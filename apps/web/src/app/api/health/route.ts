import { getEnv } from "@autoposter/config";
import { checkDatabase, checkRedis } from "@/server/health/checks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const [db, redis] = await Promise.all([checkDatabase(), checkRedis()]);
  const healthy = db === "ok" && redis === "ok";
  return Response.json(
    {
      status: healthy ? "ok" : "degraded",
      checks: { db, redis },
      version: getEnv("common").APP_VERSION,
    },
    {
      status: healthy ? 200 : 503,
      headers: { "cache-control": "no-store" },
    },
  );
}
