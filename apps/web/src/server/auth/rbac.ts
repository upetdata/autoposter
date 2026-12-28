import { AppError, can, type PermissionAction } from "@autoposter/core";
import {
  requireWorkspaceMember,
  type GuardOptions,
  type WorkspaceAuthContext,
} from "./guards";

/**
 * Verifikasi keanggotaan workspace (dari sesi/DB) lalu cek izin peran lewat
 * matriks terpusat. `options.workspaceId` hanya untuk pemanggil internal,
 * bukan input klien mentah.
 */
export async function requirePermission(
  action: PermissionAction,
  options: GuardOptions = {},
): Promise<WorkspaceAuthContext> {
  const context = await requireWorkspaceMember([], options);
  if (!can(context.membership.role, action)) {
    throw new AppError("FORBIDDEN");
  }
  return context;
}

/**
 * Pastikan record milik workspace aktif. Record workspace lain diperlakukan
 * seperti tidak ada (404) agar keberadaannya tidak bocor.
 */
export function assertResourceInWorkspace<T extends { workspaceId: string }>(
  context: Pick<WorkspaceAuthContext, "activeWorkspaceId">,
  resource: T | null | undefined,
): T {
  if (!resource || resource.workspaceId !== context.activeWorkspaceId) {
    throw new AppError("NOT_FOUND");
  }
  return resource;
}
