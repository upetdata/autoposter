import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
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

const { updateNotificationPreferences, updateProfile, updateWorkspaceSettings } = await import(
  "./settings"
);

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

describeDb("Server Actions pengaturan T-25 (Postgres nyata)", () => {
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
  });

  async function createUser(
    db: Db,
    label: string,
    options: { withPreferences?: boolean } = {},
  ) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `settings-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
        ...(options.withPreferences === false ? {} : { notificationPreference: { create: {} } }),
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

  async function addMember(
    db: Db,
    workspaceId: string,
    role: "OWNER" | "ADMIN" | "EDITOR" | "APPROVER",
    label: string,
  ) {
    const user = await createUser(db, label);
    await db.workspaceMember.create({ data: { workspaceId, userId: user.id, role } });
    return user;
  }

  function loginAs(user: { id: string; name: string; email: string }, workspaceId: string) {
    state.session = makeSession(user);
    state.headers = new Headers({ cookie: `autoposter.workspace=${workspaceId}` });
  }

  it("updateProfile: validasi Zod + hanya mengubah user yang login", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Profile");
    const other = await createUser(db, "Other");

    expect(
      await updateProfile({ name: "Nama", timezone: "Asia/Jakarta" }),
    ).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });

    loginAs(owner, workspace.id);
    expect(await updateProfile({ name: "   ", timezone: "Asia/Jakarta" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    expect(await updateProfile({ name: "Nama", timezone: "Mars/Olympus" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    expect(await updateProfile({ name: "x".repeat(101), timezone: "Asia/Jakarta" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });

    const result = await updateProfile({ name: "  Nama Baru  ", timezone: "Asia/Makassar" });
    expect(result).toEqual({ ok: true, data: { name: "Nama Baru", timezone: "Asia/Makassar" } });

    const updated = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
    expect(updated.name).toBe("Nama Baru");
    expect(updated.timezone).toBe("Asia/Makassar");
    expect(updated.email).toBe(owner.email);
    const untouched = await db.user.findUniqueOrThrow({ where: { id: other.id } });
    expect(untouched.name).toBe(other.name);
    expect(untouched.timezone).toBe("Asia/Jakarta");
  });

  it("updateNotificationPreferences: upsert per user, semua peran boleh, validasi boolean", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Prefs");
    const editor = await addMember(db, workspace.id, "EDITOR", "prefseditor");
    const noPrefsUser = await createUser(db, "NoPrefs", { withPreferences: false });
    await db.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: noPrefsUser.id, role: "EDITOR" },
    });

    loginAs(editor, workspace.id);
    const input = {
      emailOnPublishFailed: false,
      emailOnReconnect: true,
      emailOnApproval: false,
      emailOnInvite: true,
      emailOnProfileReminder: false,
      dailyDigest: true,
    };
    const created = await updateNotificationPreferences(input);
    expect(created).toEqual({ ok: true, data: input });
    let stored = await db.notificationPreference.findUniqueOrThrow({ where: { userId: editor.id } });
    expect(stored).toMatchObject(input);

    const updatedInput = { ...input, emailOnApproval: true, dailyDigest: false };
    expect(await updateNotificationPreferences(updatedInput)).toEqual({
      ok: true,
      data: updatedInput,
    });
    stored = await db.notificationPreference.findUniqueOrThrow({ where: { userId: editor.id } });
    expect(stored).toMatchObject(updatedInput);

    // User tanpa baris preferensi: upsert membuat baris baru dengan nilai yang dikirim.
    loginAs(noPrefsUser, workspace.id);
    expect(await updateNotificationPreferences(input)).toEqual({ ok: true, data: input });
    expect(
      await db.notificationPreference.findUnique({ where: { userId: noPrefsUser.id } }),
    ).not.toBeNull();

    // Owner tidak ikut berubah.
    const ownerPrefs = await db.notificationPreference.findUniqueOrThrow({
      where: { userId: owner.id },
    });
    expect(ownerPrefs.emailOnPublishFailed).toBe(true);
    expect(ownerPrefs.dailyDigest).toBe(false);

    // Validasi tipe.
    expect(
      await updateNotificationPreferences({
        ...input,
        dailyDigest: "yes" as unknown as boolean,
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });

    state.session = null;
    expect(await updateNotificationPreferences(input)).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
  });

  it("updateWorkspaceSettings: hanya Owner/Admin, tulis audit, jadwal UTC tidak berubah", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Workspace");
    const admin = await addMember(db, workspace.id, "ADMIN", "wsadmin");
    const editor = await addMember(db, workspace.id, "EDITOR", "wseditor");
    const approver = await addMember(db, workspace.id, "APPROVER", "wsapprover");

    // Seed jadwal dengan waktu UTC tetap.
    const suffix = randomUUID().slice(0, 8);
    const meta = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta User",
        userTokenCiphertext: "cipher",
        userTokenIv: "iv",
        userTokenTag: "tag",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: meta.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Uji",
        pageTokenCiphertext: "cipher",
        pageTokenIv: "iv",
        pageTokenTag: "tag",
      },
    });
    const content = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Jadwal" },
    });
    const scheduledFor = new Date("2027-01-05T03:15:00.000Z");
    const schedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor,
        createdById: owner.id,
      },
    });

    for (const actor of [editor, approver]) {
      loginAs(actor, workspace.id);
      expect(
        await updateWorkspaceSettings({
          name: "Diubah",
          timezone: "Asia/Jakarta",
          approvalRequired: false,
        }),
      ).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    }

    loginAs(owner, workspace.id);
    expect(
      await updateWorkspaceSettings({ name: "", timezone: "Asia/Jakarta", approvalRequired: false }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(
      await updateWorkspaceSettings({ name: "X", timezone: "Bukan/Zona", approvalRequired: false }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });

    const before = Date.now();
    const result = await updateWorkspaceSettings({
      name: "  Workspace Baru  ",
      timezone: "America/New_York",
      approvalRequired: false,
    });
    expect(result).toEqual({
      ok: true,
      data: {
        id: workspace.id,
        name: "Workspace Baru",
        timezone: "America/New_York",
        approvalRequired: false,
      },
    });

    const stored = await db.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(stored).toMatchObject({
      name: "Workspace Baru",
      timezone: "America/New_York",
      approvalRequired: false,
    });
    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "workspace.settings_updated" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
    expect(audit).toMatchObject({
      actorUserId: owner.id,
      entityType: "workspace",
      entityId: workspace.id,
    });
    expect(audit?.createdAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(audit?.metadata).toMatchObject({
      name: { from: workspace.name, to: "Workspace Baru" },
      timezone: { from: "Asia/Jakarta", to: "America/New_York" },
      approvalRequired: { from: false, to: false },
    });

    // scheduledFor UTC tetap sama persis setelah zona waktu workspace berubah.
    const storedSchedule = await db.pageSchedule.findUniqueOrThrow({ where: { id: schedule.id } });
    expect(storedSchedule.scheduledFor.getTime()).toBe(scheduledFor.getTime());

    // Admin juga boleh mengubah pengaturan workspace.
    loginAs(admin, workspace.id);
    const byAdmin = await updateWorkspaceSettings({
      name: "Workspace Admin",
      timezone: "Asia/Jakarta",
      approvalRequired: false,
    });
    expect(byAdmin.ok).toBe(true);
    expect(
      await db.auditLog.count({
        where: { workspaceId: workspace.id, action: "workspace.settings_updated" },
      }),
    ).toBe(2);
  });

  it("updateWorkspaceSettings: approvalRequired butuh >= 2 anggota, hanya dicek saat transisi ON", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Approval");
    const editor = await addMember(db, workspace.id, "EDITOR", "approvaleditor");
    loginAs(owner, workspace.id);

    // Workspace punya 2 anggota (owner + editor) karena helper addMember di atas.
    // Uji workspace terpisah dengan owner tunggal untuk kondisi gagal.
    const solo = await createWorkspace(db, "Solo");
    loginAs(solo.owner, solo.workspace.id);
    const rejected = await updateWorkspaceSettings({
      name: "Solo Gagal",
      timezone: "Asia/Jakarta",
      approvalRequired: true,
    });
    expect(rejected).toMatchObject({
      ok: false,
      error: { code: "APPROVAL_NEEDS_TWO_MEMBERS" },
    });
    const soloStored = await db.workspace.findUniqueOrThrow({ where: { id: solo.workspace.id } });
    expect(soloStored.name).toBe(solo.workspace.name);
    expect(soloStored.approvalRequired).toBe(false);
    expect(
      await db.auditLog.count({
        where: { workspaceId: solo.workspace.id, action: "workspace.settings_updated" },
      }),
    ).toBe(0);

    // Dengan 2 anggota berhasil.
    loginAs(owner, workspace.id);
    const enabled = await updateWorkspaceSettings({
      name: workspace.name,
      timezone: workspace.timezone,
      approvalRequired: true,
    });
    expect(enabled).toMatchObject({ ok: true, data: { approvalRequired: true } });

    // Setelah aktif, perubahan lain dengan approvalRequired tetap true tidak dicek ulang.
    await db.workspaceMember.deleteMany({ where: { workspaceId: workspace.id, userId: editor.id } });
    loginAs(owner, workspace.id);
    const afterRemoval = await updateWorkspaceSettings({
      name: "Tetap Aktif",
      timezone: "Asia/Makassar",
      approvalRequired: true,
    });
    expect(afterRemoval).toEqual({
      ok: true,
      data: {
        id: workspace.id,
        name: "Tetap Aktif",
        timezone: "Asia/Makassar",
        approvalRequired: true,
      },
    });
    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "workspace.settings_updated" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.metadata).toMatchObject({
      approvalRequired: { from: true, to: true },
      timezone: { from: "Asia/Jakarta", to: "Asia/Makassar" },
    });
  });
});
