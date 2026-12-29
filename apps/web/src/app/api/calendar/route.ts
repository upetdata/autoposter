import {
  AppError,
  calendarQuerySchema,
  resolveCorrelationId,
  toErrorResponse,
} from "@autoposter/core";
import { requireWorkspaceMember } from "@/server/auth/guards";
import { getCalendarItems } from "@/server/queries/calendar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    const context = await requireWorkspaceMember([], { headers: request.headers });
    const parsed = calendarQuerySchema.safeParse({
      from: readQueryParam(url, "from"),
      to: readQueryParam(url, "to"),
      pageId: readQueryParam(url, "pageId"),
      status: readQueryParam(url, "status"),
    });
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }

    const result = await getCalendarItems({
      workspaceId: context.activeWorkspaceId,
      timeZone: context.workspace.timezone,
      from: parsed.data.from,
      to: parsed.data.to,
      pageId: parsed.data.pageId,
      status: parsed.data.status,
    });
    return jsonResponse(result, 200, correlationId);
  } catch (error) {
    const { status, body } = toErrorResponse(error, correlationId);
    return jsonResponse(body, status, correlationId);
  }
}
