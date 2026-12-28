import { NotificationCenter } from "@/features/notifications/notification-center";
import { toNotificationPageView } from "@/features/notifications/notification-utils";
import { requirePermission } from "@/server/auth/rbac";
import { listNotificationsForUser } from "@/server/notifications/service";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const context = await requirePermission("notifications.view");
  const initial = await listNotificationsForUser({
    workspaceId: context.activeWorkspaceId,
    userId: context.session.user.id,
    limit: 20,
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Notifikasi</h1>
        <p className="text-sm text-muted-foreground">
          Pembaruan publikasi, approval, dan pengingat untuk akunmu.
        </p>
      </header>
      <NotificationCenter initialAll={toNotificationPageView(initial)} />
    </div>
  );
}
