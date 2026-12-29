import {
  AppError,
  RATE_LIMIT_POLICIES,
  aiCaptionsApiInputSchema,
  rateLimitHeaders,
  resolveCorrelationId,
  toErrorResponse,
} from "@autoposter/core";
import { getAuthRateLimiter } from "@/server/auth/auth-rate-limit";
import { requireWorkspaceMember } from "@/server/auth/guards";
import { aiCaptionsRateLimitKey, generateCaptions } from "@/server/ai/caption-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function jsonResponse(
  body: unknown,
  status = 200,
  correlationId?: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store",
      ...(correlationId ? { "x-correlation-id": correlationId } : {}),
      ...extraHeaders,
    },
  });
}

function retryAfterSeconds(error: AppError): number | null {
  const details = error.details as { retryAfterSeconds?: unknown } | undefined;
  return typeof details?.retryAfterSeconds === "number" && details.retryAfterSeconds > 0
    ? details.retryAfterSeconds
    : null;
}

async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError("VALIDATION_ERROR", { message: "Body harus berupa JSON yang valid." });
  }
}

export async function POST(request: Request): Promise<Response> {
  const correlationId = resolveCorrelationId(request.headers.get("x-correlation-id"));
  try {
    const context = await requireWorkspaceMember(["OWNER", "ADMIN", "EDITOR"], {
      headers: request.headers,
    });

    const parsed = aiCaptionsApiInputSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }

    const rateLimit = await getAuthRateLimiter().enforce(
      aiCaptionsRateLimitKey(context.session.user.id),
      RATE_LIMIT_POLICIES.aiCaptions,
    );

    const result = await generateCaptions({
      workspaceId: context.activeWorkspaceId,
      userId: context.session.user.id,
      workspaceTimezone: context.workspace.timezone,
      ...parsed.data,
    });
    return jsonResponse(result, 200, correlationId, rateLimitHeaders(rateLimit));
  } catch (error) {
    const { status, body } = toErrorResponse(error, correlationId);
    const extraHeaders: Record<string, string> = {};
    if (error instanceof AppError) {
      const seconds = retryAfterSeconds(error);
      if (seconds) extraHeaders["retry-after"] = String(seconds);
    }
    return jsonResponse(body, status, correlationId, extraHeaders);
  }
}
