import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { decryptToken, encryptToken } from "@autoposter/core";
import type { ManagedPage } from "@autoposter/meta";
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

vi.mock("@autoposter/meta", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@autoposter/meta")>();
  return {
    ...actual,
    getMe: vi.fn(),
    listManagedPages: vi.fn(),
  };
});

const meta = await import("@autoposter/meta");
const { selectFacebookPages, syncFacebookPages } = await import("./meta");
const { savePageCandidates } = await import("@/server/meta/page-candidates");
const { getRedisConnection } = await import("@autoposter/queue");

const getMeMock = vi.mocked(meta.getMe);
const listPagesMock = vi.mocked(meta.listManagedPages);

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

describeIntegration("Server Actions Meta T-32 (Postgres + Redis nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  afterAll(async () => {
    if (createdUserIds.length === 0 && createdWorkspaceIds.length === 0) return;
    if (hasRedis && createdWorkspaceIds.length > 0) {
      const redis = getRedisConnection();
      for (const workspaceId of createdWorkspaceIds) {
        const keys = await redis.keys(`meta:oauth:${workspaceId}:*`);
        if (keys.length > 0) await redis.del(...keys);
      }
    }
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  beforeEach(() => {
    state.session = null;
    state.headers = new Headers();
    getMeMock.mockReset();
    listPagesMock.mockReset();
  });

  async function createUser(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `meta-actions-${label.toLowerCase()}-${suffix}@example.test`,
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

  async function createMetaAccount(db: Db, workspaceId: string, fbUserId = "fb-100") {
    const token = encryptToken("user-token-secret");
    return db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId,
        fbUserName: "Meta Owner",
        userTokenCiphertext: token.ciphertext,
        userTokenIv: token.iv,
        userTokenTag: token.authTag,
        tokenKeyVersion: token.keyVersion,
        status: "CONNECTED",
      },
    });
  }

  it("selectFacebookPages: validasi task CREATE_CONTENT, 409 halaman workspace lain, dan limit 5 halaman", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Select");
    const otherWs = await createWorkspace(db, "Other");
    const metaAcc = await createMetaAccount(db, workspace.id, "fb-select");
    const otherMetaAcc = await createMetaAccount(db, otherWs.workspace.id, "fb-other");

    loginAs(owner, workspace.id);

    const candidates: ManagedPage[] = [
      {
        fbPageId: "p-eligible-1",
        name: "Eligible Satu",
        pictureUrl: "https://img.test/1.png",
        tasks: ["CREATE_CONTENT", "MANAGE"],
        canCreateContent: true,
        pageAccessToken: "page-token-secret-1",
      },
      {
        fbPageId: "p-eligible-2",
        name: "Eligible Dua",
        pictureUrl: null,
        tasks: ["CREATE_CONTENT"],
        canCreateContent: true,
        pageAccessToken: "page-token-secret-2",
      },
      {
        fbPageId: "p-ineligible",
        name: "Tanpa Izin",
        pictureUrl: null,
        tasks: ["ANALYZE"],
        canCreateContent: false,
        pageAccessToken: "page-token-ineligible",
      },
      {
        fbPageId: "p-other-ws",
        name: "Milik Workspace Lain",
        pictureUrl: null,
        tasks: ["CREATE_CONTENT"],
        canCreateContent: true,
        pageAccessToken: "page-token-other",
      },
    ];

    await savePageCandidates(workspace.id, metaAcc.id, candidates);
    await savePageCandidates(otherWs.workspace.id, otherMetaAcc.id, candidates);

    // Hubungkan Halaman ke workspace lain terlebih dahulu
    await db.facebookPage.create({
      data: {
        workspaceId: otherWs.workspace.id,
        metaAccountId: otherMetaAcc.id,
        fbPageId: "p-other-ws",
        name: "Milik Workspace Lain",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });

    // 1. Halaman tanpa CREATE_CONTENT ditolak PAGE_NOT_ELIGIBLE
    const ineligibleRes = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-ineligible"],
    });
    expect(ineligibleRes).toMatchObject({ ok: false, error: { code: "PAGE_NOT_ELIGIBLE" } });

    // 2. Halaman milik workspace lain ditolak PAGE_ALREADY_CONNECTED (409)
    const otherRes = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-other-ws"],
    });
    expect(otherRes).toMatchObject({ ok: false, error: { code: "PAGE_ALREADY_CONNECTED" } });

    // 3. Sukses pilih 2 Halaman eligible + token terenkripsi + audit tercatat
    const successRes = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-eligible-1", "p-eligible-2"],
    });
    expect(successRes.ok).toBe(true);
    if (!successRes.ok) return;
    expect(successRes.data.pages).toHaveLength(2);
    expect(successRes.data.activePageCount).toBe(2);

    const storedPage = await db.facebookPage.findUniqueOrThrow({
      where: { fbPageId: "p-eligible-1" },
    });
    expect(storedPage.status).toBe("CONNECTED");
    expect(storedPage.name).toBe("Eligible Satu");
    expect(storedPage.pageTokenCiphertext).not.toContain("page-token-secret-1");
    expect(
      decryptToken({
        ciphertext: storedPage.pageTokenCiphertext,
        iv: storedPage.pageTokenIv,
        authTag: storedPage.pageTokenTag,
        keyVersion: storedPage.tokenKeyVersion,
      }),
    ).toBe("page-token-secret-1");

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "meta.page_selected" },
    });
    expect(audit).not.toBeNull();

    // 4. Batas maksimal 5 halaman aktif ditegakkan
    // Tambah 3 lagi lewat kandidat tambahan
    const moreCandidates: ManagedPage[] = [
      { fbPageId: "p-3", name: "P3", pictureUrl: null, tasks: ["CREATE_CONTENT"], canCreateContent: true, pageAccessToken: "t3" },
      { fbPageId: "p-4", name: "P4", pictureUrl: null, tasks: ["CREATE_CONTENT"], canCreateContent: true, pageAccessToken: "t4" },
      { fbPageId: "p-5", name: "P5", pictureUrl: null, tasks: ["CREATE_CONTENT"], canCreateContent: true, pageAccessToken: "t5" },
      { fbPageId: "p-6", name: "P6", pictureUrl: null, tasks: ["CREATE_CONTENT"], canCreateContent: true, pageAccessToken: "t6" },
    ];
    await savePageCandidates(workspace.id, metaAcc.id, moreCandidates);

    const limitRes = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-3", "p-4", "p-5", "p-6"], // total jadi 6 (2 lama + 4 baru)
    });
    expect(limitRes).toMatchObject({ ok: false, error: { code: "PAGE_LIMIT_REACHED" } });
  });

  it("selectFacebookPages merefresh kandidat dari Meta bila Redis kedaluwarsa, dan syncFacebookPages memperbarui metadata/token atau menandai NEEDS_RECONNECT", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Sync");
    const metaAcc = await createMetaAccount(db, workspace.id, "fb-sync");

    loginAs(owner, workspace.id);

    // Masukkan halaman awal ke DB
    await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: metaAcc.id,
        fbPageId: "p-sync-1",
        name: "Nama Lama",
        tasks: ["CREATE_CONTENT"],
        pageTokenCiphertext: "old-c",
        pageTokenIv: "old-i",
        pageTokenTag: "old-t",
        status: "CONNECTED",
      },
    });

    const freshPages: ManagedPage[] = [
      {
        fbPageId: "p-sync-1",
        name: "Nama Baru",
        pictureUrl: "https://img.test/new.png",
        tasks: ["CREATE_CONTENT", "MANAGE"],
        canCreateContent: true,
        pageAccessToken: "new-page-token-secret",
      },
    ];
    getMeMock.mockResolvedValue({ fbUserId: "fb-sync", name: "Meta Owner" });
    listPagesMock.mockResolvedValue(freshPages);

    // Kandidat Redis sengaja kosong (kedaluwarsa)
    const redis = getRedisConnection();
    await redis.del(`meta:oauth:${workspace.id}:${metaAcc.id}`);

    // selectFacebookPages akan otomatis refetch listManagedPages memakai user token akun
    const selectRes = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-sync-1"],
    });
    expect(selectRes.ok).toBe(true);
    expect(listPagesMock).toHaveBeenCalled();

    // Test syncFacebookPages: sinkronisasi memperbarui metadata & token
    const syncRes = await syncFacebookPages();
    expect(syncRes.ok).toBe(true);
    if (!syncRes.ok) return;
    expect(syncRes.data.pagesUpdated).toBe(1);
    expect(syncRes.data.accountsChecked).toBe(1);

    const updatedPage = await db.facebookPage.findUniqueOrThrow({
      where: { fbPageId: "p-sync-1" },
    });
    expect(updatedPage.name).toBe("Nama Baru");
    expect(updatedPage.status).toBe("CONNECTED");
    expect(
      decryptToken({
        ciphertext: updatedPage.pageTokenCiphertext,
        iv: updatedPage.pageTokenIv,
        authTag: updatedPage.pageTokenTag,
        keyVersion: updatedPage.tokenKeyVersion,
      }),
    ).toBe("new-page-token-secret");

    // Test bila halaman kehilangan izin CREATE_CONTENT atau token tidak valid -> NEEDS_RECONNECT
    freshPages[0]!.tasks = ["ANALYZE"]; // hilang CREATE_CONTENT
    const syncInvalidRes = await syncFacebookPages();
    expect(syncInvalidRes.ok).toBe(true);
    if (!syncInvalidRes.ok) return;
    expect(syncInvalidRes.data.pagesNeedsReconnect).toBe(1);

    const reconnectPage = await db.facebookPage.findUniqueOrThrow({
      where: { fbPageId: "p-sync-1" },
    });
    expect(reconnectPage.status).toBe("NEEDS_RECONNECT");

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "meta.pages_synced" },
    });
    expect(audit).not.toBeNull();
  });
});
