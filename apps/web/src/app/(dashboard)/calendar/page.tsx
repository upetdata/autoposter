import { can } from "@autoposter/core";
import { CalendarPageClient } from "@/features/calendar/calendar-page-client";
import { requirePermission } from "@/server/auth/rbac";
import { listContentFilterPages } from "@/server/queries/content";

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const context = await requirePermission("calendar.view");
  const pages = await listContentFilterPages(context.activeWorkspaceId);

  return (
    <CalendarPageClient
      timezone={context.workspace.timezone}
      pages={pages}
      canCreate={can(context.membership.role, "content.create")}
    />
  );
}
