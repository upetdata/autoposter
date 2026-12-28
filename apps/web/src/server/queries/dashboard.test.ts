import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import {
  countPendingApprovals,
  getConnectionStatus,
  getOnboardingChecklist,
  getPublicationSummary,
  listUpcomingSchedules,
  settleQuery,
  startDashboardQueries,
  type DashboardQueryContext,
} from "./dashboard";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeDb("query dashboard T-27 (Postgres nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  afterAll(async () => {
    if (createdUserIds.length === 0 && createdWorkspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  async function createWorkspace(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: `Owner ${label}`,
        email: `dash-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    createdUserIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `Dashboard ${label}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    createdWorkspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  async function createMetaPage(db: Db, workspaceId: string) {
    const suffix = randomUUID().slice(0, 8);
    const meta = await db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId,
        metaAccountId: meta.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Dashboard",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
    return { meta, page };
  }

  it("listUpcomingSchedules: 5 terdekat terurut, hanya non-terminal mendatang", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Upcoming");
    const { page } = await createMetaPage(db, workspace.id);
    const now = new Date("2026-12-28T10:00:00.000Z");

    const expectedIds: string[] = [];
    for (let i = 1; i <= 6; i++) {
      const content = await db.content.create({
        data: {
          workspaceId: workspace.id,
          authorId: owner.id,
          kind: "PAGE_POST",
          title: `Konten ${i}`,
        },
      });
      const schedule = await db.pageSchedule.create({
        data: {
          workspaceId: workspace.id,
          contentId: content.id,
          pageId: page.id,
          scheduledFor: new Date(now.getTime() + i * 60 * 60 * 1000),
          status: "SCHEDULED",
        },
      });
      if (i <= 5) expectedIds.push(schedule.id);
    }
    const pastContent = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Lampau" },
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: pastContent.id,
        pageId: page.id,
        scheduledFor: new Date(now.getTime() - 60 * 60 * 1000),
        status: "SCHEDULED",
      },
    });
    const cancelledContent = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Batal" },
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: cancelledContent.id,
        pageId: page.id,
        scheduledFor: new Date(now.getTime() + 30 * 60 * 1000),
        status: "CANCELLED",
      },
    });
    const heldContent = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Ditahan" },
    });
    const held = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: heldContent.id,
        pageId: page.id,
        scheduledFor: new Date(now.getTime() + 15 * 60 * 1000),
        status: "HELD",
      },
    });
    // HELD lebih dekat dari Konten 1, jadi masuk 5 teratas dan mendorong Konten 5 keluar.
    const items = await listUpcomingSchedules({
      workspaceId: workspace.id,
      timeZone: "Asia/Jakarta",
      now,
    });
    expect(items).toHaveLength(5);
    expect(items[0]).toMatchObject({
      id: held.id,
      title: "Ditahan",
      pageName: "Halaman Dashboard",
      status: "HELD",
    });
    expect(items.map((item) => item.scheduledFor.getTime())).toEqual(
      [...items.map((item) => item.scheduledFor.getTime())].sort((a, b) => a - b),
    );
    expect(items.filter((item) => item.title !== "Ditahan").map((item) => item.id)).toEqual(
      expectedIds.slice(0, 4),
    );
    expect(items.every((item) => item.scheduledForLabel.length > 0)).toBe(true);
  });

  it("getPublicationSummary: hitung SUCCESS & PERMANENT_ERROR dalam 7 hari terakhir saja", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Summary");
    const { page } = await createMetaPage(db, workspace.id);
    const content = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Attempts" },
    });
    const schedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: new Date("2026-12-29T10:00:00.000Z"),
      },
    });
    const now = new Date("2026-12-28T10:00:00.000Z");
    const old = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000);
    const recent = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const rows = [
      { outcome: "SUCCESS" as const, createdAt: recent },
      { outcome: "SUCCESS" as const, createdAt: recent },
      { outcome: "PERMANENT_ERROR" as const, createdAt: recent },
      { outcome: "RETRYABLE_ERROR" as const, createdAt: recent },
      { outcome: "SUCCESS" as const, createdAt: old },
    ];
    for (const [index, row] of rows.entries()) {
      await db.publishAttempt.create({
        data: {
          scheduleId: schedule.id,
          workspaceId: workspace.id,
          attemptNo: index + 1,
          trigger: "AUTO",
          startedAt: row.createdAt,
          outcome: row.outcome,
          createdAt: row.createdAt,
        },
      });
    }
    const summary = await getPublicationSummary({ workspaceId: workspace.id, now });
    expect(summary.success).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.since.toISOString()).toBe(
      new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    );
  });

  it("getConnectionStatus: hitung status relevan dan tandai NEEDS_RECONNECT", async () => {
    const db = await loadDb();
    const { workspace } = await createWorkspace(db, "Conn");
    expect(await getConnectionStatus({ workspaceId: workspace.id })).toEqual({
      metaAccounts: { connected: 0, needsReconnect: 0 },
      pages: { connected: 0, needsReconnect: 0 },
      hasReconnectIssue: false,
    });

    const suffix = randomUUID().slice(0, 8);
    const connectedMeta = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-c-${suffix}`,
        fbUserName: "Connected",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
        status: "CONNECTED",
      },
    });
    await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-n-${suffix}`,
        fbUserName: "Needs",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
        status: "NEEDS_RECONNECT",
      },
    });
    await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-r-${suffix}`,
        fbUserName: "Revoked",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
        status: "REVOKED",
      },
    });
    await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: connectedMeta.id,
        fbPageId: `page-c-${suffix}`,
        name: "Page C",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
        status: "CONNECTED",
      },
    });
    await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: connectedMeta.id,
        fbPageId: `page-d-${suffix}`,
        name: "Page D",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
        status: "DISABLED",
      },
    });
    const status = await getConnectionStatus({ workspaceId: workspace.id });
    expect(status.metaAccounts).toEqual({ connected: 1, needsReconnect: 1 });
    expect(status.pages).toEqual({ connected: 1, needsReconnect: 0 });
    expect(status.hasReconnectIssue).toBe(true);
  });

  it("countPendingApprovals: hanya reviewer, tidak menghitung konten sendiri/terhapus", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Approval");
    const editor = await db.user.create({
      data: {
        name: "Editor Approval",
        email: `dash-editor-${randomUUID().slice(0, 8)}@example.test`,
        emailVerified: true,
      },
    });
    createdUserIds.push(editor.id);
    await db.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: editor.id, role: "EDITOR" },
    });

    await db.content.createMany({
      data: [
        {
          workspaceId: workspace.id,
          authorId: editor.id,
          kind: "PAGE_POST",
          title: "Pending Editor",
          status: "PENDING_APPROVAL",
        },
        {
          workspaceId: workspace.id,
          authorId: editor.id,
          kind: "PAGE_POST",
          title: "Pending Editor 2",
          status: "PENDING_APPROVAL",
        },
        {
          workspaceId: workspace.id,
          authorId: owner.id,
          kind: "PAGE_POST",
          title: "Pending Owner",
          status: "PENDING_APPROVAL",
        },
        {
          workspaceId: workspace.id,
          authorId: editor.id,
          kind: "PAGE_POST",
          title: "Pending Deleted",
          status: "PENDING_APPROVAL",
          deletedAt: new Date(),
        },
        {
          workspaceId: workspace.id,
          authorId: editor.id,
          kind: "PAGE_POST",
          title: "Draft",
          status: "DRAFT",
        },
      ],
    });

    expect(
      await countPendingApprovals({ workspaceId: workspace.id, userId: owner.id, role: "OWNER" }),
    ).toBe(2);
    expect(
      await countPendingApprovals({
        workspaceId: workspace.id,
        userId: editor.id,
        role: "EDITOR",
      }),
    ).toBeNull();
    // Owner adalah pengaju konten "Pending Owner", sehingga tidak dihitung untuk dirinya.
    expect(
      await countPendingApprovals({ workspaceId: workspace.id, userId: owner.id, role: "OWNER" }),
    ).toBe(2);
  });

  it("getOnboardingChecklist: progres 0/4 lalu 4/4 setelah data lengkap", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Onboarding");
    const before = await getOnboardingChecklist({ workspaceId: workspace.id });
    expect(before.completed).toBe(0);
    expect(before.total).toBe(4);
    expect(before.steps.map((step) => [step.key, step.done])).toEqual([
      ["meta", false],
      ["page", false],
      ["content", false],
      ["schedule", false],
    ]);

    const { page } = await createMetaPage(db, workspace.id);
    const content = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Pertama" },
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: new Date("2026-12-30T03:00:00.000Z"),
      },
    });
    const after = await getOnboardingChecklist({ workspaceId: workspace.id });
    expect(after.completed).toBe(4);
    expect(after.total).toBe(4);
    expect(after.steps.every((step) => step.done)).toBe(true);
  });

  it("startDashboardQueries: menjalankan semua panel paralel dan aman untuk non-reviewer", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Queries");
    await createMetaPage(db, workspace.id);
    const context: DashboardQueryContext = {
      activeWorkspaceId: workspace.id,
      workspace: { timezone: "Asia/Jakarta" },
      membership: { role: "OWNER" },
      session: { user: { id: owner.id } },
    };
    const queries = startDashboardQueries(context);
    const [upcoming, summary, connections, approvals, onboarding] = await Promise.all([
      queries.upcomingSchedules,
      queries.publicationSummary,
      queries.connectionStatus,
      queries.pendingApprovals,
      queries.onboarding,
    ]);
    expect(upcoming).toEqual({ ok: true, data: [] });
    expect(summary.ok).toBe(true);
    expect(connections).toMatchObject({
      ok: true,
      data: {
        metaAccounts: { connected: 1, needsReconnect: 0 },
        pages: { connected: 1, needsReconnect: 0 },
      },
    });
    expect(approvals).toEqual({ ok: true, data: { pending: 0 } });
    expect(onboarding).toMatchObject({ ok: true, data: { completed: 2, total: 4 } });

    const editorQueries = startDashboardQueries({
      ...context,
      membership: { role: "EDITOR" },
    });
    expect(await editorQueries.pendingApprovals).toEqual({ ok: true, data: null });
    expect(await settleQuery(Promise.reject(new Error("db down")))).toEqual({ ok: false });
  });
});
