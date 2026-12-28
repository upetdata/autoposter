"use server";

import { z } from "zod";
import { AppError, actionError, actionOk, uuidSchema, type ActionResult } from "@autoposter/core";
import { requirePermission } from "@/server/auth/rbac";
import {
  markAllNotificationsReadForUser,
  markNotificationReadForUser,
  type MarkNotificationReadResult,
} from "@/server/notifications/service";

const markNotificationReadInputSchema = z.object({
  notificationId: uuidSchema,
});

/**
 * Tandai satu notifikasi sebagai dibaca. Hanya pemilik notifikasi di workspace
 * aktif yang bisa menandainya; pemanggilan ulang idempoten.
 */
export async function markNotificationRead(input: {
  notificationId: string;
}): Promise<ActionResult<MarkNotificationReadResult>> {
  try {
    const parsed = markNotificationReadInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
    }
    const context = await requirePermission("notifications.manage");
    const result = await markNotificationReadForUser({
      workspaceId: context.activeWorkspaceId,
      userId: context.session.user.id,
      notificationId: parsed.data.notificationId,
    });
    return actionOk(result);
  } catch (error) {
    return actionError(error);
  }
}

/** Tandai semua notifikasi belum dibaca milik user di workspace aktif. Idempoten. */
export async function markAllNotificationsRead(): Promise<ActionResult<{ updated: number }>> {
  try {
    const context = await requirePermission("notifications.manage");
    const result = await markAllNotificationsReadForUser({
      workspaceId: context.activeWorkspaceId,
      userId: context.session.user.id,
    });
    return actionOk(result);
  } catch (error) {
    return actionError(error);
  }
}
