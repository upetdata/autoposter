import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { recoverHeldSchedulesForPage } from "./reconnect-recovery";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeDb("recoverHeldSchedulesForPage T-37 (Postgres nyata)", () => {
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  afterAll(async () => {
    if (userIds.length === 0 && workspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function createWorkspace(db: Db) {
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: "Owner Recovery",
        email: `recovery-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `Recovery ${suffix}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Recovery",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
    return { owner, workspace, page };
  }

  it("memulihkan HELD dalam toleransi: overdue langsung enqueue delay 0, future enqueue delayed", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await createWorkspace(db);
    const now = new Date("2026-12-28T10:00:00.000Z");
    const overdue = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Overdue" },
    });
    const future = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Future" },
    });
    const overdueSchedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: overdue.id,
        pageId: page.id,
        scheduledFor: new Date("2026-12-28T09:30:00.000Z"), // 30 menit lalu, masih dalam toleransi
        status: "HELD",
      },
    });
    const futureSchedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: future.id,
        pageId: page.id,
        scheduledFor: new Date("2026-12-28T10:20:00.000Z"),
        status: "HELD",
      },
    });

    const enqueuePublishFn = vi.fn().mockResolvedValue("job-1");
    const notifyFn = vi.fn();
    const result = await recoverHeldSchedulesForPage(page.id, {
      db,
      now,
      enqueuePublishFn: enqueuePublishFn as any,
      notifyFn: notifyFn as any,
    });

    expect(result).toMatchObject({ recovered: 2, failed: 0, enqueued: 2 });
    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: overdueSchedule.id } })).status).toBe(
      "SCHEDULED",
    );
    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: futureSchedule.id } })).status).toBe(
      "SCHEDULED",
    );

    expect(enqueuePublishFn).toHaveBeenCalledTimes(2);
    expect(enqueuePublishFn).toHaveBeenCalledWith(
      { scheduleId: overdueSchedule.id, scheduledFor: new Date("2026-12-28T09:30:00.000Z").getTime() },
      { delayMs: 0 },
    );
    expect(enqueuePublishFn).toHaveBeenCalledWith(
      { scheduleId: futureSchedule.id, scheduledFor: new Date("2026-12-28T10:20:00.000Z").getTime() },
      { delayMs: 20 * 60 * 1000 },
    );
    expect(notifyFn).not.toHaveBeenCalled();

    const audits = await db.auditLog.findMany({
      where: { workspaceId: workspace.id, action: "schedule.updated" },
    });
    expect(audits).toHaveLength(2);
  });

  it("jadwal lewat 60 menit menjadi FAILED RECONNECT_TIMEOUT + notifikasi", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await createWorkspace(db);
    const now = new Date("2026-12-28T12:00:00.000Z");
    const content = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Late" },
    });
    const late = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: new Date("2026-12-28T10:59:59.000Z"), // lewat > 60 menit
        status: "HELD",
      },
    });

    const enqueuePublishFn = vi.fn();
    const notifyFn = vi.fn().mockResolvedValue({ notificationsCreated: 1, emailsEnqueued: 0 });
    const result = await recoverHeldSchedulesForPage(page.id, {
      db,
      now,
      enqueuePublishFn: enqueuePublishFn as any,
      notifyFn: notifyFn as any,
    });

    expect(result).toMatchObject({ recovered: 0, failed: 1, enqueued: 0 });
    const saved = await db.pageSchedule.findUniqueOrThrow({ where: { id: late.id } });
    expect(saved.status).toBe("FAILED");
    expect(saved.lastErrorCode).toBe("RECONNECT_TIMEOUT");
    expect(saved.lastErrorUserMessage).toContain("60 menit");
    expect(saved.nextAttemptAt).toBeNull();
    expect(enqueuePublishFn).not.toHaveBeenCalled();
    expect(notifyFn).toHaveBeenCalledTimes(1);
    expect(notifyFn.mock.calls[0]?.[0]).toMatchObject({
      type: "PUBLISH_FAILED",
      workspaceId: workspace.id,
      contentId: content.id,
      pageName: "Halaman Recovery",
    });

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, entityId: late.id, action: "publish.failed" },
    });
    expect(audit).not.toBeNull();
  });

  it("hanya HELD milik page terkait yang diproses; idempoten", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await createWorkspace(db);
    const otherPage = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: (await db.metaAccount.findFirstOrThrow({ where: { workspaceId: workspace.id } })).id,
        fbPageId: `other-${randomUUID().slice(0, 8)}`,
        name: "Halaman Lain",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
    const content = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "C" },
    });
    const held = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: new Date("2026-12-28T10:30:00.000Z"),
        status: "HELD",
      },
    });
    const publishedContent = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "P" },
    });
    const published = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: publishedContent.id,
        pageId: page.id,
        scheduledFor: new Date("2026-12-28T09:00:00.000Z"),
        status: "PUBLISHED",
      },
    });
    const otherContent = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "O" },
    });
    const otherHeld = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: otherContent.id,
        pageId: otherPage.id,
        scheduledFor: new Date("2026-12-28T10:30:00.000Z"),
        status: "HELD",
      },
    });

    const enqueuePublishFn = vi.fn().mockResolvedValue("job-1");
    const notifyFn = vi.fn().mockResolvedValue({ notificationsCreated: 1, emailsEnqueued: 0 });
    const now = new Date("2026-12-28T10:00:00.000Z");

    const first = await recoverHeldSchedulesForPage(page.id, {
      db,
      now,
      enqueuePublishFn: enqueuePublishFn as any,
      notifyFn: notifyFn as any,
    });
    const second = await recoverHeldSchedulesForPage(page.id, {
      db,
      now,
      enqueuePublishFn: enqueuePublishFn as any,
      notifyFn: notifyFn as any,
    });

    expect(first.recovered).toBe(1);
    expect(second).toMatchObject({ recovered: 0, failed: 0, enqueued: 0 });
    expect(enqueuePublishFn).toHaveBeenCalledTimes(1);
    expect(notifyFn).not.toHaveBeenCalled();

    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: held.id } })).status).toBe(
      "SCHEDULED",
    );
    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: published.id } })).status).toBe(
      "PUBLISHED",
    );
    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: otherHeld.id } })).status).toBe(
      "HELD",
    );
  });
});
