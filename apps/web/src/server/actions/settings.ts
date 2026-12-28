"use server";

import {
  AppError,
  actionError,
  actionOk,
  updateNotificationPreferencesSchema,
  updateProfileSchema,
  updateWorkspaceSettingsSchema,
  type ActionResult,
  type UpdateNotificationPreferencesInput,
  type UpdateProfileInput,
  type UpdateWorkspaceSettingsInput,
} from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { requirePermission } from "@/server/auth/rbac";
import { isEligibleReviewer } from "@/server/notifications/recipients";

export interface ProfileSettingsResult {
  name: string;
  timezone: string;
}

export interface WorkspaceSettingsResult {
  id: string;
  name: string;
  timezone: string;
  approvalRequired: boolean;
}

export async function updateProfile(
  input: UpdateProfileInput,
): Promise<ActionResult<ProfileSettingsResult>> {
  try {
    const parsed = updateProfileSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("profile.update");
    const updated = await getPrisma().user.update({
      where: { id: context.session.user.id },
      data: { name: parsed.data.name, timezone: parsed.data.timezone },
      select: { name: true, timezone: true },
    });
    return actionOk(updated);
  } catch (error) {
    return actionError(error);
  }
}

export async function updateNotificationPreferences(
  input: UpdateNotificationPreferencesInput,
): Promise<ActionResult<UpdateNotificationPreferencesInput>> {
  try {
    const parsed = updateNotificationPreferencesSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("profile.update");
    const userId = context.session.user.id;
    const data = parsed.data;
    const saved = await getPrisma().notificationPreference.upsert({
      where: { userId },
      update: data,
      create: { userId, ...data },
      select: {
        emailOnPublishFailed: true,
        emailOnReconnect: true,
        emailOnApproval: true,
        emailOnInvite: true,
        emailOnProfileReminder: true,
        dailyDigest: true,
      },
    });
    return actionOk(saved);
  } catch (error) {
    return actionError(error);
  }
}

export async function updateWorkspaceSettings(
  input: UpdateWorkspaceSettingsInput,
): Promise<ActionResult<WorkspaceSettingsResult>> {
  try {
    const parsed = updateWorkspaceSettingsSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("workspace.settings.update");
    const workspaceId = context.activeWorkspaceId;
    const { name, timezone, approvalRequired } = parsed.data;

    const updated = await getPrisma().$transaction(async (tx) => {
      const workspace = await tx.workspace.findUnique({
        where: { id: workspaceId },
        select: { name: true, timezone: true, approvalRequired: true, deletedAt: true },
      });
      if (!workspace || workspace.deletedAt) throw new AppError("WORKSPACE_NOT_FOUND");

      // Aturan reviewer hanya dicek saat transisi OFF -> ON; perubahan lain tidak mengganggu.
      if (approvalRequired && !workspace.approvalRequired) {
        const members = await tx.workspaceMember.findMany({
          where: { workspaceId },
          select: { role: true },
        });
        const hasReviewer = members.some((member) => isEligibleReviewer(member.role));
        if (members.length < 2 || !hasReviewer) {
          throw new AppError("APPROVAL_NEEDS_TWO_MEMBERS");
        }
      }

      const result = await tx.workspace.update({
        where: { id: workspaceId },
        data: { name, timezone, approvalRequired },
        select: { id: true, name: true, timezone: true, approvalRequired: true },
      });

      await writeAuditLog(
        {
          workspaceId,
          actorUserId: context.session.user.id,
          action: AUDIT_ACTIONS.WORKSPACE_SETTINGS_UPDATED,
          entityType: "workspace",
          entityId: workspaceId,
          metadata: {
            name: { from: workspace.name, to: result.name },
            timezone: { from: workspace.timezone, to: result.timezone },
            approvalRequired: { from: workspace.approvalRequired, to: result.approvalRequired },
          },
        },
        { db: tx },
      );

      return result;
    });

    return actionOk(updated);
  } catch (error) {
    return actionError(error);
  }
}
