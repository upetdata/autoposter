import type { WorkspaceRole } from "./schemas/enums";

export const PERMISSION_ACTIONS = [
  "dashboard.view",
  "content.view",
  "content.create",
  "content.update",
  "content.delete",
  "content.submit",
  "approval.view",
  "approval.approve",
  "approval.reject",
  "calendar.view",
  "schedule.create",
  "schedule.update",
  "schedule.cancel",
  "schedule.retry",
  "reminder.manage",
  "ai.generate",
  "pages.view",
  "meta.manage",
  "team.view",
  "member.manage",
  "workspace.settings.update",
  "notifications.view",
  "notifications.manage",
  "profile.update",
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

const MEMBER_ACTIONS: readonly PermissionAction[] = [
  "dashboard.view",
  "content.view",
  "calendar.view",
  "pages.view",
  "team.view",
  "notifications.view",
  "notifications.manage",
  "profile.update",
];

const EDITOR_ACTIONS: readonly PermissionAction[] = [
  ...MEMBER_ACTIONS,
  "content.create",
  "content.update",
  "content.delete",
  "content.submit",
  "schedule.create",
  "schedule.update",
  "schedule.cancel",
  "schedule.retry",
  "reminder.manage",
  "ai.generate",
];

export const PERMISSION_MATRIX: Record<WorkspaceRole, readonly PermissionAction[]> = {
  OWNER: PERMISSION_ACTIONS,
  ADMIN: PERMISSION_ACTIONS,
  EDITOR: EDITOR_ACTIONS,
  APPROVER: [
    ...MEMBER_ACTIONS,
    "approval.view",
    "approval.approve",
    "approval.reject",
  ],
};

/** Cek izin murni berdasarkan peran workspace. Peran tidak dikenal ditolak. */
export function can(role: WorkspaceRole, action: PermissionAction): boolean {
  return PERMISSION_MATRIX[role]?.includes(action) ?? false;
}
