import { z } from "zod";

export const workspaceRoleSchema = z.enum(["OWNER", "ADMIN", "EDITOR", "APPROVER"]);
export const invitationStatusSchema = z.enum(["PENDING", "ACCEPTED", "EXPIRED", "REVOKED"]);
export const metaAccountStatusSchema = z.enum(["CONNECTED", "NEEDS_RECONNECT", "REVOKED"]);
export const facebookPageStatusSchema = z.enum(["CONNECTED", "NEEDS_RECONNECT", "DISABLED"]);
export const contentKindSchema = z.enum(["PAGE_POST", "PROFILE_POST"]);
export const contentToneSchema = z.enum(["CASUAL", "FORMAL", "PROMO"]);
export const contentStatusSchema = z.enum([
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "SCHEDULED",
  "PROCESSING",
  "PUBLISHED",
  "PARTIALLY_PUBLISHED",
  "FAILED",
  "CANCELLED",
]);
export const mediaKindSchema = z.enum(["IMAGE", "VIDEO"]);
export const mediaStatusSchema = z.enum(["UPLOADING", "READY", "FAILED", "PENDING_DELETE"]);
export const contentChangeSourceSchema = z.enum(["USER", "AI", "SYSTEM"]);
export const approvalDecisionSchema = z.enum(["APPROVED", "REJECTED"]);
export const aiGenerationStatusSchema = z.enum(["SUCCESS", "FAILED"]);
export const reminderChannelSchema = z.enum(["IN_APP", "EMAIL", "BOTH"]);
export const profileReminderStatusSchema = z.enum(["SCHEDULED", "REMINDED", "POSTED", "CANCELLED"]);
export const pageScheduleStatusSchema = z.enum([
  "SCHEDULED",
  "HELD",
  "PROCESSING",
  "PUBLISHED",
  "FAILED",
  "CANCELLED",
]);
export const publishTriggerSchema = z.enum(["AUTO", "RETRY", "MANUAL"]);
export const publishOutcomeSchema = z.enum([
  "SUCCESS",
  "RETRYABLE_ERROR",
  "PERMANENT_ERROR",
  "UNCERTAIN",
]);
export const notificationTypeSchema = z.enum([
  "PUBLISH_SUCCESS",
  "PUBLISH_FAILED",
  "NEEDS_RECONNECT",
  "APPROVAL_REQUESTED",
  "APPROVAL_DECIDED",
  "WORKSPACE_INVITE",
  "PROFILE_REMINDER",
]);

export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;
export type InvitationStatus = z.infer<typeof invitationStatusSchema>;
export type MetaAccountStatus = z.infer<typeof metaAccountStatusSchema>;
export type FacebookPageStatus = z.infer<typeof facebookPageStatusSchema>;
export type ContentKind = z.infer<typeof contentKindSchema>;
export type ContentTone = z.infer<typeof contentToneSchema>;
export type ContentStatus = z.infer<typeof contentStatusSchema>;
export type MediaKind = z.infer<typeof mediaKindSchema>;
export type MediaStatus = z.infer<typeof mediaStatusSchema>;
export type ContentChangeSource = z.infer<typeof contentChangeSourceSchema>;
export type ApprovalDecision = z.infer<typeof approvalDecisionSchema>;
export type AiGenerationStatus = z.infer<typeof aiGenerationStatusSchema>;
export type ReminderChannel = z.infer<typeof reminderChannelSchema>;
export type ProfileReminderStatus = z.infer<typeof profileReminderStatusSchema>;
export type PageScheduleStatus = z.infer<typeof pageScheduleStatusSchema>;
export type PublishTrigger = z.infer<typeof publishTriggerSchema>;
export type PublishOutcome = z.infer<typeof publishOutcomeSchema>;
export type NotificationType = z.infer<typeof notificationTypeSchema>;
