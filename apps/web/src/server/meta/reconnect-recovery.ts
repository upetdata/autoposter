import { AppError } from "@autoposter/core";
import { getPrisma, type Prisma, type PrismaClient } from "@autoposter/db";
import { enqueuePublish } from "@autoposter/queue";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { recomputeContentStatus } from "@/server/content/recompute-status";
import { notify } from "@/server/notifications/service";

type DbClient = PrismaClient | Prisma.TransactionClient;

const RECONNECT_TOLERANCE_MS = 60 * 60 * 1000;
const RECONNECT_TIMEOUT_MESSAGE =
  "Jadwal gagal karena Halaman belum terhubung kembali dalam 60 menit setelah waktu terbit.";

export interface RecoverHeldSchedulesResult {
  pageId: string;
  recovered: number;
  failed: number;
  enqueued: number;
}

interface RecoverDeps {
  db?: DbClient;
  now?: Date;
  enqueuePublishFn?: typeof enqueuePublish;
  notifyFn?: typeof notify;
}

export async function recoverHeldSchedulesForPage(
  pageId: string,
  deps: RecoverDeps = {},
): Promise<RecoverHeldSchedulesResult> {
  const db = deps.db ?? getPrisma();
  const now = deps.now ?? new Date();
  const enqueuePublishFn = deps.enqueuePublishFn ?? enqueuePublish;
  const notifyFn = deps.notifyFn ?? notify;

  const held = await db.pageSchedule.findMany({
    where: { pageId, status: "HELD" },
    select: {
      id: true,
      workspaceId: true,
      contentId: true,
      pageId: true,
      scheduledFor: true,
      status: true,
      page: { select: { name: true } },
    },
    orderBy: { scheduledFor: "asc" },
  });

  const result: RecoverHeldSchedulesResult = {
    pageId,
    recovered: 0,
    failed: 0,
    enqueued: 0,
  };

  for (const schedule of held) {
    const scheduledForMs = schedule.scheduledFor.getTime();
    const withinTolerance = now.getTime() <= scheduledForMs + RECONNECT_TOLERANCE_MS;

    if (withinTolerance) {
      const updated = await db.pageSchedule.updateMany({
        where: { id: schedule.id, status: "HELD" },
        data: {
          status: "SCHEDULED",
          nextAttemptAt: null,
          processingStartedAt: null,
          lastErrorCode: null,
          lastErrorUserMessage: null,
        },
      });
      if (updated.count === 0) continue;
      await recomputeContentStatus(db, schedule.contentId);

      await enqueuePublishFn(
        { scheduleId: schedule.id, scheduledFor: scheduledForMs },
        { delayMs: Math.max(0, scheduledForMs - now.getTime()) },
      );
      result.enqueued += 1;
      result.recovered += 1;

      await writeAuditLog(
        {
          workspaceId: schedule.workspaceId,
          actorUserId: null,
          action: AUDIT_ACTIONS.SCHEDULE_UPDATED,
          entityType: "page_schedule",
          entityId: schedule.id,
          metadata: {
            source: "reconnect_recovery",
            outcome: "rescheduled",
            pageId: schedule.pageId,
            contentId: schedule.contentId,
            scheduledFor: schedule.scheduledFor.toISOString(),
          },
        },
        { db },
      );
      continue;
    }

    const updated = await db.pageSchedule.updateMany({
      where: { id: schedule.id, status: "HELD" },
      data: {
        status: "FAILED",
        nextAttemptAt: null,
        processingStartedAt: null,
        lastErrorCode: "RECONNECT_TIMEOUT",
        lastErrorUserMessage: RECONNECT_TIMEOUT_MESSAGE,
      },
    });
    if (updated.count === 0) continue;
    await recomputeContentStatus(db, schedule.contentId);
    result.failed += 1;

    try {
      await notifyFn({
        type: "PUBLISH_FAILED",
        workspaceId: schedule.workspaceId,
        contentId: schedule.contentId,
        pageName: schedule.page.name,
        errorMessage: RECONNECT_TIMEOUT_MESSAGE,
      });
    } catch (error) {
      // Status sudah FAILED; kegagalan notifikasi tidak boleh menggagalkan recovery.
      console.error(
        JSON.stringify({
          level: "error",
          msg: "reconnect_recovery_notify_failed",
          scheduleId: schedule.id,
          error: error instanceof Error ? error.name : "unknown",
          code: error instanceof AppError ? error.code : undefined,
        }),
      );
    }

    await writeAuditLog(
      {
        workspaceId: schedule.workspaceId,
        actorUserId: null,
        action: AUDIT_ACTIONS.PUBLISH_FAILED,
        entityType: "page_schedule",
        entityId: schedule.id,
        metadata: {
          source: "reconnect_recovery",
          outcome: "failed",
          reason: "RECONNECT_TIMEOUT",
          pageId: schedule.pageId,
          contentId: schedule.contentId,
          scheduledFor: schedule.scheduledFor.toISOString(),
        },
      },
      { db },
    );
  }

  return result;
}
