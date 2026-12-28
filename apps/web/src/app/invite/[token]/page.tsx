import { hashToken } from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import { redirect } from "next/navigation";
import { InviteCard } from "@/features/team/invite-card";
import { resolveInvitationState } from "@/features/team/team-utils";
import { getSession } from "@/server/auth/guards";

export const dynamic = "force-dynamic";

function formatDate(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Jakarta",
    }).format(date);
  }
}

export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const invitePath = `/invite/${encodeURIComponent(token)}`;
  const session = await getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(invitePath)}`);

  const db = getPrisma();
  const invitation =
    token.length > 0 && token.length <= 512
      ? await db.workspaceInvitation.findUnique({
          where: { tokenHash: hashToken(token) },
          include: {
            workspace: { select: { name: true, timezone: true, deletedAt: true } },
            invitedBy: { select: { name: true } },
          },
        })
      : null;

  const state = resolveInvitationState(
    invitation
      ? {
          status: invitation.status,
          email: invitation.email,
          expiresAt: invitation.expiresAt,
          workspaceDeletedAt: invitation.workspace.deletedAt,
        }
      : null,
    { email: session.user.email, emailVerified: session.user.emailVerified },
  );

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-border bg-background p-6 shadow-sm sm:p-8">
        <InviteCard
          token={token}
          state={state}
          workspaceName={
            invitation && !invitation.workspace.deletedAt ? invitation.workspace.name : null
          }
          inviterName={invitation?.invitedBy?.name ?? null}
          role={invitation?.role ?? null}
          invitedEmail={invitation?.email ?? null}
          sessionEmail={session.user.email}
          expiresAtLabel={
            invitation ? formatDate(invitation.expiresAt, invitation.workspace.timezone) : null
          }
          loginHref={`/login?next=${encodeURIComponent(invitePath)}`}
        />
      </div>
    </main>
  );
}
