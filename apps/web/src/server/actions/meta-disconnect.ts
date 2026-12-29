"use server";

import { z } from "zod";
import { AppError, actionError, actionOk, type ActionResult } from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import { removePublishJob } from "@autoposter/queue";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { requirePermission } from "@/server/auth/rbac";
import { recomputeContentStatus } from "@/server/content/recompute-status";

const ACTIVE_SCHEDULE_STATUSES = ["SCHEDULED", "HELD"] as const;

const disconnectPageSchema = z.object({
  pageId: z.string().uuid("pageId tidak valid"),
});

const disconnectMetaAccountSchema = z.object({
  metaAccountId: z.string().uuid("metaAccountId tidak valid"),
});

export interface DisconnectPageResult {
  pageId: string;
  cancelledSchedules: number;
}

export interface DisconnectMetaAccountResult {
  metaAccountId: string;
  disabledPages: number;
  cancelledSchedules: number;
}

function logQueueCleanupFailure(scheduleId: string): void {
  console.error(
    JSON.stringify({
      level: "error",
      msg: "meta_disconnect_queue_cleanup_failed",
      scheduleId,
    }),
  );
}

async function removeScheduleJobs(
  schedules: Array<{ id: string; scheduledFor: Date }>,
): Promise<void> {
  for (const schedule of schedules) {
    try {
      await removePublishJob(schedule.id, schedule.scheduledFor.getTime());
    } catch {
      logQueueCleanupFailure(schedule.id);
    }
  }
}

/** Cabut satu Halaman milik workspace aktif beserta jadwal yang belum terbit. */
export async function disconnectPage(input: {
  pageId: string;
}): Promise<ActionResult<DisconnectPageResult>> {
  try {
    const parsed = disconnectPageSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("meta.manage");
    const workspaceId = context.activeWorkspaceId;
    const { pageId } = parsed.data;
    const db = getPrisma();

    const result = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;

      const page = await tx.facebookPage.findFirst({
        where: { id: pageId, workspaceId },
        select: { id: true, metaAccountId: true },
      });
      if (!page) throw new AppError("PAGE_NOT_FOUND");

      const schedules = await tx.pageSchedule.findMany({
        where: {
          workspaceId,
          pageId: page.id,
          status: { in: [...ACTIVE_SCHEDULE_STATUSES] },
        },
        select: { id: true, scheduledFor: true, contentId: true },
      });
      if (schedules.length > 0) {
        await tx.pageSchedule.updateMany({
          where: { id: { in: schedules.map((schedule) => schedule.id) } },
          data: { status: "CANCELLED", cancelledAt: new Date(), nextAttemptAt: null },
        });
        for (const contentId of new Set(schedules.map((schedule) => schedule.contentId))) {
          await recomputeContentStatus(tx, contentId);
        }
      }

      await tx.facebookPage.updateMany({
        where: { id: page.id, workspaceId },
        data: {
          status: "DISABLED",
          pageTokenCiphertext: "",
          pageTokenIv: "",
          pageTokenTag: "",
        },
      });

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: context.session.user.id,
          action: AUDIT_ACTIONS.META_PAGE_DISCONNECTED,
          entityType: "facebook_page",
          entityId: page.id,
          metadata: {
            pageId: page.id,
            metaAccountId: page.metaAccountId,
            cancelledSchedules: schedules.length,
          },
        },
        { db: tx },
      );

      return { page, schedules };
    });

    await removeScheduleJobs(result.schedules);
    return actionOk({ pageId: result.page.id, cancelledSchedules: result.schedules.length });
  } catch (error) {
    return actionError(error);
  }
}

/** Cabut MetaAccount beserta seluruh Halaman dan jadwalnya di workspace aktif. */
export async function disconnectMetaAccount(input: {
  metaAccountId: string;
}): Promise<ActionResult<DisconnectMetaAccountResult>> {
  try {
    const parsed = disconnectMetaAccountSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("meta.manage");
    const workspaceId = context.activeWorkspaceId;
    const { metaAccountId } = parsed.data;
    const db = getPrisma();

    const result = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;

      const account = await tx.metaAccount.findFirst({
        where: { id: metaAccountId, workspaceId },
        select: { id: true },
      });
      if (!account) throw new AppError("META_ACCOUNT_NOT_FOUND");

      const pages = await tx.facebookPage.findMany({
        where: { workspaceId, metaAccountId: account.id },
        select: { id: true },
      });
      const pageIds = pages.map((page) => page.id);

      const schedules =
        pageIds.length === 0
          ? []
          : await tx.pageSchedule.findMany({
              where: {
                workspaceId,
                pageId: { in: pageIds },
                status: { in: [...ACTIVE_SCHEDULE_STATUSES] },
              },
              select: { id: true, scheduledFor: true, contentId: true },
            });
      if (schedules.length > 0) {
        await tx.pageSchedule.updateMany({
          where: { id: { in: schedules.map((schedule) => schedule.id) } },
          data: { status: "CANCELLED", cancelledAt: new Date(), nextAttemptAt: null },
        });
        for (const contentId of new Set(schedules.map((schedule) => schedule.contentId))) {
          await recomputeContentStatus(tx, contentId);
        }
      }

      if (pageIds.length > 0) {
        await tx.facebookPage.updateMany({
          where: { workspaceId, metaAccountId: account.id },
          data: {
            status: "DISABLED",
            pageTokenCiphertext: "",
            pageTokenIv: "",
            pageTokenTag: "",
          },
        });
      }

      await tx.metaAccount.updateMany({
        where: { id: account.id, workspaceId },
        data: {
          status: "REVOKED",
          userTokenCiphertext: "",
          userTokenIv: "",
          userTokenTag: "",
        },
      });

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: context.session.user.id,
          action: AUDIT_ACTIONS.META_ACCOUNT_DISCONNECTED,
          entityType: "meta_account",
          entityId: account.id,
          metadata: {
            metaAccountId: account.id,
            disabledPages: pages.length,
            cancelledSchedules: schedules.length,
          },
        },
        { db: tx },
      );

      return { account, pages, schedules };
    });

    await removeScheduleJobs(result.schedules);
    return actionOk({
      metaAccountId: result.account.id,
      disabledPages: result.pages.length,
      cancelledSchedules: result.schedules.length,
    });
  } catch (error) {
    return actionError(error);
  }
}
