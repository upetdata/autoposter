"use server";

import {
  AppError,
  actionError,
  actionOk,
  decryptToken,
  uuidSchema,
  type ActionResult,
} from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import {
  MetaApiError,
  classifyMetaError,
  listManagedPages,
  type ManagedPage,
} from "@autoposter/meta";
import { requirePermission } from "@/server/auth/rbac";
import { savePageCandidates } from "@/server/meta/page-candidates";
import type { PageCandidateView } from "./pages-utils";

const ACTIVE_META_STATUSES = ["CONNECTED", "NEEDS_RECONNECT"] as const;

function toMetaAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof MetaApiError && classifyMetaError(error) === "AUTH") {
    return new AppError("META_AUTH_ERROR");
  }
  return new AppError("META_API_ERROR");
}

/** Ambil ulang kandidat Halaman dari Meta saat cache Redis 10 menit kedaluwarsa. */
export async function reloadFacebookPageCandidates(input: {
  metaAccountId: string;
}): Promise<ActionResult<PageCandidateView[]>> {
  try {
    const parsed = uuidSchema.safeParse(input?.metaAccountId);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("meta.manage");
    const workspaceId = context.activeWorkspaceId;
    const db = getPrisma();

    const account = await db.metaAccount.findFirst({
      where: { id: parsed.data, workspaceId },
      select: {
        id: true,
        status: true,
        userTokenCiphertext: true,
        userTokenIv: true,
        userTokenTag: true,
        tokenKeyVersion: true,
      },
    });
    if (
      !account ||
      !ACTIVE_META_STATUSES.some((status) => status === account.status)
    ) {
      throw new AppError("META_ACCOUNT_NOT_FOUND");
    }

    let userToken: string;
    try {
      userToken = decryptToken({
        ciphertext: account.userTokenCiphertext,
        iv: account.userTokenIv,
        authTag: account.userTokenTag,
        keyVersion: account.tokenKeyVersion,
      });
    } catch {
      throw new AppError("META_AUTH_ERROR");
    }

    let pages: ManagedPage[];
    try {
      pages = await listManagedPages(userToken);
    } catch (error) {
      throw toMetaAppError(error);
    }

    try {
      await savePageCandidates(workspaceId, account.id, pages);
    } catch {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "meta_page_candidates_refresh_save_failed",
          metaAccountId: account.id,
        }),
      );
    }

    return actionOk(
      pages.map((page) => ({
        fbPageId: page.fbPageId,
        name: page.name,
        pictureUrl: page.pictureUrl,
        tasks: [...page.tasks],
        canCreateContent: page.canCreateContent,
      })),
    );
  } catch (error) {
    return actionError(error);
  }
}
