import { can, type PageScheduleStatus, type WorkspaceRole } from "@autoposter/core";
import { getPrisma } from "@autoposter/db";

const DAY_MS = 24 * 60 * 60 * 1000;
const PUBLICATION_WINDOW_DAYS = 7;
const FALLBACK_TIMEZONE = "Asia/Jakarta";
const UPCOMING_LIMIT = 5;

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

export interface DashboardScheduleItem {
  id: string;
  contentId: string;
  title: string;
  pageName: string;
  scheduledFor: Date;
  scheduledForLabel: string;
  status: PageScheduleStatus;
}

export interface DashboardPublicationSummary {
  success: number;
  failed: number;
  since: Date;
}

export interface DashboardConnectionStatus {
  metaAccounts: { connected: number; needsReconnect: number };
  pages: { connected: number; needsReconnect: number };
  hasReconnectIssue: boolean;
}

export interface DashboardPendingApprovals {
  pending: number;
}

export interface DashboardOnboardingStep {
  key: "meta" | "page" | "content" | "schedule";
  label: string;
  description: string;
  href: string;
  done: boolean;
}

export interface DashboardOnboardingChecklist {
  steps: DashboardOnboardingStep[];
  completed: number;
  total: number;
}

export async function listUpcomingSchedules(input: {
  workspaceId: string;
  timeZone: string;
  now?: Date;
}): Promise<DashboardScheduleItem[]> {
  const now = input.now ?? new Date();
  const rows = await getPrisma().pageSchedule.findMany({
    where: {
      workspaceId: input.workspaceId,
      status: { in: ["SCHEDULED", "HELD", "PROCESSING"] },
      scheduledFor: { gte: now },
    },
    select: {
      id: true,
      contentId: true,
      scheduledFor: true,
      status: true,
      content: { select: { title: true } },
      page: { select: { name: true } },
    },
    orderBy: { scheduledFor: "asc" },
    take: UPCOMING_LIMIT,
  });
  return rows.map((row) => ({
    id: row.id,
    contentId: row.contentId,
    title: row.content.title,
    pageName: row.page.name,
    scheduledFor: row.scheduledFor,
    scheduledForLabel: formatDateTime(row.scheduledFor, input.timeZone),
    status: row.status,
  }));
}

export async function getPublicationSummary(input: {
  workspaceId: string;
  now?: Date;
}): Promise<DashboardPublicationSummary> {
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - PUBLICATION_WINDOW_DAYS * DAY_MS);
  const groups = await getPrisma().publishAttempt.groupBy({
    by: ["outcome"],
    where: { workspaceId: input.workspaceId, createdAt: { gte: since } },
    _count: { _all: true },
  });
  let success = 0;
  let failed = 0;
  for (const group of groups) {
    const count = group._count._all;
    if (group.outcome === "SUCCESS") success += count;
    if (group.outcome === "PERMANENT_ERROR") failed += count;
  }
  return { success, failed, since };
}

export async function getConnectionStatus(input: {
  workspaceId: string;
}): Promise<DashboardConnectionStatus> {
  const db = getPrisma();
  const [metaConnected, metaNeedsReconnect, pagesConnected, pagesNeedsReconnect] = await Promise.all(
    [
      db.metaAccount.count({
        where: { workspaceId: input.workspaceId, status: "CONNECTED" },
      }),
      db.metaAccount.count({
        where: { workspaceId: input.workspaceId, status: "NEEDS_RECONNECT" },
      }),
      db.facebookPage.count({
        where: { workspaceId: input.workspaceId, status: "CONNECTED" },
      }),
      db.facebookPage.count({
        where: { workspaceId: input.workspaceId, status: "NEEDS_RECONNECT" },
      }),
    ],
  );
  return {
    metaAccounts: { connected: metaConnected, needsReconnect: metaNeedsReconnect },
    pages: { connected: pagesConnected, needsReconnect: pagesNeedsReconnect },
    hasReconnectIssue: metaNeedsReconnect + pagesNeedsReconnect > 0,
  };
}

