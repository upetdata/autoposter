"use server";

import { z } from "zod";
import {
  AppError,
  META_CREATE_CONTENT_TASK,
  MAX_ACTIVE_PAGES,
  actionError,
  actionOk,
  decryptToken,
  encryptToken,
  type ActionResult,
  type FacebookPageStatus,
} from "@autoposter/core";
import { getPrisma, type Prisma } from "@autoposter/db";
import {
  MetaApiError,
  classifyMetaError,
  getMe,
  getPageInfo,
  listManagedPages,
  type ManagedPage,
  type PageInfo,
} from "@autoposter/meta";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { requirePermission } from "@/server/auth/rbac";
import { getPageCandidates, savePageCandidates } from "@/server/meta/page-candidates";

const ACTIVE_META_STATUSES = ["CONNECTED", "NEEDS_RECONNECT"] as const;

const selectFacebookPagesSchema = z.object({
  metaAccountId: z.string().uuid("metaAccountId tidak valid"),
  fbPageIds: z
    .array(z.string().trim().min(1, "fbPageId tidak valid").max(128))
    .min(1, "Pilih minimal satu Halaman")
    .max(50)
    .transform((ids) => [...new Set(ids)]),
});

export interface SelectFacebookPagesResult {
  pages: Array<{
    id: string;
    fbPageId: string;
    name: string;
    pictureUrl: string | null;
    status: FacebookPageStatus;
  }>;
  activePageCount: number;
}

export interface SyncFacebookPagesResult {
  accountsChecked: number;
  accountsNeedsReconnect: number;
  pagesUpdated: number;
  pagesNeedsReconnect: number;
  pagesRecovered: number;
  failedAccounts: number;
}

function isActiveMetaStatus(status: string): boolean {
  return ACTIVE_META_STATUSES.some((item) => item === status);
}

function toMetaAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof MetaApiError && classifyMetaError(error) === "AUTH") {
    return new AppError("META_AUTH_ERROR");
  }
  return new AppError("META_API_ERROR");
}

function decryptAccountUserToken(account: {
  userTokenCiphertext: string;
  userTokenIv: string;
  userTokenTag: string;
  tokenKeyVersion: number;
}): string {
  try {
    return decryptToken({
      ciphertext: account.userTokenCiphertext,
      iv: account.userTokenIv,
      authTag: account.userTokenTag,
      keyVersion: account.tokenKeyVersion,
    });
  } catch {
    throw new AppError("META_AUTH_ERROR");
  }
}

async function recoverReconnectSchedules(_pageId: string): Promise<void> {
  // ponytail: recovery reconnect (T-37) belum ada; T-37 mengganti hook ini dengan recoverHeldSchedulesForPage.
  void _pageId;
}

function pageTokenColumns(encrypted: ReturnType<typeof encryptToken>) {
  return {
    pageTokenCiphertext: encrypted.ciphertext,
    pageTokenIv: encrypted.iv,
    pageTokenTag: encrypted.authTag,
    tokenKeyVersion: encrypted.keyVersion,
  };
}

/**
 * Simpan Halaman terpilih untuk MetaAccount milik workspace aktif.
 * Kandidat diambil dari Redis; bila kedaluwarsa, daftar diambil ulang dari Meta
 * memakai user token terenkripsi milik akun.
 */
