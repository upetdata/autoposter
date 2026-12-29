import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import type { AuthSessionData } from "@/server/auth/guards";

const queueState = vi.hoisted(() => ({
  failEnqueue: false,
  enqueueAttempts: 0,
}));

vi.mock("@autoposter/queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@autoposter/queue")>();
  return {
    ...actual,
    enqueuePublish: async (...args: Parameters<typeof actual.enqueuePublish>) => {
      queueState.enqueueAttempts += 1;
      if (queueState.failEnqueue) throw new Error("queue unavailable");
      return actual.enqueuePublish(...args);
    },
  };
});

import {
  QUEUE_NAMES,
  closeConnection,
  closeQueues,
  getQueue,
  publishJobId,
} from "@autoposter/queue";
import {
  cancelSchedule,
  retrySchedule,
  scheduleContent,
  updateSchedule,
} from "./schedule";

loadRootEnv(process.cwd());

const state = vi.hoisted(() => ({
  session: null as AuthSessionData | null,
  headers: new Headers(),
}));

vi.mock("@/lib/auth", () => ({
  SESSION_ABSOLUTE_DAYS: 30,
  getAuth: () => ({
    api: {
      getSession: async () => state.session,
      signOut: async () => undefined,
    },
  }),
}));

vi.mock("next/headers", () => ({
  headers: async () => state.headers,
}));

const hasDatabase = Boolean(process.env.DATABASE_URL);
const hasRedis = Boolean(process.env.REDIS_URL);
const describeIntegration = hasDatabase && hasRedis ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

function makeSession(user: { id: string; name: string; email: string }): AuthSessionData {
  const now = Date.now();
  return {
    session: {
      id: randomUUID(),
      token: `token-${user.id}`,
      userId: user.id,
      createdAt: new Date(now - 60_000),
      expiresAt: new Date(now + 7 * 24 * 60 * 60 * 1000),
    },
    user: { id: user.id, name: user.name, email: user.email, emailVerified: true },
  };
}

function atMinutesFromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

