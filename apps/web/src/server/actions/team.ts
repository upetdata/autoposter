"use server";

import {
  AppError,
  INVITATION_TTL_DAYS,
  MAX_WORKSPACE_SEATS,
  acceptInvitationSchema,
  actionError,
  actionOk,
  changeMemberRoleSchema,
  generateSecureToken,
  hashToken,
  inviteMemberSchema,
  removeMemberSchema,
  resendInvitationSchema,
  revokeInvitationSchema,
  type ActionResult,
  type InvitationStatus,
  type WorkspaceRole,
} from "@autoposter/core";
import { getPrisma, type Prisma } from "@autoposter/db";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { requireVerifiedEmail } from "@/server/auth/guards";
import { requirePermission } from "@/server/auth/rbac";
import { notify } from "@/server/notifications/service";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface InviteMemberResult {
  invitationId: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: Date;
}

export type ResendInvitationResult = InviteMemberResult;

export interface RevokeInvitationResult {
  invitationId: string;
  status: "REVOKED";
}

export interface AcceptInvitationResult {
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
  memberId: string;
}

export interface ChangeMemberRoleResult {
  memberId: string;
  userId: string;
  role: WorkspaceRole;
}

export interface RemoveMemberResult {
  memberId: string;
}

function resolveAppUrl(): string {
  const raw = process.env.APP_URL ?? "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

function buildInviteUrl(token: string): string {
  return `${resolveAppUrl()}/invite/${token}`;
}

function invitationExpiry(now: Date): Date {
  return new Date(now.getTime() + INVITATION_TTL_DAYS * DAY_MS);
}

/**
 * Serialisasi perubahan kursi/peran per workspace dengan advisory lock transaksi
 * agar dua permintaan bersamaan tidak bisa melewati batas 5 kursi.
 */
async function lockWorkspace(tx: Prisma.TransactionClient, workspaceId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;
}

function assertInvitationPending(status: InvitationStatus): void {
  if (status === "PENDING") return;
  if (status === "REVOKED") throw new AppError("INVITATION_REVOKED");
  if (status === "EXPIRED") throw new AppError("INVITATION_EXPIRED");
  throw new AppError("INVITATION_INVALID", { message: "Undangan sudah digunakan." });
}

async function sendInviteEmail(input: {
  workspaceId: string;
  workspaceName: string;
  invitationId: string;
  email: string;
  role: WorkspaceRole;
  token: string;
  inviterName?: string | null;
  expiresAt: Date;
  idempotencySuffix?: string;
}): Promise<void> {
  try {
    await notify({
      workspaceId: input.workspaceId,
      type: "WORKSPACE_INVITE",
      invitationId: input.invitationId,
      email: input.email,
      role: input.role,
      inviteUrl: buildInviteUrl(input.token),
      inviterName: input.inviterName,
      workspaceName: input.workspaceName,
      expiresAt: input.expiresAt,
      ...(input.idempotencySuffix ? { idempotencySuffix: input.idempotencySuffix } : {}),
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "invitation_email_failed",
        invitationId: input.invitationId,
        error: error instanceof Error ? error.name : "unknown",
      }),
    );
  }
}

