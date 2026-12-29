import { AppError, resolveCorrelationId, toErrorResponse, uuidSchema } from "@autoposter/core";
import { requireWorkspaceMember } from "@/server/auth/guards";
import { completeUpload } from "@/server/media/upload-service";
import { assertTrustedOrigin } from "@/server/security/origin";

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

export async function POST(
  request: Request,
  context: { params: Promise<{ mediaId: string }> },
): Promise<Response> {
  const correlationId = resolveCorrelationId(request.headers.get("x-correlation-id"));
  try {
    assertTrustedOrigin(request);
    const authContext = await requireWorkspaceMember(["OWNER", "ADMIN", "EDITOR"], {
      headers: request.headers,
    });
    const { mediaId } = await context.params;
    const parsed = uuidSchema.safeParse(mediaId);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { message: "mediaId tidak valid." });
    }

    const result = await completeUpload({
      workspaceId: authContext.activeWorkspaceId,
      mediaId: parsed.data,
    });
    return jsonResponse(result, 200, correlationId);
  } catch (error) {
    const { status, body } = toErrorResponse(error, correlationId);
    return jsonResponse(body, status, correlationId);
  }
}
