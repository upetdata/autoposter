import { can, type WorkspaceRole } from "@autoposter/core";

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  EDITOR: "Editor",
  APPROVER: "Approver",
};

export const INVITABLE_ROLES = ["ADMIN", "EDITOR", "APPROVER"] as const;

export interface TeamActor {
  userId: string;
  role: WorkspaceRole;
}

export interface TeamMemberSummary {
  id: string;
  userId: string;
  role: WorkspaceRole;
}

export interface TeamMemberView extends TeamMemberSummary {
  name: string;
  email: string;
  joinedAtLabel: string;
}

export interface PendingInvitationView {
  id: string;
  email: string;
  role: WorkspaceRole;
  expiresAtLabel: string;
  expired: boolean;
}

export function canChangeMemberRole(actor: TeamActor, target: TeamMemberSummary): boolean {
  if (!can(actor.role, "member.manage")) return false;
  if (actor.userId === target.userId) return false;
  if (actor.role === "ADMIN") {
    return target.role === "EDITOR" || target.role === "APPROVER";
  }
  return true;
}

/** Pilihan peran yang boleh diberikan aktor ke target di UI (aturan sama dengan server). */
export function roleOptions(
  actor: TeamActor,
  target: TeamMemberSummary,
): WorkspaceRole[] {
  if (!canChangeMemberRole(actor, target)) return [];
  if (actor.role === "ADMIN") return ["EDITOR", "APPROVER"];
  return target.role === "OWNER"
    ? ["OWNER", "ADMIN", "EDITOR", "APPROVER"]
    : ["ADMIN", "EDITOR", "APPROVER", "OWNER"];
}

export function canRemoveMember(actor: TeamActor, target: TeamMemberSummary): boolean {
  if (!can(actor.role, "member.manage")) return false;
  if (actor.userId === target.userId) return false;
  if (target.role === "OWNER") return false;
  if (actor.role === "ADMIN") {
    return target.role === "EDITOR" || target.role === "APPROVER";
  }
  return true;
}

export type InvitationViewState =
  | "invalid"
  | "revoked"
  | "accepted"
  | "expired"
  | "email_mismatch"
  | "email_unverified"
  | "ready";

export interface InvitationStateInput {
  status: "PENDING" | "ACCEPTED" | "EXPIRED" | "REVOKED";
  email: string;
  expiresAt: Date | string;
  workspaceDeletedAt?: Date | string | null;
}

export function resolveInvitationState(
  invitation: InvitationStateInput | null,
  sessionUser: { email: string; emailVerified: boolean } | null,
  now: Date = new Date(),
): InvitationViewState {
  if (!invitation || invitation.workspaceDeletedAt) return "invalid";
  if (invitation.status === "REVOKED") return "revoked";
  if (invitation.status === "ACCEPTED") return "accepted";
  const expiresAt =
    invitation.expiresAt instanceof Date
      ? invitation.expiresAt
      : new Date(invitation.expiresAt);
  if (
    invitation.status === "EXPIRED" ||
    Number.isNaN(expiresAt.getTime()) ||
    expiresAt.getTime() <= now.getTime()
  ) {
    return "expired";
  }
  if (!sessionUser) return "invalid";
  if (invitation.email.toLowerCase() !== sessionUser.email.toLowerCase()) {
    return "email_mismatch";
  }
  if (!sessionUser.emailVerified) return "email_unverified";
  return "ready";
}
