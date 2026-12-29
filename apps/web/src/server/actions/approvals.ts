"use server";

import {
  AppError,
  actionError,
  actionOk,
  approveContentSchema,
  can,
  rejectContentSchema,
  submitContentForApprovalSchema,
  workspaceRoleSchema,
  type ActionResult,
  type ContentStatus,
} from "@autoposter/core";
import { getPrisma, type Prisma } from "@autoposter/db";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { requirePermission } from "@/server/auth/rbac";
import { notify } from "@/server/notifications/service";
import {
  listApprovalHistory,
  type ApprovalHistoryResult,
  type ApprovalReviewDetail,
} from "@/server/queries/approvals";
import { getContentDetail } from "@/server/queries/content-detail";

export interface ApprovalActionResult {
  contentId: string;
  approvalId: string;
  status: ContentStatus;
}

export type SubmitApprovalResult = ApprovalActionResult;
export type ApproveContentResult = ApprovalActionResult;
export type RejectContentResult = ApprovalActionResult;

const NOTIFICATION_FAILURE_LOG = {
  submit: "approval_requested_notification_failed",
  approve: "approval_approved_notification_failed",
  reject: "approval_rejected_notification_failed",
} as const;

async function lockWorkspace(tx: Prisma.TransactionClient, workspaceId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;
}

function logNotificationFailure(msg: string, contentId: string, error: unknown): void {
  console.error(
    JSON.stringify({
      level: "error",
      msg,
      contentId,
      error: error instanceof Error ? error.name : "unknown",
    }),
  );
}

function eligibleReviewerRoles() {
  return workspaceRoleSchema.options.filter(
    (role) => can(role, "approval.approve") && can(role, "approval.reject"),
  );
}

async function loadPendingApproval(
  tx: Prisma.TransactionClient,
  args: {
    contentId: string;
    workspaceId: string;
    authorId: string | null;
    submittedAt: Date | null;
    now: Date;
  },
) {
  const pending = await tx.contentApproval.findFirst({
    where: { contentId: args.contentId, workspaceId: args.workspaceId, decidedAt: null },
    orderBy: { requestedAt: "desc" },
    select: { id: true, requestedById: true },
  });
  if (pending) return pending;
  return tx.contentApproval.create({
    data: {
      contentId: args.contentId,
      workspaceId: args.workspaceId,
      requestedById: args.authorId,
      requestedAt: args.submittedAt ?? args.now,
    },
    select: { id: true, requestedById: true },
  });
}

