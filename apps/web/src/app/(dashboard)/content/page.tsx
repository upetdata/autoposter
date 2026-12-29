import { can } from "@autoposter/core";
import { ContentListClient } from "@/features/content/content-list-client";
import { requirePermission } from "@/server/auth/rbac";
import { listContentFilterPages, listContentForWorkspace } from "@/server/queries/content";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function firstParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export default async function ContentPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const context = await requirePermission("content.view");
  const params = await searchParams;
  const filters = {
    status: firstParam(params.status),
    kind: firstParam(params.kind),
    pageId: firstParam(params.pageId),
  };
  const workspaceId = context.activeWorkspaceId;

  const [result, pages] = await Promise.all([
    listContentForWorkspace({
      workspaceId,
      timeZone: context.workspace.timezone,
      status: filters.status || null,
      kind: filters.kind || null,
      pageId: filters.pageId || null,
    }),
    listContentFilterPages(workspaceId),
  ]);

  return (
    <ContentListClient
      key={`${filters.status}|${filters.kind}|${filters.pageId}`}
      initialItems={result.items}
      initialCursor={result.nextCursor}
      pages={pages}
      filters={filters}
      canCreate={can(context.membership.role, "content.create")}
    />
  );
}
