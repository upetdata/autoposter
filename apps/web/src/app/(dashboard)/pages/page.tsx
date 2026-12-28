import { can } from "@autoposter/core";
import { PagesClient } from "@/features/pages/pages-client";
import { resolvePagesBanner } from "@/features/pages/pages-utils";
import { requirePermission } from "@/server/auth/rbac";
import { getPagePicker, getPagesOverview } from "@/server/queries/pages";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export default async function PagesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const context = await requirePermission("pages.view");
  const params = await searchParams;
  const connect = firstParam(params.connect);
  const error = firstParam(params.error);
  const reason = firstParam(params.reason);
  const accountId = firstParam(params.account);

  const workspaceId = context.activeWorkspaceId;
  const pickerPromise =
    connect === "1" && accountId
      ? getPagePicker({ workspaceId, metaAccountId: accountId })
      : Promise.resolve(null);

  const [overview, picker] = await Promise.all([
    getPagesOverview({ workspaceId, timeZone: context.workspace.timezone }),
    pickerPromise,
  ]);

  let banner = resolvePagesBanner({ connect, error, reason });
  if (connect === "1" && !picker) {
    banner = {
      tone: "error",
      message: "Akun Meta untuk pemilihan Halaman tidak ditemukan atau sudah dicabut.",
    };
  }

  return (
    <PagesClient
      overview={overview}
      canManage={can(context.membership.role, "meta.manage")}
      emailVerified={context.session.user.emailVerified}
      workspaceId={workspaceId}
      picker={picker}
      banner={banner}
    />
  );
}
