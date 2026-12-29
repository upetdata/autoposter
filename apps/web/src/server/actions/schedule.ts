"use server";

import {
  AppError,
  actionError,
  actionOk,
  cancelScheduleSchema,
  retryScheduleSchema,
  scheduleContentSchema,
  updateScheduleSchema,
  type ActionResult,
  type CancelScheduleInput,
  type ContentStatus,
  type RetryScheduleInput,
  type ScheduleContentInput,
  type UpdateScheduleInput,
} from "@autoposter/core";
import { getPrisma, type Prisma } from "@autoposter/db";
import { enqueuePublish, removePublishJob } from "@autoposter/queue";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { requirePermission } from "@/server/auth/rbac";
import { autoApproveIfNotRequired } from "@/server/actions/approvals";
import { recomputeContentStatus } from "@/server/content/recompute-status";

const MIN_SCHEDULE_LEAD_MS = 10 * 60_000;
const UNEDITABLE_CONTENT_STATUSES = ["PENDING_APPROVAL", "REJECTED", "PROCESSING"] as const;

export interface ScheduledPageSummary {
  scheduleId: string;
  pageId: string;
  scheduledFor: string;
}

export interface ScheduleContentResult {
  contentId: string;
  contentStatus: ContentStatus;
  schedules: ScheduledPageSummary[];
}

export interface UpdateScheduleResult {
  scheduleId: string;
  contentId: string;
  scheduledFor: string;
  contentStatus: ContentStatus;
}

export interface CancelScheduleResult {
  scheduleId: string;
  contentId: string;
  contentStatus: ContentStatus;
}

export interface RetryScheduleResult {
  scheduleId: string;
  contentId: string;
  scheduledFor: string;
  contentStatus: ContentStatus;
}

async function lockWorkspace(tx: Prisma.TransactionClient, workspaceId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;
}

function logQueueError(msg: string, scheduleId: string, error?: unknown): void {
  console.error(
    JSON.stringify({
      level: "error",
      msg,
      scheduleId,
      error: error instanceof Error ? error.name : undefined,
    }),
  );
}

function assertNotTooSoon(scheduledFor: Date, now: Date): void {
  if (scheduledFor.getTime() < now.getTime() + MIN_SCHEDULE_LEAD_MS) {
    throw new AppError("SCHEDULE_TOO_SOON");
  }
}

async function removeJobQuietly(scheduleId: string, scheduledForMs: number): Promise<void> {
  try {
    await removePublishJob(scheduleId, scheduledForMs);
  } catch (error) {
    logQueueError("schedule_queue_remove_failed", scheduleId, error);
  }
}

async function enqueueJobQuietly(
  scheduleId: string,
  scheduledFor: Date,
  now: Date,
): Promise<void> {
  const scheduledForMs = scheduledFor.getTime();
  try {
    await enqueuePublish(
      { scheduleId, scheduledFor: scheduledForMs },
      { delayMs: Math.max(0, scheduledForMs - now.getTime()) },
    );
  } catch (error) {
    logQueueError("schedule_queue_enqueue_failed", scheduleId, error);
  }
}