describeIntegration("schedule actions T-49 (Postgres + Redis nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];
  const createdJobIds: string[] = [];

  beforeEach(() => {
    state.session = null;
    state.headers = new Headers();
    queueState.failEnqueue = false;
    queueState.enqueueAttempts = 0;
  });

  afterAll(async () => {
    if (hasRedis && createdJobIds.length > 0) {
      const queue = getQueue(QUEUE_NAMES.publishPage);
      for (const jobId of createdJobIds) {
        const job = await queue.getJob(jobId);
        if (job) await job.remove().catch(() => undefined);
      }
    }
    if (createdUserIds.length > 0 || createdWorkspaceIds.length > 0) {
      const db = await loadDb();
      await db.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await closeQueues();
    await closeConnection();
  });

  async function createUser(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `schedule-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createWorkspace(
    db: Db,
    label: string,
    options: { approvalRequired?: boolean } = {},
  ) {
    const owner = await createUser(db, `${label}owner`);
    const workspace = await db.workspace.create({
      data: {
        name: `Schedule ${label}`,
        timezone: "Asia/Jakarta",
        approvalRequired: options.approvalRequired ?? true,
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    createdWorkspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  async function createPage(
    db: Db,
    workspaceId: string,
    label: string,
    status: "CONNECTED" | "NEEDS_RECONNECT" | "DISABLED" = "CONNECTED",
  ) {
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId: `fb-${label}-${suffix}`,
        fbUserName: `Meta ${label}`,
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
      },
    });
    return db.facebookPage.create({
      data: {
        workspaceId,
        metaAccountId: account.id,
        fbPageId: `page-${label}-${suffix}`,
        name: `Halaman ${label}`,
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
        status,
      },
    });
  }

  async function createContent(
    db: Db,
    args: {
      workspaceId: string;
      authorId: string;
      status?: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "PROCESSING";
      approvedAt?: Date | null;
      kind?: "PAGE_POST" | "PROFILE_POST";
      caption?: string | null;
    },
  ) {
    return db.content.create({
      data: {
        workspaceId: args.workspaceId,
        authorId: args.authorId,
        kind: args.kind ?? "PAGE_POST",
        title: "Konten Schedule",
        caption: args.caption === undefined ? "Caption uji" : args.caption,
        status: args.status ?? "DRAFT",
        approvedAt: args.approvedAt ?? null,
      },
    });
  }

  function loginAs(user: { id: string; name: string; email: string }, workspaceId: string) {
    state.session = makeSession(user);
    state.headers = new Headers({ cookie: `autoposter.workspace=${workspaceId}` });
  }

  async function jobExists(scheduleId: string, scheduledFor: Date): Promise<boolean> {
    const jobId = publishJobId(scheduleId, scheduledFor.getTime());
    createdJobIds.push(jobId);
    const job = await getQueue(QUEUE_NAMES.publishPage).getJob(jobId);
    return Boolean(job);
  }

  it("memvalidasi waktu, jumlah Halaman, duplikat, tipe konten, dan Halaman NEEDS_RECONNECT", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Validasi");
    const page = await createPage(db, workspace.id, "Validasi");
    const page2 = await createPage(db, workspace.id, "Validasi2");
    const reconnectPage = await createPage(db, workspace.id, "Reconnect", "NEEDS_RECONNECT");
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      approvedAt: new Date(),
    });
    const profileContent = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      approvedAt: new Date(),
      kind: "PROFILE_POST",
    });
    loginAs(owner, workspace.id);

    const tooSoon = await scheduleContent({
      contentId: content.id,
      pageIds: [page.id],
      scheduledFor: atMinutesFromNow(9),
      timezone: "Asia/Jakarta",
    });
    expect(tooSoon).toMatchObject({ ok: false, error: { code: "SCHEDULE_TOO_SOON" } });

    const emptyPages = await scheduleContent({
      contentId: content.id,
      pageIds: [],
      scheduledFor: atMinutesFromNow(15),
      timezone: "Asia/Jakarta",
    });
    expect(emptyPages).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });

    const sixPages = await scheduleContent({
      contentId: content.id,
      pageIds: Array.from({ length: 6 }, () => randomUUID()),
      scheduledFor: atMinutesFromNow(15),
      timezone: "Asia/Jakarta",
    });
    expect(sixPages).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });

    const duplicatePages = await scheduleContent({
      contentId: content.id,
      pageIds: [page.id, page.id],
      scheduledFor: atMinutesFromNow(15),
      timezone: "Asia/Jakarta",
    });
    expect(duplicatePages).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });

    const reconnect = await scheduleContent({
      contentId: content.id,
      pageIds: [reconnectPage.id],
      scheduledFor: atMinutesFromNow(15),
      timezone: "Asia/Jakarta",
    });
    expect(reconnect).toMatchObject({ ok: false, error: { code: "PAGE_NEEDS_RECONNECT" } });

    const wrongKind = await scheduleContent({
      contentId: profileContent.id,
      pageIds: [page.id],
      scheduledFor: atMinutesFromNow(15),
      timezone: "Asia/Jakarta",
    });
    expect(wrongKind).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });

    const ok = await scheduleContent({
      contentId: content.id,
      pageIds: [page.id, page2.id],
      scheduledFor: atMinutesFromNow(11),
      timezone: "Asia/Jakarta",
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.data.contentStatus).toBe("SCHEDULED");
      expect(ok.data.schedules).toHaveLength(2);
    }
  });

  it("menegakkan approval wajib vs auto-approve, memakai ulang baris CANCELLED/FAILED, dan menghitung status", async () => {
    const db = await loadDb();
    const required = await createWorkspace(db, "Wajib", { approvalRequired: true });
    const requiredPage = await createPage(db, required.workspace.id, "Wajib");
    const unapproved = await createContent(db, {
      workspaceId: required.workspace.id,
      authorId: required.owner.id,
    });
    const empty = await createContent(db, {
      workspaceId: required.workspace.id,
      authorId: required.owner.id,
      approvedAt: new Date(),
      caption: null,
    });
    const approved = await createContent(db, {
      workspaceId: required.workspace.id,
      authorId: required.owner.id,
      status: "APPROVED",
      approvedAt: new Date(),
    });
    const reusable = await db.pageSchedule.create({
      data: {
        workspaceId: required.workspace.id,
        contentId: approved.id,
        pageId: requiredPage.id,
        scheduledFor: new Date(Date.now() + 60 * 60_000),
        status: "CANCELLED",
        cancelledAt: new Date(),
        lastErrorCode: "OLD",
        lastErrorMessage: "lama",
        lastErrorUserMessage: "lama",
        uncertain: true,
        autoRetryCount: 2,
      },
    });
    loginAs(required.owner, required.workspace.id);

    const needsApproval = await scheduleContent({
      contentId: unapproved.id,
      pageIds: [requiredPage.id],
      scheduledFor: atMinutesFromNow(15),
      timezone: "Asia/Jakarta",
    });
    expect(needsApproval).toMatchObject({ ok: false, error: { code: "APPROVAL_REQUIRED" } });

    const emptyResult = await scheduleContent({
      contentId: empty.id,
      pageIds: [requiredPage.id],
      scheduledFor: atMinutesFromNow(15),
      timezone: "Asia/Jakarta",
    });
    expect(emptyResult).toMatchObject({ ok: false, error: { code: "CONTENT_EMPTY" } });

    const scheduledFor = new Date(atMinutesFromNow(15));
    const ok = await scheduleContent({
      contentId: approved.id,
      pageIds: [requiredPage.id],
      scheduledFor: scheduledFor.toISOString(),
      timezone: "Asia/Jakarta",
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.data.schedules[0]!.scheduleId).toBe(reusable.id);
      expect(ok.data.contentStatus).toBe("SCHEDULED");
    }
    const rows = await db.pageSchedule.findMany({ where: { contentId: approved.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: reusable.id,
      status: "SCHEDULED",
      autoRetryCount: 0,
      uncertain: false,
      cancelledAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastErrorUserMessage: null,
      nextAttemptAt: null,
    });
    expect(await jobExists(reusable.id, scheduledFor)).toBe(true);
    expect(
      await db.auditLog.count({
        where: {
          workspaceId: required.workspace.id,
          action: "schedule.created",
          entityId: reusable.id,
        },
      }),
    ).toBe(1);

    const auto = await createWorkspace(db, "Auto", { approvalRequired: false });
    const autoPage = await createPage(db, auto.workspace.id, "Auto");
    const autoContent = await createContent(db, {
      workspaceId: auto.workspace.id,
      authorId: auto.owner.id,
    });
    loginAs(auto.owner, auto.workspace.id);
    const autoResult = await scheduleContent({
      contentId: autoContent.id,
      pageIds: [autoPage.id],
      scheduledFor: atMinutesFromNow(15),
      timezone: "Asia/Jakarta",
    });
    expect(autoResult.ok).toBe(true);
    const autoStored = await db.content.findUniqueOrThrow({ where: { id: autoContent.id } });
    expect(autoStored.approvedAt).not.toBeNull();
    expect(
      await db.auditLog.count({
        where: {
          workspaceId: auto.workspace.id,
          action: "content.auto_approved",
          entityId: autoContent.id,
        },
      }),
    ).toBe(1);
  });

  it("update mengganti jadwal dan job, cancel menghapus job, serta menolak status non-editable", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Update");
    const page = await createPage(db, workspace.id, "Update");
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      status: "APPROVED",
      approvedAt: new Date(),
    });
    loginAs(owner, workspace.id);
    const firstDate = new Date(atMinutesFromNow(20));
    const created = await scheduleContent({
      contentId: content.id,
      pageIds: [page.id],
      scheduledFor: firstDate.toISOString(),
      timezone: "Asia/Jakarta",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const scheduleId = created.data.schedules[0]!.scheduleId;
    expect(await jobExists(scheduleId, firstDate)).toBe(true);

    const secondDate = new Date(atMinutesFromNow(30));
    const updated = await updateSchedule({
      scheduleId,
      scheduledFor: secondDate.toISOString(),
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) expect(updated.data.contentStatus).toBe("SCHEDULED");
    expect(await jobExists(scheduleId, firstDate)).toBe(false);
    expect(await jobExists(scheduleId, secondDate)).toBe(true);
    expect(
      await db.auditLog.count({
        where: { workspaceId: workspace.id, action: "schedule.updated", entityId: scheduleId },
      }),
    ).toBe(1);

    const cancelled = await cancelSchedule({ scheduleId });
    expect(cancelled.ok).toBe(true);
    if (cancelled.ok) expect(cancelled.data.contentStatus).toBe("APPROVED");
    expect(await jobExists(scheduleId, secondDate)).toBe(false);
    const stored = await db.pageSchedule.findUniqueOrThrow({ where: { id: scheduleId } });
    expect(stored.status).toBe("CANCELLED");
    expect(stored.cancelledAt).not.toBeNull();
    expect(
      await db.auditLog.count({
        where: { workspaceId: workspace.id, action: "schedule.cancelled", entityId: scheduleId },
      }),
    ).toBe(1);

    const notEditableCancel = await cancelSchedule({ scheduleId });
    expect(notEditableCancel).toMatchObject({ ok: false, error: { code: "SCHEDULE_NOT_EDITABLE" } });

    await db.pageSchedule.update({
      where: { id: scheduleId },
      data: { status: "PUBLISHED" },
    });
    const notEditableUpdate = await updateSchedule({
      scheduleId,
      scheduledFor: atMinutesFromNow(40),
    });
    expect(notEditableUpdate).toMatchObject({ ok: false, error: { code: "SCHEDULE_NOT_EDITABLE" } });
  });

  it("retry menolak uncertain tanpa konfirmasi, mereset status/job, dan butuh Halaman CONNECTED", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Retry");
    const page = await createPage(db, workspace.id, "Retry");
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      status: "APPROVED",
      approvedAt: new Date(),
    });
    const failedAt = new Date(Date.now() - 60 * 60_000);
    const schedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: failedAt,
        status: "FAILED",
        uncertain: true,
        lastErrorCode: "UNCERTAIN",
        lastErrorMessage: "tidak pasti",
        lastErrorUserMessage: "tidak pasti",
        nextAttemptAt: new Date(),
        autoRetryCount: 2,
      },
    });
    loginAs(owner, workspace.id);

    const needConfirm = await retrySchedule({ scheduleId: schedule.id });
    expect(needConfirm).toMatchObject({
      ok: false,
      error: { code: "UNCERTAIN_CONFIRMATION_REQUIRED" },
    });

    const before = Date.now();
    const retried = await retrySchedule({ scheduleId: schedule.id, confirmUncertain: true });
    const after = Date.now();
    expect(retried.ok).toBe(true);
    if (retried.ok) {
      expect(retried.data.contentStatus).toBe("SCHEDULED");
      const scheduledMs = Date.parse(retried.data.scheduledFor);
      expect(scheduledMs).toBeGreaterThanOrEqual(before);
      expect(scheduledMs).toBeLessThanOrEqual(after);
    }
    const stored = await db.pageSchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    expect(stored).toMatchObject({
      status: "SCHEDULED",
      uncertain: false,
      autoRetryCount: 0,
      nextAttemptAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastErrorUserMessage: null,
      cancelledAt: null,
    });
    expect(await jobExists(schedule.id, stored.scheduledFor)).toBe(true);
    expect(
      await db.auditLog.count({
        where: { workspaceId: workspace.id, action: "schedule.retried", entityId: schedule.id },
      }),
    ).toBe(1);

    const notFailed = await retrySchedule({ scheduleId: schedule.id, confirmUncertain: true });
    expect(notFailed).toMatchObject({ ok: false, error: { code: "SCHEDULE_NOT_EDITABLE" } });

    await db.pageSchedule.update({
      where: { id: schedule.id },
      data: { status: "FAILED" },
    });
    await db.facebookPage.update({ where: { id: page.id }, data: { status: "NEEDS_RECONNECT" } });
    const pageReconnect = await retrySchedule({
      scheduleId: schedule.id,
      confirmUncertain: true,
    });
    expect(pageReconnect).toMatchObject({ ok: false, error: { code: "PAGE_NEEDS_RECONNECT" } });

    const updateReconnect = await updateSchedule({
      scheduleId: schedule.id,
      scheduledFor: atMinutesFromNow(20),
    });
    expect(updateReconnect).toMatchObject({ ok: false, error: { code: "PAGE_NEEDS_RECONNECT" } });
  });

  it("menolak akses lintas workspace untuk semua aksi", async () => {
    const db = await loadDb();
    const first = await createWorkspace(db, "Satu");
    const page = await createPage(db, first.workspace.id, "Satu");
    const content = await createContent(db, {
      workspaceId: first.workspace.id,
      authorId: first.owner.id,
      approvedAt: new Date(),
    });
    loginAs(first.owner, first.workspace.id);
    const created = await scheduleContent({
      contentId: content.id,
      pageIds: [page.id],
      scheduledFor: atMinutesFromNow(20),
      timezone: "Asia/Jakarta",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const scheduleId = created.data.schedules[0]!.scheduleId;

    const second = await createWorkspace(db, "Dua");
    const secondContent = await createContent(db, {
      workspaceId: second.workspace.id,
      authorId: second.owner.id,
      approvedAt: new Date(),
    });
    const secondPage = await createPage(db, second.workspace.id, "Dua");
    loginAs(second.owner, second.workspace.id);

    expect(
      await scheduleContent({
        contentId: content.id,
        pageIds: [secondPage.id],
        scheduledFor: atMinutesFromNow(20),
        timezone: "Asia/Jakarta",
      }),
    ).toMatchObject({ ok: false, error: { code: "CONTENT_NOT_FOUND" } });

    expect(
      await scheduleContent({
        contentId: secondContent.id,
        pageIds: [page.id],
        scheduledFor: atMinutesFromNow(20),
        timezone: "Asia/Jakarta",
      }),
    ).toMatchObject({ ok: false, error: { code: "PAGE_NOT_FOUND" } });

    expect(
      await updateSchedule({ scheduleId, scheduledFor: atMinutesFromNow(25) }),
    ).toMatchObject({ ok: false, error: { code: "SCHEDULE_NOT_FOUND" } });
    expect(await cancelSchedule({ scheduleId })).toMatchObject({
      ok: false,
      error: { code: "SCHEDULE_NOT_FOUND" },
    });
    expect(await retrySchedule({ scheduleId })).toMatchObject({
      ok: false,
      error: { code: "SCHEDULE_NOT_FOUND" },
    });

    const secondCreated = await scheduleContent({
      contentId: secondContent.id,
      pageIds: [secondPage.id],
      scheduledFor: atMinutesFromNow(20),
      timezone: "Asia/Jakarta",
    });
    expect(secondCreated.ok).toBe(true);
  });

  it("kegagalan enqueue tidak membatalkan commit DB", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "QueueFail");
    const page = await createPage(db, workspace.id, "QueueFail");
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      status: "APPROVED",
      approvedAt: new Date(),
    });
    loginAs(owner, workspace.id);
    queueState.failEnqueue = true;

    const result = await scheduleContent({
      contentId: content.id,
      pageIds: [page.id],
      scheduledFor: atMinutesFromNow(20),
      timezone: "Asia/Jakarta",
    });
    queueState.failEnqueue = false;
    expect(result.ok).toBe(true);
    expect(queueState.enqueueAttempts).toBe(1);
    if (!result.ok) return;
    const stored = await db.pageSchedule.findUniqueOrThrow({
      where: { id: result.data.schedules[0]!.scheduleId },
    });
    expect(stored.status).toBe("SCHEDULED");
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe(
      "SCHEDULED",
    );
  });
});
