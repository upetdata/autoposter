import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { getPrisma } from "@autoposter/db";
import { runPurgeExpiredLogs } from "./purge-expired-logs";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;
const DAY_MS = 24 * 60 * 60 * 1000;

describeDb("purge-expired-logs (Postgres nyata)", () => {
  const workspaceIds: string[] = [];
  const userIds: string[] = [];

  afterAll(async () => {
    if (workspaceIds.length === 0) return;
    const db = getPrisma();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("menghapus hanya data melewati retensi secara batch", async () => {
    const db = getPrisma();
    const suffix = randomUUID().slice(0, 8);
    const now = new Date("2026-12-29T00:00:00.000Z");
    const old = new Date(now.getTime() - 400 * DAY_MS);
    const recent = new Date(now.getTime() - 30 * DAY_MS);
    const oldNotification = new Date(now.getTime() - 100 * DAY_MS);

    const owner = await db.user.create({
      data: {
        name: "Purge Owner",
        email: `purge-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `WS Purge ${suffix}`,
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Purge",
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
        name: "Halaman Purge",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
    const content = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: owner.id,
        kind: "PAGE_POST",
        title: "Konten Purge",
      },
    });
    const schedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: now,
      },
    });

    const oldAttempts = await Promise.all([
      db.publishAttempt.create({
        data: {
          scheduleId: schedule.id,
          workspaceId: workspace.id,
          attemptNo: 1,
          trigger: "AUTO",
          startedAt: old,
          createdAt: old,
        },
      }),
      db.publishAttempt.create({
        data: {
          scheduleId: schedule.id,
          workspaceId: workspace.id,
          attemptNo: 2,
          trigger: "AUTO",
          startedAt: old,
          createdAt: old,
        },
      }),
    ]);
    const recentAttempt = await db.publishAttempt.create({
      data: {
        scheduleId: schedule.id,
        workspaceId: workspace.id,
        attemptNo: 3,
        trigger: "AUTO",
        startedAt: recent,
        createdAt: recent,
      },
    });
    const oldAudit = await db.auditLog.create({
      data: {
        workspaceId: workspace.id,
        action: "test.old",
        entityType: "test",
        createdAt: old,
      },
    });
    const recentAudit = await db.auditLog.create({
      data: {
        workspaceId: workspace.id,
        action: "test.recent",
        entityType: "test",
        createdAt: recent,
      },
    });
    const oldNotificationRow = await db.notification.create({
      data: {
        workspaceId: workspace.id,
        userId: owner.id,
        type: "PUBLISH_SUCCESS",
        title: "old",
        body: "old",
        createdAt: oldNotification,
      },
    });
    const recentNotification = await db.notification.create({
      data: {
        workspaceId: workspace.id,
        userId: owner.id,
        type: "PUBLISH_SUCCESS",
        title: "recent",
        body: "recent",
        createdAt: recent,
      },
    });

    const result = await runPurgeExpiredLogs({ db, now, batchSize: 1 });
    expect(result).toEqual({ publishAttempts: 2, auditLogs: 1, notifications: 1 });
    expect(
      await db.publishAttempt.findMany({ where: { id: { in: oldAttempts.map((a) => a.id) } } }),
    ).toHaveLength(0);
    expect(await db.publishAttempt.findUnique({ where: { id: recentAttempt.id } })).not.toBeNull();
    expect(await db.auditLog.findUnique({ where: { id: oldAudit.id } })).toBeNull();
    expect(await db.auditLog.findUnique({ where: { id: recentAudit.id } })).not.toBeNull();
    expect(await db.notification.findUnique({ where: { id: oldNotificationRow.id } })).toBeNull();
    expect(
      await db.notification.findUnique({ where: { id: recentNotification.id } }),
    ).not.toBeNull();
  });
});
