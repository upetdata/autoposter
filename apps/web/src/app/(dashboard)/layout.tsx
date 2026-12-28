import { isAppError } from "@autoposter/core";
import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/shared/app-sidebar";
import { NotificationBell } from "@/components/shared/notification-bell";
import { Topbar } from "@/components/shared/topbar";
import { VerifyEmailBanner } from "@/components/shared/verify-email-banner";
import { DashboardProviders } from "@/lib/query-client";
import { requireWorkspaceMember, type WorkspaceAuthContext } from "@/server/auth/guards";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  let context: WorkspaceAuthContext;
  try {
    context = await requireWorkspaceMember();
  } catch (error) {
    if (
      isAppError(error) &&
      (error.code === "UNAUTHENTICATED" ||
        error.code === "FORBIDDEN" ||
        error.code === "WORKSPACE_NOT_FOUND")
    ) {
      redirect("/login");
    }
    throw error;
  }

  const { session, workspace, membership } = context;

  return (
    <DashboardProviders>
      <div className="flex min-h-screen flex-col bg-muted/20 lg:flex-row">
        <AppSidebar role={membership.role} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar
            workspaceName={workspace.name}
            user={{ name: session.user.name, email: session.user.email }}
            notificationSlot={<NotificationBell />}
          />
          <main className="flex-1 p-4 sm:p-6 lg:p-8">
            {!session.user.emailVerified ? (
              <VerifyEmailBanner email={session.user.email} />
            ) : null}
            {children}
          </main>
        </div>
      </div>
    </DashboardProviders>
  );
}
