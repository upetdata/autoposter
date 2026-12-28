import { can, localDateInTimeZone } from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import { SettingsClient } from "@/features/settings/settings-client";
import { resolvePreferenceFlags } from "@/server/notifications/recipients";
import { requirePermission } from "@/server/auth/rbac";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const context = await requirePermission("profile.update");
  const db = getPrisma();
  const workspaceId = context.activeWorkspaceId;
  const userId = context.session.user.id;
  const timeZone = context.workspace.timezone;
  const quotaDate = new Date(`${localDateInTimeZone(new Date(), timeZone)}T00:00:00.000Z`);

  const [user, metaAccounts, pages, members, aiToday] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { name: true, email: true, timezone: true, notificationPreference: true },
    }),
    db.metaAccount.count({
      where: { workspaceId, status: { in: ["CONNECTED", "NEEDS_RECONNECT"] } },
    }),
    db.facebookPage.count({
      where: { workspaceId, status: { in: ["CONNECTED", "NEEDS_RECONNECT"] } },
    }),
    db.workspaceMember.count({ where: { workspaceId } }),
    db.aiGeneration.count({
      where: { workspaceId, quotaDate, status: "SUCCESS" },
    }),
  ]);

  const emailFlags = resolvePreferenceFlags(user.notificationPreference);

  return (
    <SettingsClient
      user={{ name: user.name, email: user.email, timezone: user.timezone }}
      preferences={{
        ...emailFlags,
        dailyDigest: user.notificationPreference?.dailyDigest ?? false,
      }}
      workspace={{
        name: context.workspace.name,
        timezone: timeZone,
        approvalRequired: context.workspace.approvalRequired,
      }}
      canManageWorkspace={can(context.membership.role, "workspace.settings.update")}
      quotas={{ metaAccounts, pages, members, aiToday }}
    />
  );
}
