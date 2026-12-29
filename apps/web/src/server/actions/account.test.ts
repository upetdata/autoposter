import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import type { AuthSessionData } from "@/server/auth/guards";

loadRootEnv(process.cwd());

const state = vi.hoisted(() => ({
  session: null as AuthSessionData | null,
  headers: new Headers(),
  removedPublishJobs: [] as Array<{ scheduleId: string; scheduledForMs: number }>,
  removedReminderJobs: [] as Array<{ reminderId: string; phase: string; dueAtMs: number }>,
}));

vi.mock("@autoposter/queue", () => ({
  removePublishJob: async (scheduleId: string, scheduledForMs: number) => {
    state.removedPublishJobs.push({ scheduleId, scheduledForMs });
    return true;
  },
  removeProfileReminderJob: async (reminderId: string, phase: string, dueAtMs: number) => {
    state.removedReminderJobs.push({ reminderId, phase, dueAtMs });
    return true;
  },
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

const { requestAccountDeletion } = await import("./account");
const { hashPassword } = await import("@/server/auth/password");

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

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

const PASSWORD = "Rahasia123";

describeDb("requestAccountDeletion T-26 (Postgres nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  afterAll(async () => {
    if (createdUserIds.length === 0 && createdWorkspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  beforeEach(() => {
    state.session = null;
    state.headers = new Headers();
    state.removedPublishJobs = [];
    state.removedReminderJobs = [];
  });

  async function createCredentialUser(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `account-${label.toLowerCase()}-${suffix}@example.test`,
        image: "https://example.test/avatar.png",
        emailVerified: true,
        notificationPreference: { create: {} },
      },
    });
    await db.account.create({
      data: {
        userId: user.id,
        providerId: "credential",
        accountId: `credential-${user.id}`,
        password: await hashPassword(PASSWORD),
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createWorkspace(db: Db, label: string) {
    const owner = await createCredentialUser(db, `${label}owner`);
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

  async function seedWorkspaceData(
    db: Db,
    owner: { id: string; email: string },
    workspaceId: string,
  ) {
    const suffix = randomUUID().slice(0, 8);
    const meta = await db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta User",
        userTokenCiphertext: "cipher-user",
        userTokenIv: "iv-user",
        userTokenTag: "tag-user",
        connectedById: owner.id,
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId,
        metaAccountId: meta.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Uji",
        pageTokenCiphertext: "cipher-page",
        pageTokenIv: "iv-page",
        pageTokenTag: "tag-page",
      },
    });
    const media = await db.contentMedia.create({
      data: {
        contentId: (
          await db.content.create({
            data: { workspaceId, authorId: owner.id, kind: "PAGE_POST", title: "Media" },
          })
        ).id,
        workspaceId,
        kind: "IMAGE",
        storageKey: `media/${suffix}.png`,
        originalFilename: "foto.png",
        mimeType: "image/png",
        sizeBytes: 1024,
        status: "READY",
      },
    });
    const statuses = [
      "SCHEDULED",
      "HELD",
      "PROCESSING",
      "PUBLISHED",
      "FAILED",
      "CANCELLED",
    ] as const;
    const schedules = [];
    for (const [index, status] of statuses.entries()) {
      const content = await db.content.create({
        data: { workspaceId, authorId: owner.id, kind: "PAGE_POST", title: `Konten ${status}` },
      });
      const scheduledFor = new Date(Date.now() + (index + 1) * 60 * 60 * 1000);
      schedules.push(
        await db.pageSchedule.create({
          data: {
            workspaceId,
            contentId: content.id,
            pageId: page.id,
            scheduledFor,
            status,
            createdById: owner.id,
            cancelledAt: status === "CANCELLED" ? new Date() : null,
          },
        }),
      );
    }
    const reminderContent = await db.content.create({
      data: { workspaceId, authorId: owner.id, kind: "PROFILE_POST", title: "Pengingat" },
    });
    const reminder = await db.profileReminder.create({
      data: {
        contentId: reminderContent.id,
        workspaceId,
        remindAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    const invitation = await db.workspaceInvitation.create({
      data: {
        workspaceId,
        email: `invite-${suffix}@example.test`,
        role: "EDITOR",
        tokenHash: `hash-${suffix}`,
        invitedById: owner.id,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    await db.session.create({
      data: {
        userId: owner.id,
        token: `session-${suffix}`,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    await db.verification.create({
      data: {
        identifier: `reset-password:${owner.email}`,
        value: "token-value",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    return { meta, page, media, schedules, reminder, invitation };
  }

  it("menolak tanpa sesi, password kosong, dan password salah tanpa mengubah data", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Guard");

    expect(await requestAccountDeletion({ password: PASSWORD })).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });

    loginAs(owner, workspace.id);
    expect(await requestAccountDeletion({ password: "" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    expect(await requestAccountDeletion({ password: "Salah123" })).toMatchObject({
      ok: false,
      error: { code: "INVALID_PASSWORD" },
    });

    const storedUser = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(storedUser.email).toBe(owner.email);
    expect(await db.account.count({ where: { userId: owner.id } })).toBe(1);
    const storedWorkspace = await db.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(storedWorkspace.deletedAt).toBeNull();
  });

  it("Owner dengan anggota lain ditolak TRANSFER_OWNERSHIP_REQUIRED", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Blocked");
    const editor = await createCredentialUser(db, "BlockedEditor");
    await db.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: editor.id, role: "EDITOR" },
    });
    const data = await seedWorkspaceData(db, owner, workspace.id);
    loginAs(owner, workspace.id);

    expect(await requestAccountDeletion({ password: PASSWORD })).toMatchObject({
      ok: false,
      error: { code: "TRANSFER_OWNERSHIP_REQUIRED" },
    });

    const storedWorkspace = await db.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(storedWorkspace.deletedAt).toBeNull();
    const storedUser = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(storedUser.email).toBe(owner.email);
    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: data.schedules[0]!.id },
    });
    expect(schedule.status).toBe("SCHEDULED");
    expect(state.removedPublishJobs).toEqual([]);
  });

  it("Owner solo: menghapus akun, workspace soft-delete, jadwal dibatalkan, media PENDING_DELETE, audit tanpa password", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Delete");
    const data = await seedWorkspaceData(db, owner, workspace.id);
    loginAs(owner, workspace.id);

    const result = await requestAccountDeletion({ password: PASSWORD });
    expect(result).toEqual({ ok: true, data: { deleted: true } });

    const storedUser = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(storedUser.name).toBe("Pengguna Dihapus");
    expect(storedUser.email).toBe(`deleted-${owner.id}@deleted.autoposter.invalid`);
    expect(storedUser.image).toBeNull();
    expect(storedUser.emailVerified).toBe(false);

    // Tidak bisa login lagi: akun kredensial & sesi & token verifikasi hilang.
    expect(await db.account.count({ where: { userId: owner.id } })).toBe(0);
    expect(await db.session.count({ where: { userId: owner.id } })).toBe(0);
    expect(
      await db.verification.count({
        where: { identifier: { contains: owner.email, mode: "insensitive" } },
      }),
    ).toBe(0);
    expect(await db.notificationPreference.findUnique({ where: { userId: owner.id } })).toBeNull();

    const storedWorkspace = await db.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(storedWorkspace.deletedAt).not.toBeNull();

    const schedules = await db.pageSchedule.findMany({ where: { workspaceId: workspace.id } });
    const byId = new Map(schedules.map((schedule) => [schedule.id, schedule]));
    const expectedCancelledIds: string[] = [];
    for (const original of data.schedules) {
      const stored = byId.get(original.id);
      expect(stored).toBeDefined();
      if (original.status === "SCHEDULED" || original.status === "HELD" || original.status === "PROCESSING") {
        expect(stored?.status).toBe("CANCELLED");
        expect(stored?.cancelledAt).not.toBeNull();
        expectedCancelledIds.push(original.id);
      } else {
        expect(stored?.status).toBe(original.status);
      }
    }
    const terminalIds = data.schedules
      .filter((schedule) => ["PUBLISHED", "FAILED", "CANCELLED"].includes(schedule.status))
      .map((schedule) => schedule.id);
    expect(state.removedPublishJobs.map((job) => job.scheduleId).sort()).toEqual(
      expectedCancelledIds.sort(),
    );
    for (const job of state.removedPublishJobs) {
      const original = data.schedules.find((schedule) => schedule.id === job.scheduleId);
      expect(job.scheduledForMs).toBe(original?.scheduledFor.getTime());
      expect(terminalIds).not.toContain(job.scheduleId);
    }

    const storedReminder = await db.profileReminder.findUniqueOrThrow({
      where: { id: data.reminder.id },
    });
    expect(storedReminder.status).toBe("CANCELLED");
    const remindAtMs = data.reminder.remindAt.getTime();
    expect(state.removedReminderJobs).toEqual([
      { reminderId: data.reminder.id, phase: "FIRST", dueAtMs: remindAtMs },
      { reminderId: data.reminder.id, phase: "SECOND", dueAtMs: remindAtMs + 15 * 60_000 },
    ]);

    const storedMeta = await db.metaAccount.findUniqueOrThrow({ where: { id: data.meta.id } });
    expect(storedMeta.status).toBe("REVOKED");
    expect(storedMeta.userTokenCiphertext).toBe("");
    expect(storedMeta.userTokenIv).toBe("");
    expect(storedMeta.userTokenTag).toBe("");
    expect(storedMeta.connectedById).toBeNull();

    const storedPage = await db.facebookPage.findUniqueOrThrow({ where: { id: data.page.id } });
    expect(storedPage.status).toBe("DISABLED");
    expect(storedPage.pageTokenCiphertext).toBe("");
    expect(storedPage.pageTokenIv).toBe("");
    expect(storedPage.pageTokenTag).toBe("");

    const storedMedia = await db.contentMedia.findUniqueOrThrow({ where: { id: data.media.id } });
    expect(storedMedia.status).toBe("PENDING_DELETE");

    const storedInvitation = await db.workspaceInvitation.findUniqueOrThrow({
      where: { id: data.invitation.id },
    });
    expect(storedInvitation.status).toBe("REVOKED");

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "account.deletion_requested" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
    expect(audit).toMatchObject({
      actorUserId: owner.id,
      entityType: "user",
      entityId: owner.id,
      metadata: { cancelledSchedules: 3, cancelledReminders: 1, mediaMarkedForDeletion: 1 },
    });
    expect(JSON.stringify(audit?.metadata)).not.toContain(PASSWORD);
  });

  it("anggota non-Owner boleh menghapus akunnya sendiri walau ada Owner lain", async () => {
    const db = await loadDb();
    const { workspace } = await createWorkspace(db, "Member");
    const member = await createCredentialUser(db, "MemberDelete");
    await db.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: member.id, role: "EDITOR" },
    });
    loginAs(member, workspace.id);

    expect(await requestAccountDeletion({ password: PASSWORD })).toEqual({
      ok: true,
      data: { deleted: true },
    });
    const storedMember = await db.user.findUniqueOrThrow({ where: { id: member.id } });
    expect(storedMember.email).toBe(`deleted-${member.id}@deleted.autoposter.invalid`);
    const storedWorkspace = await db.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(storedWorkspace.deletedAt).not.toBeNull();
  });
});
