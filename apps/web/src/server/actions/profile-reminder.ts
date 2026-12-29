"use server";

import {
  AppError,
  actionError,
  actionOk,
  assertProfileReminderTime,
  cancelProfileReminderSchema,
  markProfilePostedSchema,
  scheduleProfileReminderSchema,
  type ActionResult,
  type CancelProfileReminderInput,
  type ContentStatus,
  type MarkProfilePostedInput,
  type ProfileReminderStatus,
  type ReminderChannel,
  type ScheduleProfileReminderInput,
} from "@autoposter/core";
import { getPrisma, type Prisma } from "@autoposter/db";
import { enqueueProfileReminder, removeProfileReminderJob } from "@autoposter/queue";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { requirePermission } from "@/server/auth/rbac";

const SECOND_DELAY_MS = 15 * 60_000;

export interface ProfileReminderResult {
  reminderId: string;
  contentId: string;
  contentStatus: ContentStatus;
  status: ProfileReminderStatus;
  remindAt: string;
  channel: ReminderChannel;
}

interface ReminderJobRef {
  reminderId: string;
  phase: "FIRST" | "SECOND";
  dueAtMs: number;
}

async function lockWorkspace(tx: Prisma.TransactionClient, workspaceId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;
}

function logQueueError(msg: string, reminderId: string): void {
  console.error(JSON.stringify({ level: "error", msg, reminderId }));
}

async function removeJobQuietly(job: ReminderJobRef): Promise<void> {
  try {
    await removeProfileReminderJob(job.reminderId, job.phase, job.dueAtMs);
  } catch {
    logQueueError("reminder_queue_remove_failed", job.reminderId);
  }
}

function reminderJobs(reminderId: string, remindAtMs: number): ReminderJobRef[] {
  return [
    { reminderId, phase: "FIRST", dueAtMs: remindAtMs },
    { reminderId, phase: "SECOND", dueAtMs: remindAtMs + SECOND_DELAY_MS },
  ];
}

async function findProfileContent(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  contentId: string,
) {
  const content = await tx.content.findFirst({
    where: { id: contentId, workspaceId, deletedAt: null },
    select: {
      id: true,
      kind: true,
      reminder: {
        select: {
          id: true,
          remindAt: true,
          status: true,
          channel: true,
          firstSentAt: true,
          secondSentAt: true,
          postedAt: true,
        },
      },
    },
  });
  if (!content) throw new AppError("CONTENT_NOT_FOUND");
  return content;
}

