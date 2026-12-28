import { z } from "zod";
import {
  AppError,
  cursorPaginationSchema,
  resolveCorrelationId,
  toErrorResponse,
} from "@autoposter/core";
import { requirePermission } from "@/server/auth/rbac";
import { listNotificationsForUser } from "@/server/notifications/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const notificationsQuerySchema = cursorPaginationSchema.extend({
  unreadOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

function jsonResponse(body: unknown, status = 200, correlationId?: string): Response {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store",
      ...(correlationId ? { "x-correlation-id": correlationId } : {}),
    },
  });
}

function readQueryParam(url: URL, key: string): string | undefined {
  const value = url.searchParams.get(key);
  return value === null || value === "" ? undefined : value;
}

export async function GET(request: Request): Promise<Response> {
  const correlationId = resolveCorrelationId(request.headers.get("x-correlation-id"));
  try {
    const url = new URL(request.url);
    const parsed = notificationsQuerySchema.safeParse({
      unreadOnly: readQueryParam(url, "unreadOnly"),
      cursor: readQueryParam(url, "cursor"),
      limit: readQueryParam(url, "limit"),
    });
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }

    // Guard memvalidasi sesi + keanggotaan workspace aktif dari cookie; workspaceId klien tidak dipercaya.
    const context = await requirePermission("notifications.view", { headers: request.headers });
    const result = await listNotificationsForUser({
      workspaceId: context.activeWorkspaceId,
      userId: context.session.user.id,
      unreadOnly: parsed.data.unreadOnly,
      cursor: parsed.data.cursor,
      limit: parsed.data.limit,
    });
    return jsonResponse(result, 200, correlationId);
  } catch (error) {
    const { status, body } = toErrorResponse(error, correlationId);
    return jsonResponse(body, status, correlationId);
  }
}
