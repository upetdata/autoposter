import { Suspense } from "react";
import { can } from "@autoposter/core";
import {
  ConnectionStatusPanel,
  DashboardPanelSkeleton,
  OnboardingChecklistPanel,
  PendingApprovalsPanel,
  PublicationSummaryPanel,
  UpcomingSchedulesPanel,
} from "@/features/dashboard/dashboard-panels";
import { requireWorkspaceMember } from "@/server/auth/guards";
import { startDashboardQueries } from "@/server/queries/dashboard";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const context = await requireWorkspaceMember();
  const queries = startDashboardQueries(context);
  const canReview = can(context.membership.role, "approval.approve");

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Ringkasan aktivitas workspace {context.workspace.name}.
        </p>
      </header>

      <div className="grid gap-4 lg:grid-cols-2">
        <Suspense fallback={<DashboardPanelSkeleton title="Jadwal terdekat" />}>
          <UpcomingSchedulesPanel promise={queries.upcomingSchedules} />
        </Suspense>
        <Suspense fallback={<DashboardPanelSkeleton title="Ringkasan publikasi" />}>
          <PublicationSummaryPanel promise={queries.publicationSummary} />
        </Suspense>
        <Suspense fallback={<DashboardPanelSkeleton title="Status koneksi" />}>
          <ConnectionStatusPanel promise={queries.connectionStatus} />
        </Suspense>
        {canReview ? (
          <Suspense fallback={<DashboardPanelSkeleton title="Approval tertunda" />}>
            <PendingApprovalsPanel promise={queries.pendingApprovals} />
          </Suspense>
        ) : null}
        <div className="lg:col-span-2">
          <Suspense fallback={<DashboardPanelSkeleton title="Checklist onboarding" />}>
            <OnboardingChecklistPanel promise={queries.onboarding} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
