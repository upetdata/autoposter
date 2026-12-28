import { uuidSchema } from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import {
  ACTIVE_META_ACCOUNT_STATUSES,
  ACTIVE_PAGE_STATUSES,
  type FacebookPageView,
  type MetaAccountView,
  type PagePickerData,
  type PagesOverview,
} from "@/features/pages/pages-utils";
import { getPageCandidates } from "@/server/meta/page-candidates";

const FALLBACK_TIMEZONE = "Asia/Jakarta";

function formatDateTime(date: Date, timeZone: string): string {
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
      timeZone: FALLBACK_TIMEZONE,
    }).format(date);
  }
}

function parseTasks(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((task): task is string => typeof task === "string");
}

export async function getPagesOverview(input: {
  workspaceId: string;
  timeZone: string;
}): Promise<PagesOverview> {
  const db = getPrisma();
  const [accounts, pages, scheduleCounts] = await Promise.all([
    db.metaAccount.findMany({
      where: { workspaceId: input.workspaceId },
      select: { id: true, fbUserId: true, fbUserName: true, status: true },
      orderBy: { createdAt: "asc" },
    }),
    db.facebookPage.findMany({
      where: { workspaceId: input.workspaceId },
      select: {
        id: true,
        metaAccountId: true,
        fbPageId: true,
        name: true,
        pictureUrl: true,
        tasks: true,
        status: true,
        lastSyncedAt: true,
      },
      orderBy: { connectedAt: "asc" },
    }),
    db.pageSchedule.groupBy({
      by: ["pageId"],
      where: {
        workspaceId: input.workspaceId,
        status: { in: ["SCHEDULED", "HELD", "PROCESSING"] },
      },
      _count: { _all: true },
    }),
  ]);

  const scheduleCountByPageId = new Map(
    scheduleCounts.map((row) => [row.pageId, row._count._all]),
  );
  const pagesByAccountId = new Map<string, FacebookPageView[]>();
  for (const page of pages) {
    const view: FacebookPageView = {
      id: page.id,
      fbPageId: page.fbPageId,
      name: page.name,
      pictureUrl: page.pictureUrl,
      tasks: parseTasks(page.tasks),
      status: page.status,
      lastSyncedAtLabel: page.lastSyncedAt
        ? formatDateTime(page.lastSyncedAt, input.timeZone)
        : null,
      activeScheduleCount: scheduleCountByPageId.get(page.id) ?? 0,
    };
    const list = pagesByAccountId.get(page.metaAccountId) ?? [];
    list.push(view);
    pagesByAccountId.set(page.metaAccountId, list);
  }

  const accountViews: MetaAccountView[] = accounts.map((account) => ({
    id: account.id,
    fbUserId: account.fbUserId,
    fbUserName: account.fbUserName,
    status: account.status,
    pages: pagesByAccountId.get(account.id) ?? [],
  }));

  return {
    accounts: accountViews,
    activeMetaAccountCount: accounts.filter((account) =>
      ACTIVE_META_ACCOUNT_STATUSES.includes(account.status),
    ).length,
    activePageCount: pages.filter((page) => ACTIVE_PAGE_STATUSES.includes(page.status)).length,
  };
}

export async function getPagePicker(input: {
  workspaceId: string;
  metaAccountId: string;
}): Promise<PagePickerData | null> {
  const parsedId = uuidSchema.safeParse(input.metaAccountId);
  if (!parsedId.success) return null;

  const db = getPrisma();
  const account = await db.metaAccount.findFirst({
    where: { id: parsedId.data, workspaceId: input.workspaceId },
    select: { id: true, fbUserName: true, status: true },
  });
  if (!account || !ACTIVE_META_ACCOUNT_STATUSES.includes(account.status)) return null;

  const [candidates, activePages] = await Promise.all([
    getPageCandidates(input.workspaceId, account.id),
    db.facebookPage.findMany({
      where: {
        workspaceId: input.workspaceId,
        status: { in: [...ACTIVE_PAGE_STATUSES] },
      },
      select: { fbPageId: true },
    }),
  ]);

  const activeFbPageIds = activePages.map((page) => page.fbPageId);
  if (!candidates) {
    return {
      metaAccountId: account.id,
      fbUserName: account.fbUserName,
      candidates: [],
      activePageCount: activeFbPageIds.length,
      activeFbPageIds,
      expired: true,
    };
  }

  return {
    metaAccountId: account.id,
    fbUserName: account.fbUserName,
    candidates: candidates.map((page) => ({
      fbPageId: page.fbPageId,
      name: page.name,
      pictureUrl: page.pictureUrl,
      tasks: [...page.tasks],
      canCreateContent: page.canCreateContent,
    })),
    activePageCount: activeFbPageIds.length,
    activeFbPageIds,
    expired: false,
  };
}