export async function inviteMember(input: {
  email: string;
  role: "ADMIN" | "EDITOR" | "APPROVER";
}): Promise<ActionResult<InviteMemberResult>> {
  try {
    const parsed = inviteMemberSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("member.manage");
    const { email, role } = parsed.data;
    const workspaceId = context.activeWorkspaceId;
    const now = new Date();
    const token = generateSecureToken(32);
    const tokenHash = hashToken(token);
    const expiresAt = invitationExpiry(now);
    const db = getPrisma();

    const invitation = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);

      const existingMember = await tx.workspaceMember.findFirst({
        where: {
          workspaceId,
          user: { email: { equals: email, mode: "insensitive" } },
        },
        select: { id: true },
      });
      if (existingMember) throw new AppError("ALREADY_MEMBER");

      const pending = await tx.workspaceInvitation.findFirst({
        where: {
          workspaceId,
          email: { equals: email, mode: "insensitive" },
          status: "PENDING",
        },
        select: { id: true },
      });
      if (pending) throw new AppError("INVITATION_ALREADY_PENDING");

      const [memberCount, pendingCount] = await Promise.all([
        tx.workspaceMember.count({ where: { workspaceId } }),
        tx.workspaceInvitation.count({ where: { workspaceId, status: "PENDING" } }),
      ]);
      if (memberCount + pendingCount >= MAX_WORKSPACE_SEATS) {
        throw new AppError("SEAT_LIMIT_REACHED");
      }

      const created = await tx.workspaceInvitation.create({
        data: {
          workspaceId,
          email,
          role,
          tokenHash,
          status: "PENDING",
          invitedById: context.session.user.id,
          expiresAt,
        },
        select: { id: true, email: true, role: true, expiresAt: true },
      });

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: context.session.user.id,
          action: AUDIT_ACTIONS.MEMBER_INVITED,
          entityType: "workspace_invitation",
          entityId: created.id,
          metadata: {
            email,
            role,
            expiresAt: created.expiresAt.toISOString(),
          },
        },
        { db: tx },
      );
      return created;
    });

    await sendInviteEmail({
      workspaceId,
      workspaceName: context.workspace.name,
      invitationId: invitation.id,
      email: invitation.email,
      role: invitation.role,
      token,
      inviterName: context.session.user.name,
      expiresAt: invitation.expiresAt,
    });

    return actionOk({
      invitationId: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function resendInvitation(input: {
  invitationId: string;
}): Promise<ActionResult<ResendInvitationResult>> {
  try {
    const parsed = resendInvitationSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("member.manage");
    const workspaceId = context.activeWorkspaceId;
    const now = new Date();
    const token = generateSecureToken(32);
    const tokenHash = hashToken(token);
    const expiresAt = invitationExpiry(now);
    const db = getPrisma();

    const invitation = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);
      const existing = await tx.workspaceInvitation.findFirst({
        where: { id: parsed.data.invitationId, workspaceId },
        select: { id: true, status: true, email: true, role: true },
      });
      if (!existing) throw new AppError("INVITATION_NOT_FOUND");
      assertInvitationPending(existing.status);

      const updated = await tx.workspaceInvitation.update({
        where: { id: existing.id },
        data: { tokenHash, expiresAt, status: "PENDING" },
        select: { id: true, email: true, role: true, expiresAt: true },
      });

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: context.session.user.id,
          action: AUDIT_ACTIONS.MEMBER_INVITATION_RESENT,
          entityType: "workspace_invitation",
          entityId: updated.id,
          metadata: {
            email: updated.email,
            role: updated.role,
            expiresAt: updated.expiresAt.toISOString(),
          },
        },
        { db: tx },
      );
      return updated;
    });

    await sendInviteEmail({
      workspaceId,
      workspaceName: context.workspace.name,
      invitationId: invitation.id,
      email: invitation.email,
      role: invitation.role,
      token,
      inviterName: context.session.user.name,
      expiresAt: invitation.expiresAt,
      idempotencySuffix: `resend-${tokenHash.slice(0, 12)}`,
    });

    return actionOk({
      invitationId: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function revokeInvitation(input: {
  invitationId: string;
}): Promise<ActionResult<RevokeInvitationResult>> {
  try {
    const parsed = revokeInvitationSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("member.manage");
    const workspaceId = context.activeWorkspaceId;
    const db = getPrisma();

    await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);
      const existing = await tx.workspaceInvitation.findFirst({
        where: { id: parsed.data.invitationId, workspaceId },
        select: { id: true, status: true, email: true, role: true },
      });
      if (!existing) throw new AppError("INVITATION_NOT_FOUND");
      assertInvitationPending(existing.status);

      await tx.workspaceInvitation.update({
        where: { id: existing.id },
        data: { status: "REVOKED" },
      });

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: context.session.user.id,
          action: AUDIT_ACTIONS.MEMBER_INVITATION_REVOKED,
          entityType: "workspace_invitation",
          entityId: existing.id,
          metadata: { email: existing.email, role: existing.role },
        },
        { db: tx },
      );
    });

    return actionOk({ invitationId: parsed.data.invitationId, status: "REVOKED" });
  } catch (error) {
    return actionError(error);
  }
}