export async function selectFacebookPages(input: {
  metaAccountId: string;
  fbPageIds: string[];
}): Promise<ActionResult<SelectFacebookPagesResult>> {
  try {
    const parsed = selectFacebookPagesSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("meta.manage");
    const workspaceId = context.activeWorkspaceId;
    const { metaAccountId, fbPageIds } = parsed.data;
    const db = getPrisma();

    const account = await db.metaAccount.findFirst({
      where: { id: metaAccountId, workspaceId },
      select: {
        id: true,
        status: true,
        userTokenCiphertext: true,
        userTokenIv: true,
        userTokenTag: true,
        tokenKeyVersion: true,
      },
    });
    if (!account || !isActiveMetaStatus(account.status)) {
      throw new AppError("META_ACCOUNT_NOT_FOUND");
    }

    let candidates = await getPageCandidates(workspaceId, metaAccountId);
    if (!candidates) {
      const userToken = decryptAccountUserToken(account);
      try {
        candidates = await listManagedPages(userToken);
      } catch (error) {
        throw toMetaAppError(error);
      }
      try {
        await savePageCandidates(workspaceId, metaAccountId, candidates);
      } catch {
        console.error(
          JSON.stringify({
            level: "error",
            msg: "meta_page_candidates_refresh_save_failed",
            metaAccountId,
          }),
        );
      }
    }

    const candidateById = new Map(candidates.map((page) => [page.fbPageId, page]));
    const selectedPages: ManagedPage[] = fbPageIds.map((fbPageId) => {
      const candidate = candidateById.get(fbPageId);
      if (!candidate) {
        throw new AppError("PAGE_NOT_FOUND", {
          message: "Halaman Facebook tidak ditemukan pada daftar akun Meta.",
        });
      }
      if (!candidate.tasks.includes(META_CREATE_CONTENT_TASK)) {
        throw new AppError("PAGE_NOT_ELIGIBLE");
      }
      return candidate;
    });

    const result = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;

      const currentAccount = await tx.metaAccount.findFirst({
        where: { id: metaAccountId, workspaceId },
        select: { id: true, status: true },
      });
      if (!currentAccount || !isActiveMetaStatus(currentAccount.status)) {
        throw new AppError("META_ACCOUNT_NOT_FOUND");
      }

      const existingSelected = await tx.facebookPage.findMany({
        where: { fbPageId: { in: fbPageIds } },
        select: { fbPageId: true, workspaceId: true },
      });
      for (const existing of existingSelected) {
        if (existing.workspaceId !== workspaceId) {
          throw new AppError("PAGE_ALREADY_CONNECTED");
        }
      }

      const activePages = await tx.facebookPage.findMany({
        where: {
          workspaceId,
          status: { in: ["CONNECTED", "NEEDS_RECONNECT"] },
        },
        select: { fbPageId: true },
      });
      const activeFbPageIds = new Set(activePages.map((page) => page.fbPageId));
      const activePageCount =
        activeFbPageIds.size +
        fbPageIds.filter((fbPageId) => !activeFbPageIds.has(fbPageId)).length;
      if (activePageCount > MAX_ACTIVE_PAGES) {
        throw new AppError("PAGE_LIMIT_REACHED");
      }

      const now = new Date();
      const savedPages: SelectFacebookPagesResult["pages"] = [];
      for (const page of selectedPages) {
        const encrypted = encryptToken(page.pageAccessToken);
        const tokenColumns = pageTokenColumns(encrypted);
        const saved = await tx.facebookPage.upsert({
          where: { fbPageId: page.fbPageId },
          create: {
            workspaceId,
            metaAccountId,
            fbPageId: page.fbPageId,
            name: page.name,
            pictureUrl: page.pictureUrl,
            tasks: [...page.tasks] as Prisma.InputJsonValue,
            ...tokenColumns,
            status: "CONNECTED",
            connectedAt: now,
            lastSyncedAt: now,
          },
          update: {
            metaAccountId,
            name: page.name,
            pictureUrl: page.pictureUrl,
            tasks: [...page.tasks] as Prisma.InputJsonValue,
            ...tokenColumns,
            status: "CONNECTED",
            lastSyncedAt: now,
          },
          select: {
            id: true,
            fbPageId: true,
            name: true,
            pictureUrl: true,
            status: true,
          },
        });
        savedPages.push(saved as SelectFacebookPagesResult["pages"][number]);
      }

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: context.session.user.id,
          action: AUDIT_ACTIONS.META_PAGE_SELECTED,
          entityType: "meta_account",
          entityId: metaAccountId,
          metadata: {
            metaAccountId,
            fbPageIds,
            pageCount: savedPages.length,
          },
        },
        { db: tx },
      );

      return { pages: savedPages, activePageCount };
    });

    for (const page of result.pages) {
      await recoverReconnectSchedules(page.id);
    }

    return actionOk(result);
  } catch (error) {
    return actionError(error);
  }
}

/**
 * Sinkronisasi Halaman terpilih untuk semua MetaAccount aktif di workspace.
 * Error AUTH menandai akun NEEDS_RECONNECT; error jaringan tidak mengubah status.
 */