export async function scheduleProfileReminder(
  input: ScheduleProfileReminderInput,
): Promise<ActionResult<ProfileReminderResult>> {
  try {
    const parsed = scheduleProfileReminderSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("reminder.manage");
    const workspaceId = context.activeWorkspaceId;
    const actorId = context.session.user.id;
    const db = getPrisma();
    const now = new Date();
    const remindAt = new Date(parsed.data.remindAt);
    assertProfileReminderTime(remindAt, now);

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);
      const content = await findProfileContent(tx, workspaceId, parsed.data.contentId);
      if (content.kind !== "PROFILE_POST") {
        throw new AppError("VALIDATION_ERROR", {
          httpStatus: 422,
          message: "Pengingat hanya untuk konten PROFILE_POST.",
        });
      }

      const existing = content.reminder;
      const reminder = existing
        ? await tx.profileReminder.update({
            where: { id: existing.id },
            data: {
              remindAt,
              channel: parsed.data.channel,
              status: "SCHEDULED",
              firstSentAt: null,
              secondSentAt: null,
              postedAt: null,
            },
            select: { id: true },
          })
        : await tx.profileReminder.create({
            data: {
              contentId: content.id,
              workspaceId,
              remindAt,
              channel: parsed.data.channel,
              status: "SCHEDULED",
            },
            select: { id: true },
          });

      await tx.content.update({
        where: { id: content.id },
        data: { status: "SCHEDULED" },
      });

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: actorId,
          action: AUDIT_ACTIONS.REMINDER_SCHEDULED,
          entityType: "profile_reminder",
          entityId: reminder.id,
          metadata: {
            reminderId: reminder.id,
            contentId: content.id,
            remindAt: remindAt.toISOString(),
            channel: parsed.data.channel,
            reusedExisting: Boolean(existing),
            previousRemindAt: existing ? existing.remindAt.toISOString() : null,
          },
        },
        { db: tx },
      );

      return {
        reminderId: reminder.id,
        contentId: content.id,
        remindAtMs: remindAt.getTime(),
        oldJobs: existing ? reminderJobs(existing.id, existing.remindAt.getTime()) : [],
        contentStatus: "SCHEDULED" as ContentStatus,
        channel: parsed.data.channel,
        remindAtIso: remindAt.toISOString(),
      };
    });

    for (const job of result.oldJobs) await removeJobQuietly(job);
    try {
      await enqueueProfileReminder(
        { reminderId: result.reminderId, phase: "FIRST", dueAt: result.remindAtMs },
        { delayMs: Math.max(0, result.remindAtMs - now.getTime()) },
      );
    } catch {
      logQueueError("reminder_queue_enqueue_failed", result.reminderId);
    }

    return actionOk({
      reminderId: result.reminderId,
      contentId: result.contentId,
      contentStatus: result.contentStatus,
      status: "SCHEDULED",
      remindAt: result.remindAtIso,
      channel: result.channel,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function markProfilePosted(
  input: MarkProfilePostedInput,
): Promise<ActionResult<ProfileReminderResult>> {
  try {
    const parsed = markProfilePostedSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("reminder.manage");
    const workspaceId = context.activeWorkspaceId;
    const actorId = context.session.user.id;
    const db = getPrisma();
    const now = new Date();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);
      const content = await findProfileContent(tx, workspaceId, parsed.data.contentId);
      const existing = content.reminder;
      if (!existing) throw new AppError("REMINDER_NOT_FOUND");

      await tx.profileReminder.update({
        where: { id: existing.id },
        data: { postedAt: now, status: "POSTED" },
      });
      await tx.content.update({
        where: { id: content.id },
        data: { status: "PUBLISHED" },
      });

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: actorId,
          action: AUDIT_ACTIONS.REMINDER_POSTED,
          entityType: "profile_reminder",
          entityId: existing.id,
          metadata: {
            reminderId: existing.id,
            contentId: content.id,
            previousStatus: existing.status,
            postedAt: now.toISOString(),
          },
        },
        { db: tx },
      );

      return {
        reminderId: existing.id,
        contentId: content.id,
        remindAt: existing.remindAt,
        channel: existing.channel,
        secondJob: reminderJobs(existing.id, existing.remindAt.getTime())[1]!,
      };
    });

    await removeJobQuietly(result.secondJob);
    return actionOk({
      reminderId: result.reminderId,
      contentId: result.contentId,
      contentStatus: "PUBLISHED",
      status: "POSTED",
      remindAt: result.remindAt.toISOString(),
      channel: result.channel,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function cancelProfileReminder(
  input: CancelProfileReminderInput,
): Promise<ActionResult<ProfileReminderResult>> {
  try {
    const parsed = cancelProfileReminderSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("reminder.manage");
    const workspaceId = context.activeWorkspaceId;
    const actorId = context.session.user.id;
    const db = getPrisma();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);
      const content = await findProfileContent(tx, workspaceId, parsed.data.contentId);
      const existing = content.reminder;
      if (!existing) throw new AppError("REMINDER_NOT_FOUND");

      await tx.profileReminder.update({
        where: { id: existing.id },
        data: { status: "CANCELLED" },
      });
      await tx.content.update({
        where: { id: content.id },
        data: { status: "CANCELLED" },
      });

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: actorId,
          action: AUDIT_ACTIONS.REMINDER_CANCELLED,
          entityType: "profile_reminder",
          entityId: existing.id,
          metadata: {
            reminderId: existing.id,
            contentId: content.id,
            previousStatus: existing.status,
          },
        },
        { db: tx },
      );

      return {
        reminderId: existing.id,
        contentId: content.id,
        remindAt: existing.remindAt,
        channel: existing.channel,
        jobs: reminderJobs(existing.id, existing.remindAt.getTime()),
      };
    });

    for (const job of result.jobs) await removeJobQuietly(job);
    return actionOk({
      reminderId: result.reminderId,
      contentId: result.contentId,
      contentStatus: "CANCELLED",
      status: "CANCELLED",
      remindAt: result.remindAt.toISOString(),
      channel: result.channel,
    });
  } catch (error) {
    return actionError(error);
  }
}