/** Hanya reviewer (boleh approve/reject) yang mendapat hitungan; lainnya null. */
export async function countPendingApprovals(input: {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}): Promise<number | null> {
  if (!can(input.role, "approval.approve")) return null;
  return getPrisma().content.count({
    where: {
      workspaceId: input.workspaceId,
      status: "PENDING_APPROVAL",
      deletedAt: null,
      // Pengaju tidak dapat memutuskan approval miliknya sendiri.
      OR: [{ authorId: null }, { authorId: { not: input.userId } }],
    },
  });
}

export async function getOnboardingChecklist(input: {
  workspaceId: string;
}): Promise<DashboardOnboardingChecklist> {
  const db = getPrisma();
  const [meta, page, content, schedule] = await Promise.all([
    db.metaAccount.findFirst({
      where: { workspaceId: input.workspaceId },
      select: { id: true },
    }),
    db.facebookPage.findFirst({
      where: { workspaceId: input.workspaceId },
      select: { id: true },
    }),
    db.content.findFirst({
      where: { workspaceId: input.workspaceId, deletedAt: null },
      select: { id: true },
    }),
    db.pageSchedule.findFirst({
      where: { workspaceId: input.workspaceId },
      select: { id: true },
    }),
  ]);
  const steps: DashboardOnboardingStep[] = [
    {
      key: "meta",
      label: "Hubungkan akun Meta",
      description: "Hubungkan akun Facebook untuk mengambil daftar Halaman yang dapat dikelola.",
      href: "/pages",
      done: meta !== null,
    },
    {
      key: "page",
      label: "Pilih Halaman",
      description: "Pilih minimal satu Halaman dengan izin membuat konten.",
      href: "/pages",
      done: page !== null,
    },
    {
      key: "content",
      label: "Buat konten",
      description: "Tulis konten pertama atau buat caption dengan bantuan AI.",
      href: "/content/new",
      done: content !== null,
    },
    {
      key: "schedule",
      label: "Jadwalkan publikasi",
      description: "Atur waktu publikasi ke Halaman Facebook yang sudah terhubung.",
      href: "/content",
      done: schedule !== null,
    },
  ];
  const completed = steps.filter((step) => step.done).length;
  return { steps, completed, total: steps.length };
}

export type PanelResult<T> = { ok: true; data: T } | { ok: false };

/** Ubah promise panel menjadi hasil aman agar error satu panel tidak menjatuhkan halaman. */
export function settleQuery<T>(promise: Promise<T>): Promise<PanelResult<T>> {
  return promise.then(
    (data) => ({ ok: true as const, data }),
    () => ({ ok: false as const }),
  );
}

export interface DashboardQueryContext {
  activeWorkspaceId: string;
  workspace: { timezone: string };
  membership: { role: WorkspaceRole };
  session: { user: { id: string } };
}

export interface DashboardQuerySet {
  upcomingSchedules: Promise<PanelResult<DashboardScheduleItem[]>>;
  publicationSummary: Promise<PanelResult<DashboardPublicationSummary>>;
  connectionStatus: Promise<PanelResult<DashboardConnectionStatus>>;
  pendingApprovals: Promise<PanelResult<DashboardPendingApprovals | null>>;
  onboarding: Promise<PanelResult<DashboardOnboardingChecklist>>;
}

/**
 * Mulai semua query dashboard sekaligus (paralel) sebelum panel di-stream,
 * sehingga tidak ada waterfall antar panel.
 */
export function startDashboardQueries(
  context: DashboardQueryContext,
  options: { now?: Date } = {},
): DashboardQuerySet {
  const now = options.now ?? new Date();
  const workspaceId = context.activeWorkspaceId;
  const pendingApprovals = can(context.membership.role, "approval.approve")
    ? settleQuery(
        countPendingApprovals({
          workspaceId,
          userId: context.session.user.id,
          role: context.membership.role,
        }).then((pending) => ({ pending: pending ?? 0 })),
      )
    : Promise.resolve({ ok: true as const, data: null });
  return {
    upcomingSchedules: settleQuery(
      listUpcomingSchedules({ workspaceId, timeZone: context.workspace.timezone, now }),
    ),
    publicationSummary: settleQuery(getPublicationSummary({ workspaceId, now })),
    connectionStatus: settleQuery(getConnectionStatus({ workspaceId })),
    pendingApprovals,
    onboarding: settleQuery(getOnboardingChecklist({ workspaceId })),
  };
}
