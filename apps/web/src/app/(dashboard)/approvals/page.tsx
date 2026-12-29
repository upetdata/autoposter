import { can } from "@autoposter/core";
import { ApprovalsClient } from "@/features/approvals/approvals-client";
import { requirePermission } from "@/server/auth/rbac";
import {
  listApprovalHistory,
  listOwnSubmissions,
  listPendingApprovals,
} from "@/server/queries/approvals";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  const context = await requirePermission("content.view");
  const role = context.membership.role;
  const workspaceId = context.activeWorkspaceId;
  const timeZone = context.workspace.timezone;
  const currentUserId = context.session.user.id;

  if (!can(role, "approval.view")) {
    const submissions = await listOwnSubmissions({
      workspaceId,
      userId: currentUserId,
      timeZone,
    });
    return (
      <ApprovalsClient
        key={submissions
          .map((item) => `${item.contentId}:${item.status}:${item.decision ?? "-"}`)
          .join("|")}
        mode="submitter"
        currentUserId={currentUserId}
        canApprove={false}
        canReject={false}
        initialPending={[]}
        initialHistory={{ items: [], nextCursor: null }}
        initialSubmissions={submissions}
      />
    );
  }

  const [pending, history] = await Promise.all([
    listPendingApprovals({ workspaceId, timeZone }),
    listApprovalHistory({ workspaceId, timeZone }),
  ]);

  return (
    <ApprovalsClient
      key={`${pending.map((item) => item.contentId).join(",")}|${history.items[0]?.id ?? "none"}`}
      mode="reviewer"
      currentUserId={currentUserId}
      canApprove={can(role, "approval.approve")}
      canReject={can(role, "approval.reject")}
      initialPending={pending}
      initialHistory={history}
      initialSubmissions={[]}
    />
  );
}
