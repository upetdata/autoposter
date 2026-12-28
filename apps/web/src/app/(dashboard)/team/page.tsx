import { getPrisma } from "@autoposter/db";
import { TeamClient } from "@/features/team/team-client";
import type { PendingInvitationView, TeamMemberView } from "@/features/team/team-utils";
import { requirePermission } from "@/server/auth/rbac";

export const dynamic = "force-dynamic";

function formatDate(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(
      date,
    );
  }
}

export default async function TeamPage() {
  const context = await requirePermission("team.view");
  const db = getPrisma();
  const workspaceId = context.activeWorkspaceId;
  const now = new Date();

  const [members, invitations] = await Promise.all([
    db.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.workspaceInvitation.findMany({
      where: { workspaceId, status: "PENDING" },
      select: { id: true, email: true, role: true, expiresAt: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const timeZone = context.workspace.timezone;
  const memberViews: TeamMemberView[] = members.map((member) => ({
    id: member.id,
    userId: member.userId,
    name: member.user.name,
    email: member.user.email,
    role: member.role,
    joinedAtLabel: formatDate(member.createdAt, timeZone),
  }));
  const invitationViews: PendingInvitationView[] = invitations.map((invitation) => ({
    id: invitation.id,
    email: invitation.email,
    role: invitation.role,
    expiresAtLabel: formatDate(invitation.expiresAt, timeZone),
    expired: invitation.expiresAt.getTime() <= now.getTime(),
  }));

  return (
    <TeamClient
      workspaceName={context.workspace.name}
      actor={{ userId: context.session.user.id, role: context.membership.role }}
      members={memberViews}
      invitations={invitationViews}
    />
  );
}
