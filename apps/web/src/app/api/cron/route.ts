import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { getEnv } from "@autoposter/config";
import { AppError, resolveCorrelationId, toErrorResponse } from "@autoposter/core";
import { MAINTENANCE_TASKS, enqueueMaintenance } from "@autoposter/queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cronBodySchema = z.object({
  jobs: z.array(z.enum(MAINTENANCE_TASKS)).optional(),
});

function jsonResponse(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function isAuthorized(request: Request, secret: string): boolean {
  const header = request.headers.get("authorization");
  if (!header || !header.startsWith("Bearer ")) return false;
  const token = header.slice("Bearer ".length);
  const expected = createHash("sha256").update(secret).digest();
  const actual = createHash("sha256").update(token).digest();
  return timingSafeEqual(expected, actual);
}

function minuteStamp(date: Date): string {
  const iso = date.toISOString();
  return `${iso.slice(0, 10).replace(/-/g, "")}${iso.slice(11, 16).replace(":", "")}`;
}

export async function POST(request: Request): Promise<Response> {
  const correlationId = resolveCorrelationId(request.headers.get("x-correlation-id"));
  try {
    const env = getEnv("web");
    if (!isAuthorized(request, env.CRON_SECRET)) {
      throw new AppError("UNAUTHENTICATED", { httpStatus: 401, message: "Unauthorized" });
    }

    const text = await request.text();
    let body: unknown = {};
    if (text.trim() !== "") {
      try {
        body = JSON.parse(text);
      } catch {
        throw new AppError("VALIDATION_ERROR", { message: "Body harus JSON yang valid." });
      }
    }
    const parsed = cronBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }

    const jobs = [...new Set(parsed.data.jobs ?? [...MAINTENANCE_TASKS])];
    const stamp = minuteStamp(new Date());
    for (const job of jobs) {
      await enqueueMaintenance(
        { task: job, correlationId },
        { jobId: `cron:${job}:${stamp}` },
      );
    }
    return jsonResponse({ enqueued: jobs }, 202);
  } catch (error) {
    const { status, body } = toErrorResponse(error, correlationId);
    return jsonResponse(body, status);
  }
}

function methodNotAllowed(): Response {
  return Response.json(
    { error: { code: "METHOD_NOT_ALLOWED", message: "Method not allowed" } },
    {
      status: 405,
      headers: { "cache-control": "no-store", allow: "POST" },
    },
  );
}

export const GET = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
export const HEAD = methodNotAllowed;
