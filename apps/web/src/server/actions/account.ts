"use server";

import {
  AppError,
  actionError,
  actionOk,
  deleteAccountSchema,
  type ActionResult,
} from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import { removeProfileReminderJob, removePublishJob } from "@autoposter/queue";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { verifyPassword } from "@/server/auth/password";
import { requirePermission } from "@/server/auth/rbac";
import { recomputeContentStatus } from "@/server/content/recompute-status";

export interface RequestAccountDeletionResult {
  deleted: true;
}

const TERMINAL_SCHEDULE_STATUSES = ["PUBLISHED", "FAILED", "CANCELLED"] as const;

function logQueueCleanupFailure(kind: string, id: string): void {
  console.error(
    JSON.stringify({
      level: "error",
      msg: "account_deletion_queue_cleanup_failed",
      kind,
      id,
    }),
  );
}

export async function requestAccountDeletion(input: {
  password: string;
}): Promise<ActionResult<RequestAccountDeletionResult>> {
  try {
    const parsed = deleteAccountSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("profile.update");
    const userId = context.session.user.id;
    const workspaceId = context.activeWorkspaceId;
    const db = getPrisma();

    const credential = await db.account.findFirst({
      where: { userId, providerId: "credential" },
      select: { password: true },
    });
    const passwordOk =
      credential?.password != null &&
      (await verifyPassword(credential.password, parsed.data.password));
    if (!passwordOk) throw new AppError("INVALID_PASSWORD");

    const cleanup = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;

      const membership = await tx.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
        select: { role: true },
      });
      if (!membership) throw new AppError("FORBIDDEN");
      const workspace = await tx.workspace.findUnique({
        where: { id: workspaceId },
        select: { deletedAt: true },
      });
      if (!workspace || workspace.deletedAt) throw new AppError("WORKSPACE_NOT_FOUND");

      if (membership.role === "OWNER") {
        const otherMembers = await tx.workspaceMember.count({
          where: { workspaceId, userId: { not: userId } },
        });
        if (otherMembers > 0) throw new AppError("TRANSFER_OWNERSHIP_REQUIRED");
      }

      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { email: true },
      });
      const now = new Date();

      const schedules = await tx.pageSchedule.findMany({
        where: { workspaceId, status: { notIn: [...TERMINAL_SCHEDULE_STATUSES] } },
        select: { id: true, scheduledFor: true, contentId: true },
      });
      if (schedules.length > 0) {
        await tx.pageSchedule.updateMany({
          where: { id: { in: schedules.map((schedule) => schedule.id) } },
          data: { status: "CANCELLED", cancelledAt: now, nextAttemptAt: null },
        });
        for (const contentId of new Set(schedules.map((schedule) => schedule.contentId))) {
          await recomputeContentStatus(tx, contentId);
        }
      }

      const reminders = await tx.profileReminder.findMany({
        where: { workspaceId, status: { in: ["SCHEDULED", "REMINDED"] } },
        select: { id: true, remindAt: true },
      });
      if (reminders.length > 0) {
        await tx.profileReminder.updateMany({
          where: { id: { in: reminders.map((reminder) => reminder.id) } },
          data: { status: "CANCELLED" },
        });
      }

      await tx.metaAccount.updateMany({
        where: { workspaceId },
        data: {
          status: "REVOKED",
          userTokenCiphertext: "",
          userTokenIv: "",
          userTokenTag: "",
          connectedById: null,
        },
      });
      await tx.facebookPage.updateMany({
        where: { workspaceId },
        data: {
          status: "DISABLED",
          pageTokenCiphertext: "",
          pageTokenIv: "",
          pageTokenTag: "",
        },
      });
      await tx.workspaceInvitation.updateMany({
        where: { workspaceId, status: "PENDING" },
        data: { status: "REVOKED" },
      });

      const media = await tx.contentMedia.updateMany({
        where: { workspaceId },
        data: { status: "PENDING_DELETE" },
      });

      await tx.workspace.update({
        where: { id: workspaceId },
        data: { deletedAt: now },
      });

      await tx.session.deleteMany({ where: { userId } });
      await tx.account.deleteMany({ where: { userId } });
      await tx.notificationPreference.deleteMany({ where: { userId } });
      await tx.verification.deleteMany({
        where: {
          OR: [
            { identifier: { contains: user.email, mode: "insensitive" } },
            { identifier: { contains: userId, mode: "insensitive" } },
          ],
        },
      });

      await tx.user.update({
        where: { id: userId },
        data: {
          name: "Pengguna Dihapus",
          email: `deleted-${userId}@deleted.autoposter.invalid`,
          image: null,
          emailVerified: false,
        },
      });

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: userId,
          action: AUDIT_ACTIONS.ACCOUNT_DELETION_REQUESTED,
          entityType: "user",
          entityId: userId,
          metadata: {
            cancelledSchedules: schedules.length,
            cancelledReminders: reminders.length,
            mediaMarkedForDeletion: media.count,
          },
        },
        { db: tx },
      );

      return {
        schedules,
        reminders: reminders.map((reminder) => ({
          id: reminder.id,
          remindAtMs: reminder.remindAt.getTime(),
        })),
      };
    });

    for (const schedule of cleanup.schedules) {
      try {
        await removePublishJob(schedule.id, schedule.scheduledFor.getTime());
      } catch {
        logQueueCleanupFailure("publish", schedule.id);
      }
    }
    for (const reminder of cleanup.reminders) {
      const secondDueAtMs = reminder.remindAtMs + 15 * 60_000;
      for (const entry of [
        { phase: "FIRST" as const, dueAtMs: reminder.remindAtMs },
        { phase: "SECOND" as const, dueAtMs: secondDueAtMs },
      ]) {
        try {
          await removeProfileReminderJob(reminder.id, entry.phase, entry.dueAtMs);
        } catch {
          logQueueCleanupFailure("reminder", reminder.id);
        }
      }
    }

    return actionOk({ deleted: true });
  } catch (error) {
    return actionError(error);
  }
}
