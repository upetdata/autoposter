"use server";

import {
  AppError,
  actionError,
  actionOk,
  deleteContentSchema,
  saveContentDraftSchema,
  saveMediaOrderSchema,
  type ActionResult,
  type ContentChangeSource,
  type ContentStatus,
  type DeleteContentInput,
  type SaveContentDraftInput,
  type SaveMediaOrderInput,
} from "@autoposter/core";
import { getPrisma, type Prisma } from "@autoposter/db";
import { removePublishJob } from "@autoposter/queue";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { requirePermission } from "@/server/auth/rbac";
import { recomputeContentStatus } from "@/server/content/recompute-status";
import {
  saveContentVersion,
  toMediaSnapshot,
  type ContentMediaSnapshot,
} from "@/server/content/versions";

const ACTIVE_SCHEDULE_STATUSES = ["SCHEDULED", "HELD"] as const;

export interface SaveContentDraftResult {
  contentId: string;
  version: number;
  status: ContentStatus;
  cancelledSchedules: number;
}

export interface SaveMediaOrderResult {
  contentId: string;
  version: number;
  status: ContentStatus;
}

interface CancelledSchedule {
  id: string;
  scheduledFor: Date;
}

function normalizeText(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function logQueueCleanupFailure(scheduleId: string): void {
  console.error(
    JSON.stringify({
      level: "error",
      msg: "content_edit_queue_cleanup_failed",
      scheduleId,
    }),
  );
}

async function removeCancelledScheduleJobs(schedules: CancelledSchedule[]): Promise<void> {
  for (const schedule of schedules) {
    try {
      await removePublishJob(schedule.id, schedule.scheduledFor.getTime());
    } catch {
      logQueueCleanupFailure(schedule.id);
    }
  }
}

async function lockWorkspace(tx: Prisma.TransactionClient, workspaceId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;
}

/** Validasi kepemilikan workspace, status READY, dan keterikatan media; kembalikan sesuai urutan input. */
async function resolveOrderedMedia(
  tx: Prisma.TransactionClient,
  args: { workspaceId: string; contentId: string | null; mediaIds: string[] },
) {
  if (args.mediaIds.length === 0) return [];
  const rows = await tx.contentMedia.findMany({
    where: { id: { in: args.mediaIds }, workspaceId: args.workspaceId },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return args.mediaIds.map((mediaId, index) => {
    const media = byId.get(mediaId);
    if (!media) throw new AppError("MEDIA_NOT_FOUND");
    if (media.status !== "READY") throw new AppError("MEDIA_NOT_READY");
    if (media.contentId !== null && media.contentId !== args.contentId) {
      throw new AppError("CONFLICT", { message: "Media sudah terikat ke konten lain." });
    }
    return { ...media, sortOrder: index };
  });
}

function assertEditableStatus(
  content: {
    status: string;
    schedules: Array<{ status: string }>;
  },
): void {
  const scheduleStatuses = content.schedules.map((schedule) => schedule.status);
  if (content.status === "PENDING_APPROVAL") {
    throw new AppError("CONTENT_PENDING_APPROVAL");
  }
  if (content.status === "PROCESSING" || scheduleStatuses.includes("PROCESSING")) {
    throw new AppError("CONTENT_PROCESSING");
  }
  if (
    content.status === "PUBLISHED" ||
    content.status === "PARTIALLY_PUBLISHED" ||
    scheduleStatuses.includes("PUBLISHED")
  ) {
    throw new AppError("CONTENT_READ_ONLY");
  }
}

export async function saveContentDraft(
  input: SaveContentDraftInput,
): Promise<ActionResult<SaveContentDraftResult>> {
  try {
    const parsed = saveContentDraftSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const data = parsed.data;
    const context = await requirePermission(data.contentId ? "content.update" : "content.create");
    const workspaceId = context.activeWorkspaceId;
    const userId = context.session.user.id;
    const db = getPrisma();

    const title = data.title;
    const brief = normalizeText(data.brief);
    const caption = normalizeText(data.caption);
    const changeSource: ContentChangeSource = data.captionSource ?? "USER";
    const now = new Date();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      // Create
      if (!data.contentId) {
        const orderedMedia = await resolveOrderedMedia(tx, {
          workspaceId,
          contentId: null,
          mediaIds: data.mediaIds,
        });
        const content = await tx.content.create({
          data: {
            workspaceId,
            authorId: userId,
            kind: data.kind,
            title,
            brief,
            caption,
            tone: data.tone,
            status: "DRAFT",
            version: 1,
          },
        });
        for (const media of orderedMedia) {
          await tx.contentMedia.update({
            where: { id: media.id },
            data: { contentId: content.id, sortOrder: media.sortOrder },
          });
        }
        await saveContentVersion(tx, {
          contentId: content.id,
          versionNo: 1,
          caption,
          mediaSnapshot: toMediaSnapshot(orderedMedia),
          changeSource,
          changedById: userId,
        });
        await writeAuditLog(
          {
            workspaceId,
            actorUserId: userId,
            action: AUDIT_ACTIONS.CONTENT_CREATED,
            entityType: "content",
            entityId: content.id,
            metadata: {
              contentId: content.id,
              kind: data.kind,
              status: "DRAFT",
              version: 1,
              mediaCount: orderedMedia.length,
              captionSource: changeSource,
            },
          },
          { db: tx },
        );
        return {
          contentId: content.id,
          version: 1,
          status: "DRAFT" as ContentStatus,
          cancelledSchedules: [] as CancelledSchedule[],
        };
      }

      // Update
      const existing = await tx.content.findFirst({
        where: { id: data.contentId, workspaceId, deletedAt: null },
        select: {
          id: true,
          kind: true,
          title: true,
          brief: true,
          caption: true,
          tone: true,
          status: true,
          version: true,
          schedules: {
            select: { id: true, status: true, scheduledFor: true },
          },
        },
      });
      if (!existing) throw new AppError("CONTENT_NOT_FOUND");

      assertEditableStatus(existing);
      const activeSchedules = existing.schedules.filter((schedule) =>
        (ACTIVE_SCHEDULE_STATUSES as readonly string[]).includes(schedule.status),
      );
      if (activeSchedules.length > 0 && !data.confirmCancelSchedules) {
        throw new AppError("SCHEDULES_WILL_BE_CANCELLED", {
          details: { scheduleCount: activeSchedules.length },
        });
      }

      const orderedMedia = await resolveOrderedMedia(tx, {
        workspaceId,
        contentId: existing.id,
        mediaIds: data.mediaIds,
      });
      const existingActiveMedia = await tx.contentMedia.findMany({
        where: {
          contentId: existing.id,
          workspaceId,
          status: { not: "PENDING_DELETE" },
        },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      });
      const existingSnapshot = toMediaSnapshot(existingActiveMedia);
      const newSnapshot: ContentMediaSnapshot = toMediaSnapshot(orderedMedia);

      const oldCaption = normalizeText(existing.caption);
      const captionChanged = oldCaption !== caption;
      const mediaChanged = JSON.stringify(existingSnapshot) !== JSON.stringify(newSnapshot);
      const fieldChanged =
        existing.kind !== data.kind ||
        existing.title !== title ||
        normalizeText(existing.brief) !== brief ||
        oldCaption !== caption ||
        existing.tone !== data.tone;
      const statusNeedsReset =
        existing.status === "REJECTED" ||
        existing.status === "FAILED" ||
        existing.status === "CANCELLED";
      const cancellingSchedules = activeSchedules.length > 0;
      const hasChanges =
        fieldChanged || mediaChanged || cancellingSchedules || statusNeedsReset;

      if (!hasChanges) {
        return {
          contentId: existing.id,
          version: existing.version,
          status: existing.status as ContentStatus,
          cancelledSchedules: [] as CancelledSchedule[],
        };
      }

      const cancelledSchedules: CancelledSchedule[] = activeSchedules.map((schedule) => ({
        id: schedule.id,
        scheduledFor: schedule.scheduledFor,
      }));
      if (cancellingSchedules) {
        await tx.pageSchedule.updateMany({
          where: {
            id: { in: cancelledSchedules.map((schedule) => schedule.id) },
            workspaceId,
            contentId: existing.id,
            status: { in: [...ACTIVE_SCHEDULE_STATUSES] },
          },
          data: { status: "CANCELLED", cancelledAt: now, nextAttemptAt: null },
        });
      }

      for (const media of orderedMedia) {
        await tx.contentMedia.update({
          where: { id: media.id },
          data: { contentId: existing.id, sortOrder: media.sortOrder },
        });
      }
      const incomingIds = new Set(orderedMedia.map((media) => media.id));
      const removedMediaIds = existingActiveMedia
        .filter((media) => !incomingIds.has(media.id))
        .map((media) => media.id);
      if (removedMediaIds.length > 0) {
        await tx.contentMedia.updateMany({
          where: {
            id: { in: removedMediaIds },
            workspaceId,
            contentId: existing.id,
          },
          data: { status: "PENDING_DELETE" },
        });
      }

      const nextVersion = captionChanged || mediaChanged ? existing.version + 1 : existing.version;
      if (captionChanged || mediaChanged) {
        await saveContentVersion(tx, {
          contentId: existing.id,
          versionNo: nextVersion,
          caption,
          mediaSnapshot: newSnapshot,
          changeSource,
          changedById: userId,
        });
      }

      await tx.content.update({
        where: { id: existing.id },
        data: {
          kind: data.kind,
          title,
          brief,
          caption,
          tone: data.tone,
          version: nextVersion,
          approvedAt: null,
          approvedById: null,
        },
      });
      const nextStatus =
        (await recomputeContentStatus(tx, existing.id, { ignoreTerminalHistory: true })) ??
        ("DRAFT" as ContentStatus);

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: userId,
          action: AUDIT_ACTIONS.CONTENT_UPDATED,
          entityType: "content",
          entityId: existing.id,
          metadata: {
            contentId: existing.id,
            status: nextStatus,
            previousStatus: existing.status,
            version: nextVersion,
            captionChanged,
            mediaChanged,
            cancelledSchedules: cancelledSchedules.length,
          },
        },
        { db: tx },
      );

      return {
        contentId: existing.id,
        version: nextVersion,
        status: nextStatus,
        cancelledSchedules,
      };
    });

    await removeCancelledScheduleJobs(result.cancelledSchedules);
    return actionOk({
      contentId: result.contentId,
      version: result.version,
      status: result.status,
      cancelledSchedules: result.cancelledSchedules.length,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function saveMediaOrder(
  input: SaveMediaOrderInput,
): Promise<ActionResult<SaveMediaOrderResult>> {
  try {
    const parsed = saveMediaOrderSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const { contentId, mediaIds } = parsed.data;
    const context = await requirePermission("content.update");
    const workspaceId = context.activeWorkspaceId;
    const userId = context.session.user.id;
    const db = getPrisma();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      const content = await tx.content.findFirst({
        where: { id: contentId, workspaceId, deletedAt: null },
        select: {
          id: true,
          status: true,
          caption: true,
          version: true,
          schedules: { select: { id: true, status: true, scheduledFor: true } },
        },
      });
      if (!content) throw new AppError("CONTENT_NOT_FOUND");

      assertEditableStatus(content);
      const activeSchedules = content.schedules.filter((schedule) =>
        (ACTIVE_SCHEDULE_STATUSES as readonly string[]).includes(schedule.status),
      );
      if (activeSchedules.length > 0) {
        throw new AppError("SCHEDULES_WILL_BE_CANCELLED", {
          details: { scheduleCount: activeSchedules.length },
        });
      }

      const attachedMedia = await tx.contentMedia.findMany({
        where: { contentId: content.id, workspaceId },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      });
      const activeMedia = attachedMedia.filter((media) => media.status !== "PENDING_DELETE");
      const activeById = new Map(activeMedia.map((media) => [media.id, media]));
      if (mediaIds.some((mediaId) => !activeById.has(mediaId))) {
        throw new AppError("MEDIA_NOT_FOUND");
      }
      if (mediaIds.length !== activeMedia.length) {
        throw new AppError("VALIDATION_ERROR", {
          message: "Semua media konten wajib disertakan.",
        });
      }

      const currentIds = activeMedia.map((media) => media.id);
      const orderChanged =
        currentIds.length !== mediaIds.length ||
        currentIds.some((mediaId, index) => mediaId !== mediaIds[index]);
      if (!orderChanged) {
        return {
          contentId: content.id,
          version: content.version,
          status: content.status as ContentStatus,
        };
      }

      const orderedMedia = mediaIds.map((mediaId, index) => ({
        ...activeById.get(mediaId)!,
        sortOrder: index,
      }));
      for (const media of orderedMedia) {
        await tx.contentMedia.update({
          where: { id: media.id },
          data: { sortOrder: media.sortOrder },
        });
      }

      const nextVersion = content.version + 1;
      await saveContentVersion(tx, {
        contentId: content.id,
        versionNo: nextVersion,
        caption: content.caption,
        mediaSnapshot: toMediaSnapshot(orderedMedia),
        changeSource: "USER",
        changedById: userId,
      });
      await tx.content.update({
        where: { id: content.id },
        data: {
          version: nextVersion,
          approvedAt: null,
          approvedById: null,
        },
      });
      const nextStatus: ContentStatus =
        (await recomputeContentStatus(tx, content.id, { ignoreTerminalHistory: true })) ??
        (content.status as ContentStatus);
      await writeAuditLog(
        {
          workspaceId,
          actorUserId: userId,
          action: AUDIT_ACTIONS.CONTENT_UPDATED,
          entityType: "content",
          entityId: content.id,
          metadata: {
            contentId: content.id,
            status: nextStatus,
            previousStatus: content.status,
            version: nextVersion,
            mediaReordered: true,
          },
        },
        { db: tx },
      );

      return { contentId: content.id, version: nextVersion, status: nextStatus };
    });

    return actionOk(result);
  } catch (error) {
    return actionError(error);
  }
}

export interface DeleteContentResult {
  contentId: string;
  cancelledSchedules: number;
}

export async function deleteContent(
  input: DeleteContentInput,
): Promise<ActionResult<DeleteContentResult>> {
  try {
    const parsed = deleteContentSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const { contentId } = parsed.data;
    const context = await requirePermission("content.delete");
    const workspaceId = context.activeWorkspaceId;
    const userId = context.session.user.id;
    const db = getPrisma();
    const now = new Date();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      const content = await tx.content.findFirst({
        where: { id: contentId, workspaceId, deletedAt: null },
        select: {
          id: true,
          status: true,
          schedules: {
            select: { id: true, status: true, scheduledFor: true },
          },
        },
      });
      if (!content) throw new AppError("CONTENT_NOT_FOUND");
      if (
        content.status === "PROCESSING" ||
        content.schedules.some((schedule) => schedule.status === "PROCESSING")
      ) {
        throw new AppError("CONTENT_PROCESSING");
      }

      const cancelledSchedules: CancelledSchedule[] = content.schedules
        .filter((schedule) =>
          (ACTIVE_SCHEDULE_STATUSES as readonly string[]).includes(schedule.status),
        )
        .map((schedule) => ({ id: schedule.id, scheduledFor: schedule.scheduledFor }));

      if (cancelledSchedules.length > 0) {
        await tx.pageSchedule.updateMany({
          where: {
            id: { in: cancelledSchedules.map((schedule) => schedule.id) },
            workspaceId,
            contentId: content.id,
            status: { in: [...ACTIVE_SCHEDULE_STATUSES] },
          },
          data: { status: "CANCELLED", cancelledAt: now, nextAttemptAt: null },
        });
      }

      const media = await tx.contentMedia.updateMany({
        where: { contentId: content.id, workspaceId },
        data: { status: "PENDING_DELETE" },
      });
      await tx.profileReminder.updateMany({
        where: { contentId: content.id, workspaceId },
        data: { status: "CANCELLED" },
      });
      await tx.content.update({
        where: { id: content.id },
        data: { deletedAt: now },
      });
      await recomputeContentStatus(tx, content.id);

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: userId,
          action: AUDIT_ACTIONS.CONTENT_DELETED,
          entityType: "content",
          entityId: content.id,
          metadata: {
            contentId: content.id,
            previousStatus: content.status,
            cancelledSchedules: cancelledSchedules.length,
            mediaAffected: media.count,
          },
        },
        { db: tx },
      );

      return { contentId: content.id, cancelledSchedules };
    });

    await removeCancelledScheduleJobs(result.cancelledSchedules);
    return actionOk({
      contentId: result.contentId,
      cancelledSchedules: result.cancelledSchedules.length,
    });
  } catch (error) {
    return actionError(error);
  }
}