export async function acceptInvitation(input: {
  token: string;
}): Promise<ActionResult<AcceptInvitationResult>> {
  try {
    const parsed = acceptInvitationSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const session = await requireVerifiedEmail();
    const tokenHash = hashToken(parsed.data.token);
    const db = getPrisma();

    const peek = await db.workspaceInvitation.findUnique({
      where: { tokenHash },
      select: { workspaceId: true },
    });
    if (!peek) throw new AppError("INVITATION_INVALID");

    const now = new Date();
    const outcome = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, peek.workspaceId);
      const invitation = await tx.workspaceInvitation.findUnique({
        where: { tokenHash },
        include: { workspace: { select: { id: true, name: true, deletedAt: true } } },
      });
      if (!invitation) throw new AppError("INVITATION_INVALID");
      if (invitation.workspace.deletedAt) throw new AppError("WORKSPACE_NOT_FOUND");
      if (invitation.status === "REVOKED") throw new AppError("INVITATION_REVOKED");
      if (invitation.status === "ACCEPTED") {
        throw new AppError("INVITATION_INVALID", { message: "Undangan sudah digunakan." });
      }
      if (invitation.status === "EXPIRED" || invitation.expiresAt.getTime() <= now.getTime()) {
        if (invitation.status === "PENDING") {
          await tx.workspaceInvitation.update({
            where: { id: invitation.id },
            data: { status: "EXPIRED" },
          });
        }
        return { expired: true as const };
      }
      if (invitation.email.toLowerCase() !== session.user.email.toLowerCase()) {
        throw new AppError("INVITATION_EMAIL_MISMATCH");
      }

      const existingMember = await tx.workspaceMember.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: invitation.workspaceId,
            userId: session.user.id,
          },
        },
        select: { id: true },
      });
      if (existingMember) throw new AppError("ALREADY_MEMBER");

      const memberCount = await tx.workspaceMember.count({
        where: { workspaceId: invitation.workspaceId },
      });
      if (memberCount >= MAX_WORKSPACE_SEATS) throw new AppError("SEAT_LIMIT_REACHED");

      const member = await tx.workspaceMember.create({
        data: {
          workspaceId: invitation.workspaceId,
          userId: session.user.id,
          role: invitation.role,
        },
        select: { id: true, role: true },
      });
      await tx.workspaceInvitation.update({
        where: { id: invitation.id },
        data: { status: "ACCEPTED", acceptedAt: now },
      });
      await writeAuditLog(
        {
          workspaceId: invitation.workspaceId,
          actorUserId: session.user.id,
          action: AUDIT_ACTIONS.MEMBER_INVITATION_ACCEPTED,
          entityType: "workspace_member",
          entityId: member.id,
          metadata: { invitationId: invitation.id, role: member.role },
        },
        { db: tx },
      );
      return {
        expired: false as const,
        workspaceId: invitation.workspaceId,
        workspaceName: invitation.workspace.name,
        role: invitation.role,
        memberId: member.id,
      };
    });

    if (outcome.expired) throw new AppError("INVITATION_EXPIRED");
    return actionOk({
      workspaceId: outcome.workspaceId,
      workspaceName: outcome.workspaceName,
      role: outcome.role,
      memberId: outcome.memberId,
    });
  } catch (error) {
    return actionError(error);
  }
}

