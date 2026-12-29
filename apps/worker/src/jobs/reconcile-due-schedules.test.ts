import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import {
  QUEUE_NAMES,
  closeConnection,
  closeQueues,
  getQueue,
  profileReminderJobId,
  publishJobId,
} from "@autoposter/queue";
import { runReconcileDueSchedules } from "./reconcile-due-schedules";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const hasRedis = Boolean(process.env.REDIS_URL);
const describeIntegration = hasDatabase && hasRedis ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeIntegration("reconcile-due-schedules T-53 (Postgres + Redis nyata)", () => {
  const userIds: string[] = [];
  const workspaceIds: string[] = [];
  const jobIds: Array<{ queue: string; id: string }> = [];

  afterAll(async () => {
    if (hasRedis && jobIds.length > 0) {
      for (const entry of jobIds) {
        const job = await getQueue(entry.queue as typeof QUEUE_NAMES.publishPage).getJob(
          entry.id,
        );
        if (job) await job.remove().catch(() => undefined);
      }
    }
    if (userIds.length > 0 || workspaceIds.length > 0) {
      const db = await loadDb();
      await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await closeQueues();
    await closeConnection();
  });

  async function createWorkspace(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: `Owner ${label}`,
        email: `reconcile-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `WS ${label}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Reconcile",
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
        name: `Halaman ${label}`,
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
        status: "CONNECTED",
      },
    });
    return { owner, workspace, page };
  }

  async function createContent(
    db: Db,
    input: {
      workspaceId: string;
      authorId: string;
      status?: "SCHEDULED" | "PROCESSING" | "PUBLISHED";
      kind?: "PAGE_POST" | "PROFILE_POST";
      approvedAt?: Date | null;
    },
  ) {
    return db.content.create({
      data: {
        workspaceId: input.workspaceId,
        authorId: input.authorId,
        kind: input.kind ?? "PAGE_POST",
        title: "Konten Reconcile",
        caption: "Caption",
        status: input.status ?? "SCHEDULED",
        approvedAt:
          input.approvedAt === undefined ? new Date("2026-12-01T00:00:00.000Z") : input.approvedAt,
      },
    });
  }

  async function existsPublishJob(scheduleId: string, scheduledFor: Date) {
    const id = publishJobId(scheduleId, scheduledFor.getTime());
    jobIds.push({ queue: QUEUE_NAMES.publishPage, id });
    return Boolean(await getQueue(QUEUE_NAMES.publishPage).getJob(id));
  }

  async function existsReminderJob(
    reminderId: string,
    phase: "FIRST" | "SECOND",
    dueAtMs: number,
  ) {
    const id = profileReminderJobId(reminderId, phase, dueAtMs);
    jobIds.push({ queue: QUEUE_NAMES.profileReminder, id });
    return Boolean(await getQueue(QUEUE_NAMES.profileReminder).getJob(id));
  }

  it("jadwal jatuh tempo dalam toleransi di-enqueue tepat sekali dan idempoten", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await createWorkspace(db, "Due");
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 2 * 60_000);
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      status: "SCHEDULED",
    });
    const schedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor,
        status: "SCHEDULED",
      },
    });
    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");

    const first = await runReconcileDueSchedules({
      db,
      now,
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
    });
    expect(first.publishJobsEnsured).toBe(1);
    expect(await existsPublishJob(schedule.id, scheduledFor)).toBe(true);
    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: schedule.id } })).status).toBe(
      "SCHEDULED",
    );

    const second = await runReconcileDueSchedules({
      db,
      now,
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
    });
    expect(second.publishJobsEnsured).toBe(0);
    expect(await existsPublishJob(schedule.id, scheduledFor)).toBe(true);
    expect(enqueueEmailFn).not.toHaveBeenCalled();
  });

  it("scheduledFor lewat 60 menit menjadi FAILED/PAST_TOLERANCE + notifikasi, lalu recompute konten", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await createWorkspace(db, "Past");
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 90 * 60_000);
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      status: "SCHEDULED",
    });
    const schedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor,
        status: "SCHEDULED",
      },
    });
    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");

    const result = await runReconcileDueSchedules({
      db,
      now,
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
    });
    expect(result.pastToleranceFailed).toBe(1);
    expect(result.notificationsCreated).toBe(1);
    expect(enqueueEmailFn).toHaveBeenCalledTimes(1);

    const updated = await db.pageSchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    expect(updated.status).toBe("FAILED");
    expect(updated.lastErrorCode).toBe("PAST_TOLERANCE");
    expect(updated.lastErrorMessage).toBeTruthy();
    expect(updated.lastErrorUserMessage).toBeTruthy();
    expect(updated.nextAttemptAt).toBeNull();
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe(
      "FAILED",
    );

    const notifications = await db.notification.findMany({
      where: { workspaceId: workspace.id, type: "PUBLISH_FAILED" },
    });
    expect(notifications).toHaveLength(1);
    expect(JSON.stringify(notifications[0]?.metadata)).toContain("PAST_TOLERANCE");

    const rerun = await runReconcileDueSchedules({
      db,
      now,
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
    });
    expect(rerun.pastToleranceFailed).toBe(0);
    expect(
      await db.notification.count({
        where: { workspaceId: workspace.id, type: "PUBLISH_FAILED" },
      }),
    ).toBe(1);
    expect(enqueueEmailFn).toHaveBeenCalledTimes(1);
  });

  it("PROCESSING macet > 5 menit menjadi FAILED/uncertain + PublishAttempt UNCERTAIN + notifikasi", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await createWorkspace(db, "Stale");
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 10 * 60_000);
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      status: "PROCESSING",
    });
    const schedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor,
        status: "PROCESSING",
        processingStartedAt: new Date(now.getTime() - 6 * 60_000),
      },
    });
    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");

    const result = await runReconcileDueSchedules({
      db,
      now,
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
    });
    expect(result.uncertainFailed).toBe(1);

    const updated = await db.pageSchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    expect(updated.status).toBe("FAILED");
    expect(updated.uncertain).toBe(true);
    expect(updated.lastErrorCode).toBe("UNCERTAIN");
    expect(updated.nextAttemptAt).toBeNull();
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe(
      "FAILED",
    );

    const attempts = await db.publishAttempt.findMany({ where: { scheduleId: schedule.id } });
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      outcome: "UNCERTAIN",
      trigger: "AUTO",
      errorCode: "UNCERTAIN",
      attemptNo: 1,
    });

    const notifications = await db.notification.findMany({
      where: { workspaceId: workspace.id, type: "PUBLISH_FAILED" },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.body).toContain("Periksa Halaman sebelum mencoba lagi");

    const rerun = await runReconcileDueSchedules({
      db,
      now,
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
    });
    expect(rerun.uncertainFailed).toBe(0);
    expect(await db.publishAttempt.count({ where: { scheduleId: schedule.id } })).toBe(1);
    expect(
      await db.notification.count({
        where: { workspaceId: workspace.id, type: "PUBLISH_FAILED" },
      }),
    ).toBe(1);
  });

  it("dua instance bersamaan tidak membuat job/notifikasi/attempt ganda", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await createWorkspace(db, "Concurrent");
    const now = new Date("2026-12-29T12:00:00.000Z");

    const overdueContent = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      status: "SCHEDULED",
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: overdueContent.id,
        pageId: page.id,
        scheduledFor: new Date(now.getTime() - 70 * 60_000),
        status: "SCHEDULED",
      },
    });

    const page2 = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: page.metaAccountId,
        fbPageId: `page-extra-${randomUUID().slice(0, 8)}`,
        name: "Halaman Stale",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
        status: "CONNECTED",
      },
    });
    const staleContent = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      status: "PROCESSING",
    });
    const staleSchedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: staleContent.id,
        pageId: page2.id,
        scheduledFor: new Date(now.getTime() - 8 * 60_000),
        status: "PROCESSING",
        processingStartedAt: new Date(now.getTime() - 6 * 60_000),
      },
    });

    const reminderContent = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      kind: "PROFILE_POST",
      status: "SCHEDULED",
    });
    const reminder = await db.profileReminder.create({
      data: {
        workspaceId: workspace.id,
        contentId: reminderContent.id,
        remindAt: new Date(now.getTime() - 60_000),
        status: "SCHEDULED",
      },
    });

    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");
    await Promise.all([
      runReconcileDueSchedules({
        db,
        now,
        workspaceId: workspace.id,
        enqueueEmailFn: enqueueEmailFn as any,
      }),
      runReconcileDueSchedules({
        db,
        now,
        workspaceId: workspace.id,
        enqueueEmailFn: enqueueEmailFn as any,
      }),
    ]);

    expect(
      await db.notification.count({
        where: { workspaceId: workspace.id, type: "PUBLISH_FAILED" },
      }),
    ).toBe(2);
    expect(await db.publishAttempt.count({ where: { scheduleId: staleSchedule.id } })).toBe(1);
    expect(enqueueEmailFn).toHaveBeenCalledTimes(2);
    expect(await existsReminderJob(reminder.id, "FIRST", reminder.remindAt.getTime())).toBe(true);
  });

  it("menyelaraskan status konten tidak konsisten dan memulihkan reminder jatuh tempo", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await createWorkspace(db, "Sync");
    const now = new Date("2026-12-29T12:00:00.000Z");

    const staleApproved = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      status: "SCHEDULED",
      approvedAt: new Date("2026-12-01T00:00:00.000Z"),
    });
    const stalePublished = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      status: "PROCESSING",
      approvedAt: new Date("2026-12-01T00:00:00.000Z"),
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: stalePublished.id,
        pageId: page.id,
        scheduledFor: new Date(now.getTime() - 120 * 60_000),
        status: "PUBLISHED",
        publishedAt: new Date(now.getTime() - 119 * 60_000),
      },
    });

    const firstReminderContent = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      kind: "PROFILE_POST",
      status: "SCHEDULED",
    });
    const firstReminder = await db.profileReminder.create({
      data: {
        workspaceId: workspace.id,
        contentId: firstReminderContent.id,
        remindAt: new Date(now.getTime() - 60_000),
        status: "SCHEDULED",
      },
    });
    const secondReminderContent = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      kind: "PROFILE_POST",
      status: "SCHEDULED",
    });
    const secondReminder = await db.profileReminder.create({
      data: {
        workspaceId: workspace.id,
        contentId: secondReminderContent.id,
        remindAt: new Date(now.getTime() - 20 * 60_000),
        status: "REMINDED",
        firstSentAt: new Date(now.getTime() - 20 * 60_000),
      },
    });

    const result = await runReconcileDueSchedules({
      db,
      now,
      workspaceId: workspace.id,
      enqueueEmailFn: vi.fn().mockResolvedValue("email-1") as any,
    });
    expect(result.contentsReconciled).toBe(2);
    expect((await db.content.findUniqueOrThrow({ where: { id: staleApproved.id } })).status).toBe(
      "APPROVED",
    );
    expect((await db.content.findUniqueOrThrow({ where: { id: stalePublished.id } })).status).toBe(
      "PUBLISHED",
    );
    expect(result.remindersEnsured).toBe(2);
    expect(await existsReminderJob(firstReminder.id, "FIRST", firstReminder.remindAt.getTime())).toBe(true);
    expect(
      await existsReminderJob(
        secondReminder.id,
        "SECOND",
        secondReminder.remindAt.getTime() + 15 * 60_000,
      ),
    ).toBe(true);
  });
});
