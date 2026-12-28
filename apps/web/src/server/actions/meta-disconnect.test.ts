import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import {
  QUEUE_NAMES,
  closeConnection,
  closeQueues,
  enqueuePublish,
  getQueue,
} from "@autoposter/queue";
import type { AuthSessionData } from "@/server/auth/guards";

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

const { disconnectMetaAccount, disconnectPage } = await import("./meta-disconnect");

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

const hasDatabase = Boolean(process.env.DATABASE_URL);
const hasRedis = Boolean(process.env.REDIS_URL);
const describeIntegration = hasDatabase && hasRedis ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeIntegration("Server Actions Meta disconnect T-33 (Postgres + Redis nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];
  const createdJobIds: string[] = [];

  afterAll(async () => {
    if (hasRedis) {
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
    if (hasRedis) {
      await closeQueues();
      await closeConnection();
    }
  });

  beforeEach(() => {
    state.session = null;
    state.headers = new Headers();
  });

  async function createUser(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `meta-disconnect-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
        notificationPreference: { create: {} },
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createWorkspace(db: Db, label: string) {
    const owner = await createUser(db, `${label}owner`);
    const workspace = await db.workspace.create({
      data: {
        name: `Workspace ${label}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    createdWorkspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  function loginAs(user: { id: string; name: string; email: string }, workspaceId: string) {
    state.session = makeSession(user);
    state.headers = new Headers({ cookie: `autoposter.workspace=${workspaceId}` });
  }

  async function createMetaAccount(db: Db, workspaceId: string, label: string) {
    const suffix = randomUUID().slice(0, 8);
    return db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId: `fb-${label}-${suffix}`,
        fbUserName: `Meta ${label}`,
        userTokenCiphertext: `user-cipher-${label}`,
        userTokenIv: `user-iv-${label}`,
        userTokenTag: `user-tag-${label}`,
        tokenKeyVersion: 1,
        status: "CONNECTED",
      },
    });
  }

  async function createPage(
    db: Db,
    input: { workspaceId: string; metaAccountId: string; label: string },
  ) {
    const suffix = randomUUID().slice(0, 8);
    return db.facebookPage.create({
      data: {
        workspaceId: input.workspaceId,
        metaAccountId: input.metaAccountId,
        fbPageId: `page-${input.label}-${suffix}`,
        name: `Halaman ${input.label}`,
        tasks: ["CREATE_CONTENT", "MANAGE"],
        pageTokenCiphertext: `page-cipher-${input.label}`,
        pageTokenIv: `page-iv-${input.label}`,
        pageTokenTag: `page-tag-${input.label}`,
        tokenKeyVersion: 1,
        status: "CONNECTED",
      },
    });
  }

  async function createSchedule(
    db: Db,
    input: {
      workspaceId: string;
      authorId: string;
      pageId: string;
      status: "SCHEDULED" | "HELD" | "PROCESSING" | "PUBLISHED" | "FAILED" | "CANCELLED";
      scheduledFor?: Date;
    },
  ) {
    const content = await db.content.create({
      data: {
        workspaceId: input.workspaceId,
        authorId: input.authorId,
        kind: "PAGE_POST",
        title: `Konten ${input.status} ${randomUUID().slice(0, 8)}`,
      },
    });
    return db.pageSchedule.create({
      data: {
        workspaceId: input.workspaceId,
        contentId: content.id,
        pageId: input.pageId,
        scheduledFor: input.scheduledFor ?? new Date(Date.now() + 60 * 60 * 1000),
        status: input.status,
        createdById: input.authorId,
        cancelledAt: input.status === "CANCELLED" ? new Date(Date.now() - 60_000) : null,
      },
    });
  }

  async function enqueueDelayed(schedule: { id: string; scheduledFor: Date }) {
    const jobId = await enqueuePublish({
      scheduleId: schedule.id,
      scheduledFor: schedule.scheduledFor.getTime(),
    });
    createdJobIds.push(jobId);
    return jobId;
  }

  async function hasJob(jobId: string) {
    const job = await getQueue(QUEUE_NAMES.publishPage).getJob(jobId);
    return Boolean(job);
  }

  it("disconnectPage: tolak tamu/editor, validasi kepemilikan, batalkan jadwal aktif, hapus job, kosongkan token, dan audit", async () => {
    const db = await loadDb();
    const workspaceA = await createWorkspace(db, "A");
    const workspaceB = await createWorkspace(db, "B");
    const admin = await createUser(db, "Admin");
    const editor = await createUser(db, "Editor");
    await db.workspaceMember.create({
      data: { workspaceId: workspaceA.workspace.id, userId: admin.id, role: "ADMIN" },
    });
    await db.workspaceMember.create({
      data: { workspaceId: workspaceA.workspace.id, userId: editor.id, role: "EDITOR" },
    });

    const metaA = await createMetaAccount(db, workspaceA.workspace.id, "A");
    const metaB = await createMetaAccount(db, workspaceB.workspace.id, "B");
    const pageA1 = await createPage(db, {
      workspaceId: workspaceA.workspace.id,
      metaAccountId: metaA.id,
      label: "A1",
    });
    const pageA2 = await createPage(db, {
      workspaceId: workspaceA.workspace.id,
      metaAccountId: metaA.id,
      label: "A2",
    });
    const pageB = await createPage(db, {
      workspaceId: workspaceB.workspace.id,
      metaAccountId: metaB.id,
      label: "B",
    });

    const statuses = [
      "SCHEDULED",
      "HELD",
      "PROCESSING",
      "PUBLISHED",
      "FAILED",
      "CANCELLED",
    ] as const;
    const pageA1Schedules = [];
    for (const status of statuses) {
      pageA1Schedules.push(
        await createSchedule(db, {
          workspaceId: workspaceA.workspace.id,
          authorId: workspaceA.owner.id,
          pageId: pageA1.id,
          status,
        }),
      );
    }
    const pageA2Schedule = await createSchedule(db, {
      workspaceId: workspaceA.workspace.id,
      authorId: workspaceA.owner.id,
      pageId: pageA2.id,
      status: "SCHEDULED",
    });
    const pageBSchedule = await createSchedule(db, {
      workspaceId: workspaceB.workspace.id,
      authorId: workspaceB.owner.id,
      pageId: pageB.id,
      status: "SCHEDULED",
    });

    const activePageA1Schedules = pageA1Schedules.filter(
      (schedule) => schedule.status === "SCHEDULED" || schedule.status === "HELD",
    );
    const activeJobs = new Map<string, string>();
    for (const schedule of [...activePageA1Schedules, pageA2Schedule, pageBSchedule]) {
      activeJobs.set(schedule.id, await enqueueDelayed(schedule));
    }

    // Tamu ditolak
    expect(await disconnectPage({ pageId: pageA1.id })).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });

    // Editor ditolak untuk kedua aksi
    loginAs(editor, workspaceA.workspace.id);
    expect(await disconnectPage({ pageId: pageA1.id })).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
    expect(await disconnectMetaAccount({ metaAccountId: metaA.id })).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });

    // Admin (bukan hanya Owner) boleh menjalankan aksi
    loginAs(admin, workspaceA.workspace.id);
    expect(await disconnectPage({ pageId: "bukan-uuid" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    expect(await disconnectPage({ pageId: pageB.id })).toMatchObject({
      ok: false,
      error: { code: "PAGE_NOT_FOUND" },
    });
    expect(await disconnectMetaAccount({ metaAccountId: metaB.id })).toMatchObject({
      ok: false,
      error: { code: "META_ACCOUNT_NOT_FOUND" },
    });

    const result = await disconnectPage({ pageId: pageA1.id });
    expect(result).toEqual({
      ok: true,
      data: { pageId: pageA1.id, cancelledSchedules: 2 },
    });

    const storedPage = await db.facebookPage.findUniqueOrThrow({ where: { id: pageA1.id } });
    expect(storedPage.status).toBe("DISABLED");
    expect(storedPage.pageTokenCiphertext).toBe("");
    expect(storedPage.pageTokenIv).toBe("");
    expect(storedPage.pageTokenTag).toBe("");

    const storedMeta = await db.metaAccount.findUniqueOrThrow({ where: { id: metaA.id } });
    expect(storedMeta.status).toBe("CONNECTED");
    expect(storedMeta.userTokenCiphertext).toBe(metaA.userTokenCiphertext);

    const storedOtherPage = await db.facebookPage.findUniqueOrThrow({ where: { id: pageA2.id } });
    expect(storedOtherPage.status).toBe("CONNECTED");
    expect(storedOtherPage.pageTokenCiphertext).toBe(pageA2.pageTokenCiphertext);
    const storedOtherWorkspacePage = await db.facebookPage.findUniqueOrThrow({
      where: { id: pageB.id },
    });
    expect(storedOtherWorkspacePage.status).toBe("CONNECTED");
    expect(storedOtherWorkspacePage.pageTokenCiphertext).toBe(pageB.pageTokenCiphertext);

    const storedSchedules = await db.pageSchedule.findMany({
      where: { id: { in: pageA1Schedules.map((schedule) => schedule.id) } },
    });
    const scheduleById = new Map(storedSchedules.map((schedule) => [schedule.id, schedule]));
    for (const original of pageA1Schedules) {
      const stored = scheduleById.get(original.id);
      expect(stored).toBeDefined();
      if (original.status === "SCHEDULED" || original.status === "HELD") {
        expect(stored?.status).toBe("CANCELLED");
        expect(stored?.cancelledAt).not.toBeNull();
        expect(stored?.nextAttemptAt).toBeNull();
      } else if (original.status === "CANCELLED") {
        expect(stored?.status).toBe("CANCELLED");
        expect(stored?.cancelledAt?.getTime()).toBe(original.cancelledAt?.getTime());
      } else {
        expect(stored?.status).toBe(original.status);
        expect(stored?.cancelledAt).toBeNull();
      }
    }

    for (const schedule of activePageA1Schedules) {
      expect(await hasJob(activeJobs.get(schedule.id) as string)).toBe(false);
    }
    expect(await hasJob(activeJobs.get(pageA2Schedule.id) as string)).toBe(true);
    expect(await hasJob(activeJobs.get(pageBSchedule.id) as string)).toBe(true);

    const untouchedA2 = await db.pageSchedule.findUniqueOrThrow({
      where: { id: pageA2Schedule.id },
    });
    expect(untouchedA2.status).toBe("SCHEDULED");
    const untouchedB = await db.pageSchedule.findUniqueOrThrow({
      where: { id: pageBSchedule.id },
    });
    expect(untouchedB.status).toBe("SCHEDULED");

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspaceA.workspace.id, action: "meta.page_disconnected" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
    expect(audit).toMatchObject({
      actorUserId: admin.id,
      entityType: "facebook_page",
      entityId: pageA1.id,
      metadata: {
        pageId: pageA1.id,
        metaAccountId: metaA.id,
        cancelledSchedules: 2,
      },
    });
    expect(JSON.stringify(audit?.metadata)).not.toContain("cipher");
  });

  it("disconnectMetaAccount: cabut semua Halaman akun, batalkan jadwal aktif, hapus job, kosongkan token akun & Halaman, dan audit", async () => {
    const db = await loadDb();
    const workspaceA = await createWorkspace(db, "AccountA");
    const workspaceB = await createWorkspace(db, "AccountB");

    const metaA1 = await createMetaAccount(db, workspaceA.workspace.id, "A1");
    const metaA2 = await createMetaAccount(db, workspaceA.workspace.id, "A2");
    const metaB = await createMetaAccount(db, workspaceB.workspace.id, "B1");
    const pageA1a = await createPage(db, {
      workspaceId: workspaceA.workspace.id,
      metaAccountId: metaA1.id,
      label: "A1a",
    });
    const pageA1b = await createPage(db, {
      workspaceId: workspaceA.workspace.id,
      metaAccountId: metaA1.id,
      label: "A1b",
    });
    const pageA2 = await createPage(db, {
      workspaceId: workspaceA.workspace.id,
      metaAccountId: metaA2.id,
      label: "A2",
    });
    const pageB = await createPage(db, {
      workspaceId: workspaceB.workspace.id,
      metaAccountId: metaB.id,
      label: "B1",
    });

    const pageA1aSchedules = [];
    for (const status of ["SCHEDULED", "HELD", "PUBLISHED", "PROCESSING"] as const) {
      pageA1aSchedules.push(
        await createSchedule(db, {
          workspaceId: workspaceA.workspace.id,
          authorId: workspaceA.owner.id,
          pageId: pageA1a.id,
          status,
        }),
      );
    }
    const pageA1bSchedule = await createSchedule(db, {
      workspaceId: workspaceA.workspace.id,
      authorId: workspaceA.owner.id,
      pageId: pageA1b.id,
      status: "SCHEDULED",
    });
    const pageA2Schedule = await createSchedule(db, {
      workspaceId: workspaceA.workspace.id,
      authorId: workspaceA.owner.id,
      pageId: pageA2.id,
      status: "SCHEDULED",
    });
    const pageBSchedule = await createSchedule(db, {
      workspaceId: workspaceB.workspace.id,
      authorId: workspaceB.owner.id,
      pageId: pageB.id,
      status: "SCHEDULED",
    });

    const activeA1Schedules = pageA1aSchedules.filter(
      (schedule) => schedule.status === "SCHEDULED" || schedule.status === "HELD",
    );
    const activeJobs = new Map<string, string>();
    for (const schedule of [...activeA1Schedules, pageA1bSchedule, pageA2Schedule, pageBSchedule]) {
      activeJobs.set(schedule.id, await enqueueDelayed(schedule));
    }

    loginAs(workspaceA.owner, workspaceA.workspace.id);
    expect(await disconnectMetaAccount({ metaAccountId: "bukan-uuid" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    expect(await disconnectMetaAccount({ metaAccountId: metaB.id })).toMatchObject({
      ok: false,
      error: { code: "META_ACCOUNT_NOT_FOUND" },
    });

    const result = await disconnectMetaAccount({ metaAccountId: metaA1.id });
    expect(result).toEqual({
      ok: true,
      data: { metaAccountId: metaA1.id, disabledPages: 2, cancelledSchedules: 3 },
    });

    const storedMetaA1 = await db.metaAccount.findUniqueOrThrow({ where: { id: metaA1.id } });
    expect(storedMetaA1.status).toBe("REVOKED");
    expect(storedMetaA1.userTokenCiphertext).toBe("");
    expect(storedMetaA1.userTokenIv).toBe("");
    expect(storedMetaA1.userTokenTag).toBe("");

    const storedMetaA2 = await db.metaAccount.findUniqueOrThrow({ where: { id: metaA2.id } });
    expect(storedMetaA2.status).toBe("CONNECTED");
    expect(storedMetaA2.userTokenCiphertext).toBe(metaA2.userTokenCiphertext);
    const storedMetaB = await db.metaAccount.findUniqueOrThrow({ where: { id: metaB.id } });
    expect(storedMetaB.status).toBe("CONNECTED");
    expect(storedMetaB.userTokenCiphertext).toBe(metaB.userTokenCiphertext);

    for (const page of [pageA1a, pageA1b]) {
      const stored = await db.facebookPage.findUniqueOrThrow({ where: { id: page.id } });
      expect(stored.status).toBe("DISABLED");
      expect(stored.pageTokenCiphertext).toBe("");
      expect(stored.pageTokenIv).toBe("");
      expect(stored.pageTokenTag).toBe("");
    }
    const storedPageA2 = await db.facebookPage.findUniqueOrThrow({ where: { id: pageA2.id } });
    expect(storedPageA2.status).toBe("CONNECTED");
    expect(storedPageA2.pageTokenCiphertext).toBe(pageA2.pageTokenCiphertext);
    const storedPageB = await db.facebookPage.findUniqueOrThrow({ where: { id: pageB.id } });
    expect(storedPageB.status).toBe("CONNECTED");
    expect(storedPageB.pageTokenCiphertext).toBe(pageB.pageTokenCiphertext);

    const storedSchedules = await db.pageSchedule.findMany({
      where: { id: { in: [...pageA1aSchedules, pageA1bSchedule].map((s) => s.id) } },
    });
    const scheduleById = new Map(storedSchedules.map((schedule) => [schedule.id, schedule]));
    for (const original of [...pageA1aSchedules, pageA1bSchedule]) {
      const stored = scheduleById.get(original.id);
      if (original.status === "SCHEDULED" || original.status === "HELD") {
        expect(stored?.status).toBe("CANCELLED");
        expect(stored?.cancelledAt).not.toBeNull();
        expect(stored?.nextAttemptAt).toBeNull();
      } else {
        expect(stored?.status).toBe(original.status);
        expect(stored?.cancelledAt).toBeNull();
      }
    }

    for (const schedule of [...activeA1Schedules, pageA1bSchedule]) {
      expect(await hasJob(activeJobs.get(schedule.id) as string)).toBe(false);
    }
    expect(await hasJob(activeJobs.get(pageA2Schedule.id) as string)).toBe(true);
    expect(await hasJob(activeJobs.get(pageBSchedule.id) as string)).toBe(true);

    const untouchedA2 = await db.pageSchedule.findUniqueOrThrow({
      where: { id: pageA2Schedule.id },
    });
    expect(untouchedA2.status).toBe("SCHEDULED");
    const untouchedB = await db.pageSchedule.findUniqueOrThrow({
      where: { id: pageBSchedule.id },
    });
    expect(untouchedB.status).toBe("SCHEDULED");

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspaceA.workspace.id, action: "meta.account_disconnected" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
    expect(audit).toMatchObject({
      actorUserId: workspaceA.owner.id,
      entityType: "meta_account",
      entityId: metaA1.id,
      metadata: {
        metaAccountId: metaA1.id,
        disabledPages: 2,
        cancelledSchedules: 3,
      },
    });
    expect(JSON.stringify(audit?.metadata)).not.toContain("cipher");
  });
});