export async function changeMemberRole(input: {
  memberId: string;
  role: WorkspaceRole;
}): Promise<ActionResult<ChangeMemberRoleResult>> {
  try {
    const parsed = changeMemberRoleSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("member.manage");
    const workspaceId = context.activeWorkspaceId;
    const actorRole = context.membership.role;
    const actorMemberId = context.membership.id;
    const requestedRole = parsed.data.role;
    const db = getPrisma();

    const result = await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);
      const target = await tx.workspaceMember.findFirst({
        where: { id: parsed.data.memberId, workspaceId },
        select: { id: true, userId: true, role: true },
      });
      if (!target) throw new AppError("MEMBER_NOT_FOUND");

      const actorIsAdmin = actorRole === "ADMIN";
      const adminAllowed =
        (target.role === "EDITOR" || target.role === "APPROVER") &&
        (requestedRole === "EDITOR" || requestedRole === "APPROVER");

      if (actorIsAdmin && !adminAllowed) {
        throw new AppError("INVALID_ROLE_CHANGE");
      }

      if (target.role === requestedRole) {
        return {
          memberId: target.id,
          userId: target.userId,
          role: target.role,
        } satisfies ChangeMemberRoleResult;
      }

      if (requestedRole === "OWNER") {
        // ADMIN sudah ditolak di atas; hanya OWNER yang bisa transfer kepemilikan.
        if (target.id === actorMemberId) throw new AppError("INVALID_ROLE_CHANGE");
        await tx.workspaceMember.update({
          where: { id: target.id },
          data: { role: "OWNER" },
        });
        await tx.workspaceMember.update({
          where: { id: actorMemberId },
          data: { role: "ADMIN" },
        });
        await writeAuditLog(
          {
            workspaceId,
            actorUserId: context.session.user.id,
            action: AUDIT_ACTIONS.MEMBER_ROLE_CHANGED,
            entityType: "workspace_member",
            entityId: target.id,
            metadata: {
              memberId: target.id,
              userId: target.userId,
              fromRole: target.role,
              toRole: "OWNER",
              transferOwnership: true,
            },
          },
          { db: tx },
        );
        await writeAuditLog(
          {
            workspaceId,
            actorUserId: context.session.user.id,
            action: AUDIT_ACTIONS.MEMBER_ROLE_CHANGED,
            entityType: "workspace_member",
            entityId: actorMemberId,
            metadata: {
              memberId: actorMemberId,
              userId: context.session.user.id,
              fromRole: "OWNER",
              toRole: "ADMIN",
              transferOwnership: true,
            },
          },
          { db: tx },
        );
        return {
          memberId: target.id,
          userId: target.userId,
          role: "OWNER",
        } satisfies ChangeMemberRoleResult;
      }

      if (target.role === "OWNER") {
        const ownerCount = await tx.workspaceMember.count({
          where: { workspaceId, role: "OWNER" },
        });
        if (ownerCount <= 1) throw new AppError("LAST_OWNER_CANNOT_BE_REMOVED");
      }

      const updated = await tx.workspaceMember.update({
        where: { id: target.id },
        data: { role: requestedRole },
        select: { id: true, userId: true, role: true },
      });
      await writeAuditLog(
        {
          workspaceId,
          actorUserId: context.session.user.id,
          action: AUDIT_ACTIONS.MEMBER_ROLE_CHANGED,
          entityType: "workspace_member",
          entityId: updated.id,
          metadata: {
            memberId: updated.id,
            userId: updated.userId,
            fromRole: target.role,
            toRole: requestedRole,
          },
        },
        { db: tx },
      );
      return {
        memberId: updated.id,
        userId: updated.userId,
        role: updated.role,
      } satisfies ChangeMemberRoleResult;
    });

    return actionOk(result);
  } catch (error) {
    return actionError(error);
  }
}

export async function removeMember(input: {
  memberId: string;
}): Promise<ActionResult<RemoveMemberResult>> {
  try {
    const parsed = removeMemberSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("member.manage");
    const workspaceId = context.activeWorkspaceId;
    const actorRole = context.membership.role;
    const db = getPrisma();

    await db.$transaction(async (tx) => {
      await lockWorkspace(tx, workspaceId);
      const target = await tx.workspaceMember.findFirst({
        where: { id: parsed.data.memberId, workspaceId },
        select: { id: true, userId: true, role: true },
      });
      if (!target) throw new AppError("MEMBER_NOT_FOUND");

      if (target.role === "OWNER") {
        throw new AppError("LAST_OWNER_CANNOT_BE_REMOVED", {
          message: "Owner tidak dapat dikeluarkan dari workspace.",
        });
      }
      if (actorRole === "ADMIN" && target.role !== "EDITOR" && target.role !== "APPROVER") {
        throw new AppError("INVALID_ROLE_CHANGE");
      }

      await tx.workspaceMember.delete({ where: { id: target.id } });
      await writeAuditLog(
        {
          workspaceId,
          actorUserId: context.session.user.id,
          action: AUDIT_ACTIONS.MEMBER_REMOVED,
          entityType: "workspace_member",
          entityId: target.id,
          metadata: {
            memberId: target.id,
            userId: target.userId,
            role: target.role,
          },
        },
        { db: tx },
      );
    });

    return actionOk({ memberId: parsed.data.memberId });
  } catch (error) {
    return actionError(error);
  }
}