export async function syncFacebookPages(): Promise<ActionResult<SyncFacebookPagesResult>> {
  try {
    const context = await requirePermission("meta.manage");
    const workspaceId = context.activeWorkspaceId;
    const db = getPrisma();

    const accounts = await db.metaAccount.findMany({
      where: {
        workspaceId,
        status: { in: ["CONNECTED", "NEEDS_RECONNECT"] },
      },
      select: {
        id: true,
        status: true,
        userTokenCiphertext: true,
        userTokenIv: true,
        userTokenTag: true,
        tokenKeyVersion: true,
      },
    });

    const summary: SyncFacebookPagesResult = {
      accountsChecked: accounts.length,
      accountsNeedsReconnect: 0,
      pagesUpdated: 0,
      pagesNeedsReconnect: 0,
      pagesRecovered: 0,
      failedAccounts: 0,
    };
    const recoveredPageIds: string[] = [];

    for (const account of accounts) {
      try {
        let userToken: string;
        try {
          userToken = decryptAccountUserToken(account);
        } catch {
          await db.metaAccount.update({
            where: { id: account.id },
            data: { status: "NEEDS_RECONNECT" },
          });
          summary.accountsNeedsReconnect += 1;
          continue;
        }

        await getMe(userToken);
        const managedPages = await listManagedPages(userToken);
        if (account.status === "NEEDS_RECONNECT") {
          await db.metaAccount.update({
            where: { id: account.id },
            data: { status: "CONNECTED" },
          });
        }
        const managedByFbPageId = new Map(
          managedPages.map((page) => [page.fbPageId, page]),
        );

        const selectedPages = await db.facebookPage.findMany({
          where: {
            workspaceId,
            metaAccountId: account.id,
            status: { in: ["CONNECTED", "NEEDS_RECONNECT"] },
          },
          select: { id: true, fbPageId: true, status: true },
        });

        const validatedPages = new Map<
          string,
          { info: PageInfo; page: ManagedPage } | null
        >();
        for (const page of selectedPages) {
          const fresh = managedByFbPageId.get(page.fbPageId);
          if (
            !fresh ||
            !fresh.tasks.includes(META_CREATE_CONTENT_TASK) ||
            fresh.pageAccessToken.trim() === ""
          ) {
            validatedPages.set(page.id, null);
            continue;
          }
          try {
            const info = await getPageInfo({
              pageId: fresh.fbPageId,
              accessToken: fresh.pageAccessToken,
            });
            validatedPages.set(
              page.id,
              info.fbPageId === fresh.fbPageId &&
                info.canCreateContent &&
                info.tasks.includes(META_CREATE_CONTENT_TASK)
                ? { info, page: fresh }
                : null,
            );
          } catch (error) {
            if (error instanceof MetaApiError && classifyMetaError(error) === "AUTH") {
              validatedPages.set(page.id, null);
            } else {
              throw error;
            }
          }
        }

        const now = new Date();
        const pageResult = await db.$transaction(async (tx) => {
          let pagesUpdated = 0;
          let pagesNeedsReconnect = 0;
          let pagesRecovered = 0;
          const recovered: string[] = [];

          for (const page of selectedPages) {
            const validated = validatedPages.get(page.id) ?? null;
            if (!validated) {
              await tx.facebookPage.update({
                where: { id: page.id },
                data: { status: "NEEDS_RECONNECT" },
              });
              pagesNeedsReconnect += 1;
              continue;
            }

            const encrypted = encryptToken(validated.page.pageAccessToken);
            await tx.facebookPage.update({
              where: { id: page.id },
              data: {
                name: validated.info.name,
                pictureUrl: validated.info.pictureUrl,
                tasks: [...validated.info.tasks] as Prisma.InputJsonValue,
                ...pageTokenColumns(encrypted),
                status: "CONNECTED",
                lastSyncedAt: now,
              },
            });
            pagesUpdated += 1;
            if (page.status !== "CONNECTED") {
              pagesRecovered += 1;
              recovered.push(page.id);
            }
          }

          return { pagesUpdated, pagesNeedsReconnect, pagesRecovered, recovered };
        });

        summary.pagesUpdated += pageResult.pagesUpdated;
        summary.pagesNeedsReconnect += pageResult.pagesNeedsReconnect;
        summary.pagesRecovered += pageResult.pagesRecovered;
        recoveredPageIds.push(...pageResult.recovered);
      } catch (error) {
        if (error instanceof MetaApiError && classifyMetaError(error) === "AUTH") {
          await db.metaAccount.update({
            where: { id: account.id },
            data: { status: "NEEDS_RECONNECT" },
          });
          summary.accountsNeedsReconnect += 1;
        } else {
          summary.failedAccounts += 1;
          console.error(
            JSON.stringify({
              level: "error",
              msg: "meta_sync_account_failed",
              metaAccountId: account.id,
              error: error instanceof Error ? error.name : typeof error,
            }),
          );
        }
      }
    }

    await writeAuditLog({
      workspaceId,
      actorUserId: context.session.user.id,
      action: AUDIT_ACTIONS.META_PAGES_SYNCED,
      entityType: "workspace",
      entityId: workspaceId,
      metadata: { ...summary },
    });

    for (const pageId of recoveredPageIds) {
      await recoverReconnectSchedules(pageId);
    }

    return actionOk(summary);
  } catch (error) {
    return actionError(error);
  }
}
