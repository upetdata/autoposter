import { z } from "zod";
import { USER_EMAIL_MAX_LENGTH } from "../constants";
import { uuidSchema } from "./common";
import { workspaceRoleSchema } from "./enums";

const inviteEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(USER_EMAIL_MAX_LENGTH, "Email terlalu panjang")
  .pipe(z.email("Email tidak valid"));

/** Role yang bisa diberikan lewat undangan (OWNER hanya via transfer). */
export const invitableRoleSchema = z.enum(["ADMIN", "EDITOR", "APPROVER"]);

export const inviteMemberSchema = z.object({
  email: inviteEmailSchema,
  role: invitableRoleSchema,
});

export const resendInvitationSchema = z.object({
  invitationId: uuidSchema,
});

export const revokeInvitationSchema = z.object({
  invitationId: uuidSchema,
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(16, "Token undangan tidak valid").max(256, "Token undangan tidak valid"),
});

export const changeMemberRoleSchema = z.object({
  memberId: uuidSchema,
  role: workspaceRoleSchema,
});

export const removeMemberSchema = z.object({
  memberId: uuidSchema,
});

export type InvitableRole = z.infer<typeof invitableRoleSchema>;
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;
export type ResendInvitationInput = z.infer<typeof resendInvitationSchema>;
export type RevokeInvitationInput = z.infer<typeof revokeInvitationSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
export type ChangeMemberRoleInput = z.infer<typeof changeMemberRoleSchema>;
export type RemoveMemberInput = z.infer<typeof removeMemberSchema>;
