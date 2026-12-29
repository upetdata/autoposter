import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import type { AuthSessionData } from "@/server/auth/guards";

import {
  QUEUE_NAMES,
  closeConnection,
  closeQueues,
  enqueueProfileReminder,
  getQueue,
  profileReminderJobId,
} from "@autoposter/queue";
import {
  cancelProfileReminder,
  markProfilePosted,
  scheduleProfileReminder,
} from "./profile-reminder";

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

describeIntegration("profile-reminder actions T-58 (Postgres + Redis nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];
  const createdJobIds: string[] = [];

  beforeEach(() => {
    state.session = null;
    state.headers = new Headers();
  });

  afterAll(async () => {
    if (hasRedis && createdJobIds.length > 0) {
      const queue = getQueue(QUEUE_NAMES.profileReminder);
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
        email: `reminder-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createWorkspace(db: Db, label: string) {
    const owner = await createUser(db, `${label}owner`);
    const workspace = await db.workspace.create({
      data: {
        name: `Reminder ${label}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    createdWorkspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  async function createContent(
    db: Db,
    args: { workspaceId: string; authorId: string; kind?: "PAGE_POST" | "PROFILE_POST" },
  ) {
    return db.content.create({
      data: {
        workspaceId: args.workspaceId,
        authorId: args.authorId,
        kind: args.kind ?? "PROFILE_POST",
        title: "Konten Profil",
        caption: "Caption profil",
        status: "DRAFT",
      },
    });
  }

  function loginAs(user: { id: string; name: string; email: string }, workspaceId: string) {
    state.session = makeSession(user);
    state.headers = new Headers({ cookie: `autoposter.workspace=${workspaceId}` });
  }

  async function reminderJobExists(reminderId: string, phase: "FIRST" | "SECOND", dueAtMs: number) {
    const jobId = profileReminderJobId(reminderId, phase, dueAtMs);
    createdJobIds.push(jobId);
    return Boolean(await getQueue(QUEUE_NAMES.profileReminder).getJob(jobId));
  }

  it("menolak konten PAGE_POST, remindAt < 1 menit, akses lintas workspace, dan peran tanpa izin", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Validasi");
    const pagePost = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      kind: "PAGE_POST",
    });
    const profilePost = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
    });
    loginAs(owner, workspace.id);

    const wrongKind = await scheduleProfileReminder({
      contentId: pagePost.id,
      remindAt: atMinutesFromNow(5),
      channel: "IN_APP",
    });
    expect(wrongKind).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(
      await db.profileReminder.count({ where: { contentId: pagePost.id } }),
    ).toBe(0);

    const tooSoon = await scheduleProfileReminder({
      contentId: profilePost.id,
      remindAt: new Date(Date.now() + 30_000).toISOString(),
      channel: "IN_APP",
    });
    expect(tooSoon).toMatchObject({ ok: false, error: { code: "REMINDER_TOO_SOON" } });

    const other = await createWorkspace(db, "Lain");
    const otherProfile = await createContent(db, {
      workspaceId: other.workspace.id,
      authorId: other.owner.id,
    });
    loginAs(owner, workspace.id);
    const crossWorkspace = await scheduleProfileReminder({
      contentId: otherProfile.id,
      remindAt: atMinutesFromNow(5),
      channel: "IN_APP",
    });
    expect(crossWorkspace).toMatchObject({ ok: false, error: { code: "CONTENT_NOT_FOUND" } });

    const member = await createUser(db, "Member");
    await db.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: member.id, role: "APPROVER" },
    });
    loginAs(member, workspace.id);
    const forbidden = await scheduleProfileReminder({
      contentId: profilePost.id,
      remindAt: atMinutesFromNow(5),
      channel: "IN_APP",
    });
    expect(forbidden).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });

  it("menjadwalkan pengingat, membuat status SCHEDULED, dan jadwal ulang memakai baris + menghapus job lama", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Schedule");
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
    });
    loginAs(owner, workspace.id);

    const firstRemindAt = new Date(Date.now() + 5 * 60_000);
    const first = await scheduleProfileReminder({
      contentId: content.id,
      remindAt: firstRemindAt.toISOString(),
      channel: "IN_APP",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const reminderId = first.data.reminderId;

    const created = await db.profileReminder.findUniqueOrThrow({ where: { id: reminderId } });
    expect(created).toMatchObject({
      contentId: content.id,
      channel: "IN_APP",
      status: "SCHEDULED",
      firstSentAt: null,
      secondSentAt: null,
      postedAt: null,
    });
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe(
      "SCHEDULED",
    );
    const firstDueAt = firstRemindAt.getTime();
    expect(await reminderJobExists(reminderId, "FIRST", firstDueAt)).toBe(true);

    const auditFirst = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "profile_reminder.scheduled" },
    });
    expect(auditFirst).toMatchObject({ entityType: "profile_reminder", entityId: reminderId });

    // Simulasikan reminder sudah dikirim lalu dijadwalkan ulang.
    await db.profileReminder.update({
      where: { id: reminderId },
      data: { status: "REMINDED", firstSentAt: new Date(), secondSentAt: new Date() },
    });
    await enqueueProfileReminder(
      { reminderId, phase: "SECOND", dueAt: firstDueAt + 15 * 60_000 },
      { delayMs: 60_000 },
    );
    createdJobIds.push(profileReminderJobId(reminderId, "SECOND", firstDueAt + 15 * 60_000));

    const secondRemindAt = new Date(Date.now() + 10 * 60_000);
    const second = await scheduleProfileReminder({
      contentId: content.id,
      remindAt: secondRemindAt.toISOString(),
      channel: "BOTH",
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.reminderId).toBe(reminderId);
    expect(await db.profileReminder.count({ where: { contentId: content.id } })).toBe(1);

    const updated = await db.profileReminder.findUniqueOrThrow({ where: { id: reminderId } });
    expect(updated).toMatchObject({
      channel: "BOTH",
      status: "SCHEDULED",
      firstSentAt: null,
      secondSentAt: null,
      postedAt: null,
    });
    expect(updated.remindAt.getTime()).toBe(secondRemindAt.getTime());
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe(
      "SCHEDULED",
    );

    expect(await reminderJobExists(reminderId, "FIRST", firstDueAt)).toBe(false);
    expect(
      await reminderJobExists(reminderId, "SECOND", firstDueAt + 15 * 60_000),
    ).toBe(false);
    expect(await reminderJobExists(reminderId, "FIRST", secondRemindAt.getTime())).toBe(true);
  });

  it("markProfilePosted mengisi postedAt, status POSTED, konten PUBLISHED, menghapus job SECOND, dan audit", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Posted");
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
    });
    loginAs(owner, workspace.id);
    const remindAt = new Date(Date.now() + 5 * 60_000);
    const scheduled = await scheduleProfileReminder({
      contentId: content.id,
      remindAt: remindAt.toISOString(),
      channel: "BOTH",
    });
    expect(scheduled.ok).toBe(true);
    if (!scheduled.ok) return;
    const reminderId = scheduled.data.reminderId;
    const secondDueAt = remindAt.getTime() + 15 * 60_000;
    await enqueueProfileReminder(
      { reminderId, phase: "SECOND", dueAt: secondDueAt },
      { delayMs: 60_000 },
    );
    createdJobIds.push(profileReminderJobId(reminderId, "SECOND", secondDueAt));

    const result = await markProfilePosted({ contentId: content.id });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ contentStatus: "PUBLISHED", status: "POSTED" });

    const reminder = await db.profileReminder.findUniqueOrThrow({ where: { id: reminderId } });
    expect(reminder.status).toBe("POSTED");
    expect(reminder.postedAt).not.toBeNull();
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe(
      "PUBLISHED",
    );
    expect(await reminderJobExists(reminderId, "SECOND", secondDueAt)).toBe(false);

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "profile_reminder.posted" },
    });
    expect(audit).toMatchObject({ entityType: "profile_reminder", entityId: reminderId });
  });

  it("cancelProfileReminder membatalkan pengingat, konten CANCELLED, menghapus job FIRST/SECOND, dan audit", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Cancel");
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
    });
    loginAs(owner, workspace.id);
    const remindAt = new Date(Date.now() + 5 * 60_000);
    const scheduled = await scheduleProfileReminder({
      contentId: content.id,
      remindAt: remindAt.toISOString(),
      channel: "EMAIL",
    });
    expect(scheduled.ok).toBe(true);
    if (!scheduled.ok) return;
    const reminderId = scheduled.data.reminderId;
    const secondDueAt = remindAt.getTime() + 15 * 60_000;
    await enqueueProfileReminder(
      { reminderId, phase: "SECOND", dueAt: secondDueAt },
      { delayMs: 60_000 },
    );
    createdJobIds.push(profileReminderJobId(reminderId, "SECOND", secondDueAt));

    const result = await cancelProfileReminder({ contentId: content.id });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ contentStatus: "CANCELLED", status: "CANCELLED" });

    expect(
      (await db.profileReminder.findUniqueOrThrow({ where: { id: reminderId } })).status,
    ).toBe("CANCELLED");
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe(
      "CANCELLED",
    );
    expect(await reminderJobExists(reminderId, "FIRST", remindAt.getTime())).toBe(false);
    expect(await reminderJobExists(reminderId, "SECOND", secondDueAt)).toBe(false);

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "profile_reminder.cancelled" },
    });
    expect(audit).toMatchObject({ entityType: "profile_reminder", entityId: reminderId });
  });
});
