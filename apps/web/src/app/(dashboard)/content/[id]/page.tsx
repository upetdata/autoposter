import { notFound } from "next/navigation";
import { AppError, can } from "@autoposter/core";
import { ContentEditor } from "@/features/content/content-editor";
import { requirePermission } from "@/server/auth/rbac";
import { getContentDetail } from "@/server/queries/content-detail";
import { getPagesOverview } from "@/server/queries/pages";

export const dynamic = "force-dynamic";

export default async function ContentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const context = await requirePermission("content.view");
  const { id } = await params;

  let content;
  try {
    content = await getContentDetail({
      workspaceId: context.activeWorkspaceId,
      contentId: id,
      timeZone: context.workspace.timezone,
    });
  } catch (error) {
    if (error instanceof AppError && error.code === "CONTENT_NOT_FOUND") {
      notFound();
    }
    throw error;
  }

  const role = context.membership.role;
  const scheduleKey = content.schedules.map((schedule) => schedule.status).join(",");
  const pagesOverview = await getPagesOverview({
    workspaceId: context.activeWorkspaceId,
    timeZone: context.workspace.timezone,
  });
  const schedulePages = pagesOverview.accounts.flatMap((account) =>
    account.pages.map((page) => ({
      id: page.id,
      name: page.name,
      status: page.status,
    })),
  );

  return (
    <ContentEditor
      key={`${content.id}:${content.version}:${content.status}:${scheduleKey}`}
      content={content}
      canUpdate={can(role, "content.update")}
      canDelete={can(role, "content.delete")}
      canSubmitApproval={can(role, "content.submit")}
      canSchedule={can(role, "schedule.create")}
      canManageReminder={can(role, "reminder.manage")}
      schedulePages={schedulePages}
      timezone={context.workspace.timezone}
    />
  );
}