export async function scheduleContent(
  input: ScheduleContentInput,
): Promise<ActionResult<ScheduleContentResult>> {
  try {
    const parsed = scheduleContentSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("schedule.create");
    const workspaceId = context.activeWorkspaceId;
    const actorId = context.session.user.id;
    const db = getPrisma();
    const now = new Date();
    const scheduledFor = new Date(parsed.data.scheduledFor);
    assertNotTooSoon(scheduledFor, now);

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      const workspace = await tx.workspace.findFirst({
        where: { id: workspaceId, deletedAt: null },
        select: { approvalRequired: true },
      });
      if (!workspace) throw new AppError("WORKSPACE_NOT_FOUND");

      const content = await tx.content.findFirst({
        where: { id: parsed.data.contentId, workspaceId, deletedAt: null },
        select: {
          id: true,
          kind: true,
          status: true,
          caption: true,
          approvedAt: true,
          media: { where: { status: "READY" }, select: { id: true }, take: 1 },
          schedules: {
            select: { id: true, pageId: true, scheduledFor: true, status: true },
          },
        },
      });
      if (!content) throw new AppError("CONTENT_NOT_FOUND");
      if (content.kind !== "PAGE_POST") {
        throw new AppError("VALIDATION_ERROR", {
          message: "Hanya konten PAGE_POST yang dapat dijadwalkan.",
        });
      }
      if (content.status === "PENDING_APPROVAL") throw new AppError("CONTENT_PENDING_APPROVAL");
      if (content.status === "PROCESSING") throw new AppError("CONTENT_PROCESSING");
      if ((UNEDITABLE_CONTENT_STATUSES as readonly string[]).includes(content.status)) {
        throw new AppError("CONFLICT", {
          message: "Konten berstatus ini tidak dapat dijadwalkan.",
        });
      }
      if (
        content.schedules.some(
          (schedule) => schedule.status === "PUBLISHED" || schedule.status === "PROCESSING",
        )
      ) {
        throw new AppError("SCHEDULE_NOT_EDITABLE");
      }

      const pages = await tx.facebookPage.findMany({
        where: { workspaceId, id: { in: parsed.data.pageIds } },
        select: { id: true, status: true },
      });
      const pageById = new Map(pages.map((page) => [page.id, page]));
      for (const pageId of parsed.data.pageIds) {
        const page = pageById.get(pageId);
        if (!page) throw new AppError("PAGE_NOT_FOUND");
        if (page.status === "NEEDS_RECONNECT") throw new AppError("PAGE_NEEDS_RECONNECT");
        if (page.status !== "CONNECTED") throw new AppError("PAGE_NOT_FOUND");
      }

      const hasCaption = Boolean(content.caption?.trim());
      if (!hasCaption && content.media.length === 0) throw new AppError("CONTENT_EMPTY");

      if (workspace.approvalRequired) {
        if (!content.approvedAt) throw new AppError("APPROVAL_REQUIRED");
      } else if (!content.approvedAt) {
        await autoApproveIfNotRequired(tx, { id: content.id, workspaceId }, actorId);
      }

      const existingByPage = new Map(
        content.schedules.map((schedule) => [schedule.pageId, schedule]),
      );
      const oldJobs: Array<{ scheduleId: string; scheduledForMs: number }> = [];
      const schedules: Array<{ scheduleId: string; pageId: string; scheduledFor: Date }> = [];

      for (const pageId of parsed.data.pageIds) {
        const existing = existingByPage.get(pageId);
        const resetFields = {
          scheduledFor,
          status: "SCHEDULED" as const,
          autoRetryCount: 0,
          nextAttemptAt: null,
          uncertain: false,
          lastErrorCode: null,
          lastErrorMessage: null,
          lastErrorUserMessage: null,
          cancelledAt: null,
        };
        let scheduleId: string;
        if (existing) {
          const updated = await tx.pageSchedule.update({
            where: { id: existing.id },
            data: resetFields,
            select: { id: true },
          });
          scheduleId = updated.id;
          oldJobs.push({ scheduleId: existing.id, scheduledForMs: existing.scheduledFor.getTime() });
        } else {
          const created = await tx.pageSchedule.create({
            data: {
              workspaceId,
              contentId: content.id,
              pageId,
              createdById: actorId,
              ...resetFields,
            },
            select: { id: true },
          });
          scheduleId = created.id;
        }
        schedules.push({ scheduleId, pageId, scheduledFor });
        await writeAuditLog(
          {
            workspaceId,
            actorUserId: actorId,
            action: AUDIT_ACTIONS.SCHEDULE_CREATED,
            entityType: "page_schedule",
            entityId: scheduleId,
            metadata: {
              scheduleId,
              contentId: content.id,
              pageId,
              scheduledFor: scheduledFor.toISOString(),
              reusedExisting: Boolean(existing),
            },
          },
          { db: tx },
        );
      }

      const contentStatus =
        (await recomputeContentStatus(tx, content.id)) ??
        (content.status as ContentStatus);
      return { contentId: content.id, contentStatus, schedules, oldJobs };
    });

    for (const oldJob of result.oldJobs) {
      await removeJobQuietly(oldJob.scheduleId, oldJob.scheduledForMs);
    }
    for (const schedule of result.schedules) {
      await enqueueJobQuietly(schedule.scheduleId, schedule.scheduledFor, now);
    }

    return actionOk({
      contentId: result.contentId,
      contentStatus: result.contentStatus,
      schedules: result.schedules.map((schedule) => ({
        scheduleId: schedule.scheduleId,
        pageId: schedule.pageId,
        scheduledFor: schedule.scheduledFor.toISOString(),
      })),
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function updateSchedule(
  input: UpdateScheduleInput,
): Promise<ActionResult<UpdateScheduleResult>> {
  try {
    const parsed = updateScheduleSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("schedule.update");
    const workspaceId = context.activeWorkspaceId;
    const actorId = context.session.user.id;
    const db = getPrisma();
    const now = new Date();
    const scheduledFor = new Date(parsed.data.scheduledFor);
    assertNotTooSoon(scheduledFor, now);

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      const schedule = await tx.pageSchedule.findFirst({
        where: { id: parsed.data.scheduleId, workspaceId },
        select: {
          id: true,
          contentId: true,
          status: true,
          scheduledFor: true,
          page: { select: { status: true } },
          content: { select: { status: true, deletedAt: true } },
        },
      });
      if (!schedule) throw new AppError("SCHEDULE_NOT_FOUND");
      if (schedule.content.deletedAt) throw new AppError("CONTENT_NOT_FOUND");
      if (schedule.status !== "SCHEDULED" && schedule.status !== "FAILED") {
        throw new AppError("SCHEDULE_NOT_EDITABLE");
      }
      if (schedule.page.status === "NEEDS_RECONNECT") throw new AppError("PAGE_NEEDS_RECONNECT");
      if (schedule.page.status !== "CONNECTED") throw new AppError("PAGE_NOT_FOUND");

      await tx.pageSchedule.update({
        where: { id: schedule.id },
        data: {
          scheduledFor,
          status: "SCHEDULED",
          autoRetryCount: 0,
          uncertain: false,
          lastErrorCode: null,
          lastErrorMessage: null,
          lastErrorUserMessage: null,
          nextAttemptAt: null,
        },
      });
      const contentStatus =
        (await recomputeContentStatus(tx, schedule.contentId)) ??
        (schedule.content.status as ContentStatus);
      await writeAuditLog(
        {
          workspaceId,
          actorUserId: actorId,
          action: AUDIT_ACTIONS.SCHEDULE_UPDATED,
          entityType: "page_schedule",
          entityId: schedule.id,
          metadata: {
            scheduleId: schedule.id,
            contentId: schedule.contentId,
            oldScheduledFor: schedule.scheduledFor.toISOString(),
            scheduledFor: scheduledFor.toISOString(),
          },
        },
        { db: tx },
      );
      return {
        scheduleId: schedule.id,
        contentId: schedule.contentId,
        oldScheduledForMs: schedule.scheduledFor.getTime(),
        contentStatus,
      };
    });

    await removeJobQuietly(result.scheduleId, result.oldScheduledForMs);
    await enqueueJobQuietly(result.scheduleId, scheduledFor, now);
    return actionOk({
      scheduleId: result.scheduleId,
      contentId: result.contentId,
      scheduledFor: scheduledFor.toISOString(),
      contentStatus: result.contentStatus,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function cancelSchedule(
  input: CancelScheduleInput,
): Promise<ActionResult<CancelScheduleResult>> {
  try {
    const parsed = cancelScheduleSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("schedule.cancel");
    const workspaceId = context.activeWorkspaceId;
    const actorId = context.session.user.id;
    const db = getPrisma();
    const now = new Date();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      const schedule = await tx.pageSchedule.findFirst({
        where: { id: parsed.data.scheduleId, workspaceId },
        select: {
          id: true,
          contentId: true,
          status: true,
          scheduledFor: true,
          content: { select: { status: true } },
        },
      });
      if (!schedule) throw new AppError("SCHEDULE_NOT_FOUND");
      if (
        schedule.status !== "SCHEDULED" &&
        schedule.status !== "HELD" &&
        schedule.status !== "FAILED"
      ) {
        throw new AppError("SCHEDULE_NOT_EDITABLE");
      }

      await tx.pageSchedule.update({
        where: { id: schedule.id },
        data: { status: "CANCELLED", cancelledAt: now, nextAttemptAt: null },
      });
      const contentStatus =
        (await recomputeContentStatus(tx, schedule.contentId)) ??
        (schedule.content.status as ContentStatus);
      await writeAuditLog(
        {
          workspaceId,
          actorUserId: actorId,
          action: AUDIT_ACTIONS.SCHEDULE_CANCELLED,
          entityType: "page_schedule",
          entityId: schedule.id,
          metadata: {
            scheduleId: schedule.id,
            contentId: schedule.contentId,
            previousStatus: schedule.status,
            scheduledFor: schedule.scheduledFor.toISOString(),
          },
        },
        { db: tx },
      );
      return {
        scheduleId: schedule.id,
        contentId: schedule.contentId,
        scheduledForMs: schedule.scheduledFor.getTime(),
        contentStatus,
      };
    });

    await removeJobQuietly(result.scheduleId, result.scheduledForMs);
    return actionOk({
      scheduleId: result.scheduleId,
      contentId: result.contentId,
      contentStatus: result.contentStatus,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function retrySchedule(
  input: RetryScheduleInput,
): Promise<ActionResult<RetryScheduleResult>> {
  try {
    const parsed = retryScheduleSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("schedule.retry");
    const workspaceId = context.activeWorkspaceId;
    const actorId = context.session.user.id;
    const db = getPrisma();
    const now = new Date();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      const schedule = await tx.pageSchedule.findFirst({
        where: { id: parsed.data.scheduleId, workspaceId },
        select: {
          id: true,
          contentId: true,
          status: true,
          scheduledFor: true,
          uncertain: true,
          page: { select: { status: true } },
          content: { select: { status: true } },
        },
      });
      if (!schedule) throw new AppError("SCHEDULE_NOT_FOUND");
      if (schedule.status !== "FAILED") throw new AppError("SCHEDULE_NOT_EDITABLE");
      if (schedule.page.status !== "CONNECTED") throw new AppError("PAGE_NEEDS_RECONNECT");
      if (schedule.uncertain && parsed.data.confirmUncertain !== true) {
        throw new AppError("UNCERTAIN_CONFIRMATION_REQUIRED");
      }

      await tx.pageSchedule.update({
        where: { id: schedule.id },
        data: {
          status: "SCHEDULED",
          scheduledFor: now,
          autoRetryCount: 0,
          uncertain: false,
          lastErrorCode: null,
          lastErrorMessage: null,
          lastErrorUserMessage: null,
          nextAttemptAt: null,
          cancelledAt: null,
        },
      });
      const contentStatus =
        (await recomputeContentStatus(tx, schedule.contentId)) ??
        (schedule.content.status as ContentStatus);
      await writeAuditLog(
        {
          workspaceId,
          actorUserId: actorId,
          action: AUDIT_ACTIONS.SCHEDULE_RETRIED,
          entityType: "page_schedule",
          entityId: schedule.id,
          metadata: {
            scheduleId: schedule.id,
            contentId: schedule.contentId,
            previousScheduledFor: schedule.scheduledFor.toISOString(),
            scheduledFor: now.toISOString(),
            confirmedUncertain: Boolean(schedule.uncertain && parsed.data.confirmUncertain),
          },
        },
        { db: tx },
      );
      return {
        scheduleId: schedule.id,
        contentId: schedule.contentId,
        oldScheduledForMs: schedule.scheduledFor.getTime(),
        contentStatus,
      };
    });

    await removeJobQuietly(result.scheduleId, result.oldScheduledForMs);
    await enqueueJobQuietly(result.scheduleId, now, now);
    return actionOk({
      scheduleId: result.scheduleId,
      contentId: result.contentId,
      scheduledFor: now.toISOString(),
      contentStatus: result.contentStatus,
    });
  } catch (error) {
    return actionError(error);
  }
}
