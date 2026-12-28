import { can, type PermissionAction, type WorkspaceRole } from "@autoposter/core";

export type DashboardNavIcon =
  | "dashboard"
  | "content"
  | "calendar"
  | "pages"
  | "approvals"
  | "team"
  | "notifications"
  | "settings";

export interface DashboardNavItem {
  key: string;
  href: string;
  label: string;
  icon: DashboardNavIcon;
  permission: PermissionAction;
}

export const DASHBOARD_NAV_ITEMS: readonly DashboardNavItem[] = [
  {
    key: "dashboard",
    href: "/dashboard",
    label: "Dashboard",
    icon: "dashboard",
    permission: "dashboard.view",
  },
  {
    key: "content",
    href: "/content",
    label: "Konten",
    icon: "content",
    permission: "content.view",
  },
  {
    key: "calendar",
    href: "/calendar",
    label: "Kalender",
    icon: "calendar",
    permission: "calendar.view",
  },
  {
    key: "pages",
    href: "/pages",
    label: "Halaman",
    icon: "pages",
    permission: "pages.view",
  },
  {
    key: "approvals",
    href: "/approvals",
    label: "Persetujuan",
    icon: "approvals",
    permission: "approval.view",
  },
  {
    key: "team",
    href: "/team",
    label: "Tim",
    icon: "team",
    permission: "team.view",
  },
  {
    key: "notifications",
    href: "/notifications",
    label: "Notifikasi",
    icon: "notifications",
    permission: "notifications.view",
  },
  {
    key: "settings",
    href: "/settings",
    label: "Pengaturan",
    icon: "settings",
    permission: "profile.update",
  },
];

/** Menu sidebar yang terlihat sesuai izin peran (sumber izin: PERMISSION_MATRIX). */
export function visibleNavItems(role: WorkspaceRole): DashboardNavItem[] {
  return DASHBOARD_NAV_ITEMS.filter((item) => can(role, item.permission));
}
