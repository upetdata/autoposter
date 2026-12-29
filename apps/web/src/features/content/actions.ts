"use server";

import { AppError, actionError, actionOk, type ActionResult } from "@autoposter/core";
import { requirePermission } from "@/server/auth/rbac";
import { listContentForWorkspace, type ContentListResult } from "@/server/queries/content";

export async function loadMoreContent(input: {
  status?: string | null;
  kind?: string | null;
  pageId?: string | null;
  cursor?: string | null;
}): Promise<ActionResult<ContentListResult>> {
  try {
    const context = await requirePermission("content.view");
    const result = await listContentForWorkspace({
      workspaceId: context.activeWorkspaceId,
      timeZone: context.workspace.timezone,
      status: input?.status ?? null,
      kind: input?.kind ?? null,
      pageId: input?.pageId ?? null,
      cursor: input?.cursor ?? null,
    });
    return actionOk(result);
  } catch (error) {
    return actionError(error instanceof AppError ? error : new AppError("INTERNAL_ERROR"));
  }
}