export async function submitContentForApproval(input: {
  contentId: string;
}): Promise<ActionResult<SubmitApprovalResult>> {
  try {
    const parsed = submitContentForApprovalSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("content.submit");
    const workspaceId = context.activeWorkspaceId;
    const actorId = context.session.user.id;
    const db = getPrisma();
    const now = new Date();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      const workspace = await tx.workspace.findFirst({
        where: { id: workspaceId, deletedAt: null },
        select: { id: true, approvalRequired: true },
      });
      if (!workspace) throw new AppError("WORKSPACE_NOT_FOUND");
      if (!workspace.approvalRequired) throw new AppError("APPROVAL_NOT_REQUIRED");

      const content = await tx.content.findFirst({
        where: { id: parsed.data.contentId, workspaceId, deletedAt: null },
        select: {
          id: true,
          title: true,
          caption: true,
          status: true,
          media: {
            where: { status: "READY" },
            select: { id: true },
            take: 1,
          },
        },
      });
      if (!content) throw new AppError("CONTENT_NOT_FOUND");
      if (content.status !== "DRAFT" && content.status !== "REJECTED") {
        throw new AppError("CONFLICT", {
          message: "Konten hanya dapat diajukan dari status Draft atau Ditolak.",
        });
      }
      const hasCaption = Boolean(content.caption?.trim());
      if (!hasCaption && content.media.length === 0) {
        throw new AppError("CONTENT_EMPTY");
      }

      const eligibleReviewer = await tx.workspaceMember.findFirst({
        where: {
          workspaceId,
          userId: { not: actorId },
          role: { in: eligibleReviewerRoles() },
        },
        select: { id: true },
      });
      if (!eligibleReviewer) throw new AppError("NO_ELIGIBLE_APPROVER");

      await tx.content.update({
        where: { id: content.id },
        data: {
          status: "PENDING_APPROVAL",
          submittedAt: now,
          approvedAt: null,
          approvedById: null,
        },
      });
      const approval = await tx.contentApproval.create({
        data: {
          contentId: content.id,
          workspaceId,
          requestedById: actorId,
          requestedAt: now,
        },
        select: { id: true },
      });
      await writeAuditLog(
        {
          workspaceId,
          actorUserId: actorId,
          action: AUDIT_ACTIONS.APPROVAL_SUBMITTED,
          entityType: "content",
          entityId: content.id,
          metadata: {
            contentId: content.id,
            approvalId: approval.id,
            previousStatus: content.status,
            status: "PENDING_APPROVAL",
          },
        },
        { db: tx },
      );
      return {
        contentId: content.id,
        approvalId: approval.id,
        status: "PENDING_APPROVAL" as ContentStatus,
        title: content.title,
      };
    });

    try {
      await notify({
        workspaceId,
        type: "APPROVAL_REQUESTED",
        contentId: result.contentId,
        submittedById: actorId,
        submitterName: context.session.user.name,
      });
    } catch (error) {
      logNotificationFailure(NOTIFICATION_FAILURE_LOG.submit, result.contentId, error);
    }

    return actionOk({
      contentId: result.contentId,
      approvalId: result.approvalId,
      status: result.status,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function approveContent(input: {
  contentId: string;
  note?: string;
}): Promise<ActionResult<ApproveContentResult>> {
  try {
    const parsed = approveContentSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("approval.approve");
    const workspaceId = context.activeWorkspaceId;
    const actorId = context.session.user.id;
    const db = getPrisma();
    const now = new Date();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      const content = await tx.content.findFirst({
        where: { id: parsed.data.contentId, workspaceId, deletedAt: null },
        select: {
          id: true,
          title: true,
          status: true,
          authorId: true,
          submittedAt: true,
        },
      });
      if (!content) throw new AppError("CONTENT_NOT_FOUND");
      if (content.status !== "PENDING_APPROVAL") {
        throw new AppError("CONFLICT", {
          message: "Konten tidak sedang menunggu persetujuan.",
        });
      }

      const approval = await loadPendingApproval(tx, {
        contentId: content.id,
        workspaceId,
        authorId: content.authorId,
        submittedAt: content.submittedAt,
        now,
      });
      if (approval.requestedById === actorId) throw new AppError("SELF_APPROVAL_FORBIDDEN");

      const note = parsed.data.note;
      await tx.contentApproval.update({
        where: { id: approval.id },
        data: {
          reviewerId: actorId,
          decision: "APPROVED",
          note,
          decidedAt: now,
        },
      });
      await tx.content.update({
        where: { id: content.id },
        data: {
          status: "APPROVED",
          approvedById: actorId,
          approvedAt: now,
        },
      });
      await writeAuditLog(
        {
          workspaceId,
          actorUserId: actorId,
          action: AUDIT_ACTIONS.APPROVAL_APPROVED,
          entityType: "content",
          entityId: content.id,
          metadata: {
            contentId: content.id,
            approvalId: approval.id,
            reviewerId: actorId,
            requestedById: approval.requestedById,
            hasNote: Boolean(note),
          },
        },
        { db: tx },
      );

      return {
        contentId: content.id,
        approvalId: approval.id,
        status: "APPROVED" as ContentStatus,
        submittedById: approval.requestedById ?? content.authorId ?? actorId,
      };
    });

    try {
      await notify({
        workspaceId,
        type: "APPROVAL_DECIDED",
        contentId: result.contentId,
        submittedById: result.submittedById,
        decision: "APPROVED",
        reviewerName: context.session.user.name,
        note: parsed.data.note,
        approvalId: result.approvalId,
      });
    } catch (error) {
      logNotificationFailure(NOTIFICATION_FAILURE_LOG.approve, result.contentId, error);
    }

    return actionOk({
      contentId: result.contentId,
      approvalId: result.approvalId,
      status: result.status,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function rejectContent(input: {
  contentId: string;
  note: string;
}): Promise<ActionResult<RejectContentResult>> {
  try {
    const parsed = rejectContentSchema.safeParse(input);
    if (!parsed.success) {
      const missingNote = parsed.error.issues.some(
        (issue) => issue.path[0] === "note" && issue.code === "too_small",
      );
      if (missingNote) throw new AppError("REJECTION_NOTE_REQUIRED");
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("approval.reject");
    const workspaceId = context.activeWorkspaceId;
    const actorId = context.session.user.id;
    const db = getPrisma();
    const now = new Date();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      const content = await tx.content.findFirst({
        where: { id: parsed.data.contentId, workspaceId, deletedAt: null },
        select: {
          id: true,
          title: true,
          status: true,
          authorId: true,
          submittedAt: true,
        },
      });
      if (!content) throw new AppError("CONTENT_NOT_FOUND");
      if (content.status !== "PENDING_APPROVAL") {
        throw new AppError("CONFLICT", {
          message: "Konten tidak sedang menunggu persetujuan.",
        });
      }

      const approval = await loadPendingApproval(tx, {
        contentId: content.id,
        workspaceId,
        authorId: content.authorId,
        submittedAt: content.submittedAt,
        now,
      });
      if (approval.requestedById === actorId) throw new AppError("SELF_APPROVAL_FORBIDDEN");

      const note = parsed.data.note;
      await tx.contentApproval.update({
        where: { id: approval.id },
        data: {
          reviewerId: actorId,
          decision: "REJECTED",
          note,
          decidedAt: now,
        },
      });
      await tx.content.update({
        where: { id: content.id },
        data: {
          status: "REJECTED",
          approvedById: null,
          approvedAt: null,
        },
      });
      await writeAuditLog(
        {
          workspaceId,
          actorUserId: actorId,
          action: AUDIT_ACTIONS.APPROVAL_REJECTED,
          entityType: "content",
          entityId: content.id,
          metadata: {
            contentId: content.id,
            approvalId: approval.id,
            reviewerId: actorId,
            requestedById: approval.requestedById,
            hasNote: true,
          },
        },
        { db: tx },
      );

      return {
        contentId: content.id,
        approvalId: approval.id,
        status: "REJECTED" as ContentStatus,
        submittedById: approval.requestedById ?? content.authorId ?? actorId,
      };
    });

    try {
      await notify({
        workspaceId,
        type: "APPROVAL_DECIDED",
        contentId: result.contentId,
        submittedById: result.submittedById,
        decision: "REJECTED",
        reviewerName: context.session.user.name,
        note: parsed.data.note,
        approvalId: result.approvalId,
      });
    } catch (error) {
      logNotificationFailure(NOTIFICATION_FAILURE_LOG.reject, result.contentId, error);
    }

    return actionOk({
      contentId: result.contentId,
      approvalId: result.approvalId,
      status: result.status,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function loadApprovalHistoryPage(input: {
  cursor?: string | null;
}): Promise<ActionResult<ApprovalHistoryResult>> {
  try {
    const context = await requirePermission("approval.view");
    const result = await listApprovalHistory({
      workspaceId: context.activeWorkspaceId,
      timeZone: context.workspace.timezone,
      cursor: input?.cursor ?? null,
    });
    return actionOk(result);
  } catch (error) {
    return actionError(error);
  }
}

export async function getApprovalReviewDetail(input: {
  contentId: string;
}): Promise<ActionResult<ApprovalReviewDetail>> {
  try {
    const context = await requirePermission("approval.view");
    const workspaceId = context.activeWorkspaceId;
    const content = await getContentDetail({
      workspaceId,
      contentId: input?.contentId ?? "", // getContentDetail memvalidasi UUID -> CONTENT_NOT_FOUND
      timeZone: context.workspace.timezone,
    });
    if (content.status !== "PENDING_APPROVAL") {
      throw new AppError("CONFLICT", {
        message: "Konten tidak lagi menunggu persetujuan.",
      });
    }
    const row = await getPrisma().content.findFirst({
      where: { id: content.id, workspaceId, deletedAt: null },
      select: {
        authorId: true,
        approvals: {
          where: { workspaceId, decidedAt: null },
          orderBy: { requestedAt: "desc" },
          take: 1,
          select: {
            requestedById: true,
            requestedBy: { select: { name: true } },
          },
        },
      },
    });
    const pending = row?.approvals[0];
    return actionOk({
      content,
      requestedById: pending?.requestedById ?? row?.authorId ?? null,
      submitterName: pending?.requestedBy?.name ?? content.authorName,
    });
  } catch (error) {
    return actionError(error);
  }
}

/**
 * Dipanggil alur penjadwalan (T-49) setelah konten lolos validasi status.
 * Bila workspace tidak mewajibkan approval, tandai konten otomatis disetujui
 * dan catat audit `content.auto_approved`.
 */
export async function autoApproveIfNotRequired(
  tx: Prisma.TransactionClient,
  content: { id: string; workspaceId: string },
  actorId: string,
): Promise<boolean> {
  const workspace = await tx.workspace.findFirst({
    where: { id: content.workspaceId, deletedAt: null },
    select: { approvalRequired: true },
  });
  if (!workspace) throw new AppError("WORKSPACE_NOT_FOUND");
  if (workspace.approvalRequired) return false;

  const now = new Date();
  await tx.content.update({
    where: { id: content.id },
    data: { approvedAt: now, approvedById: null },
  });
  await writeAuditLog(
    {
      workspaceId: content.workspaceId,
      actorUserId: actorId,
      action: AUDIT_ACTIONS.CONTENT_AUTO_APPROVED,
      entityType: "content",
      entityId: content.id,
      metadata: { contentId: content.id, approvalRequired: false },
    },
    { db: tx },
  );
  return true;
}
