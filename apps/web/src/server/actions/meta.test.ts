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
    getPageInfo: vi.fn(),
    listManagedPages: vi.fn(),
  };
});

const meta = await import("@autoposter/meta");
const { selectFacebookPages, syncFacebookPages } = await import("./meta");
const { getPageCandidates, pageCandidatesKey, savePageCandidates } = await import(
  "@/server/meta/page-candidates"
);
const { getRedisConnection } = await import("@autoposter/queue");

const getMeMock = vi.mocked(meta.getMe);
const getPageInfoMock = vi.mocked(meta.getPageInfo);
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

function managedPage(
  fbPageId: string,
  overrides: Partial<ManagedPage> = {},
): ManagedPage {
  return {
    fbPageId,
    name: `Page ${fbPageId}`,
    pictureUrl: null,
    tasks: ["CREATE_CONTENT"],
    canCreateContent: true,
    pageAccessToken: `token-${fbPageId}`,
    ...overrides,
  };
}

function decryptPageToken(page: {
  pageTokenCiphertext: string;
  pageTokenIv: string;
  pageTokenTag: string;
  tokenKeyVersion: number;
}): string {
  return decryptToken({
    ciphertext: page.pageTokenCiphertext,
    iv: page.pageTokenIv,
    authTag: page.pageTokenTag,
    keyVersion: page.tokenKeyVersion,
  });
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
    getPageInfoMock.mockReset();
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

  async function createMetaAccount(
    db: Db,
    workspaceId: string,
    fbUserId = "fb-100",
    options: {
      userToken?: string;
      status?: "CONNECTED" | "NEEDS_RECONNECT" | "REVOKED";
    } = {},
  ) {
    const token = encryptToken(options.userToken ?? "user-token-secret");
    return db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId,
        fbUserName: "Meta Owner",
        userTokenCiphertext: token.ciphertext,
        userTokenIv: token.iv,
        userTokenTag: token.authTag,
        tokenKeyVersion: token.keyVersion,
        status: options.status ?? "CONNECTED",
      },
    });
  }

  async function createPage(
    db: Db,
    input: {
      workspaceId: string;
      metaAccountId: string;
      fbPageId: string;
      name?: string;
      tasks?: string[];
      token?: string;
      status?: "CONNECTED" | "NEEDS_RECONNECT" | "DISABLED";
      pictureUrl?: string | null;
    },
  ) {
    const encrypted = encryptToken(input.token ?? `token-${input.fbPageId}`);
    return db.facebookPage.create({
      data: {
        workspaceId: input.workspaceId,
        metaAccountId: input.metaAccountId,
        fbPageId: input.fbPageId,
        name: input.name ?? `Page ${input.fbPageId}`,
        pictureUrl: input.pictureUrl ?? null,
        tasks: input.tasks ?? ["CREATE_CONTENT"],
        pageTokenCiphertext: encrypted.ciphertext,
        pageTokenIv: encrypted.iv,
        pageTokenTag: encrypted.authTag,
        tokenKeyVersion: encrypted.keyVersion,
        status: input.status ?? "CONNECTED",
      },
    });
  }

  it("selectFacebookPages: validasi izin/input, tolak Halaman tanpa CREATE_CONTENT, tolak Halaman workspace lain (409), reconnect Halaman, dan tolak Halaman ke-6", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Select");
    const otherWs = await createWorkspace(db, "Other");
    const metaAcc = await createMetaAccount(db, workspace.id, "fb-select");
    const revokedAcc = await createMetaAccount(db, workspace.id, "fb-revoked", {
      status: "REVOKED",
    });
    const otherMetaAcc = await createMetaAccount(db, otherWs.workspace.id, "fb-other");
    const editor = await createUser(db, "Editor");
    await db.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: editor.id, role: "EDITOR" },
    });

    const reactivated = await createPage(db, {
      workspaceId: workspace.id,
      metaAccountId: metaAcc.id,
      fbPageId: "p-react",
      name: "Nama Lama",
      token: "old-token-react",
      status: "DISABLED",
    });
    await createPage(db, {
      workspaceId: otherWs.workspace.id,
      metaAccountId: otherMetaAcc.id,
      fbPageId: "p-other-ws",
      name: "Milik Workspace Lain",
    });

    const allCandidates: ManagedPage[] = [
      managedPage("p-react", {
        name: "Halaman Reaktivasi",
        pictureUrl: "https://img.test/react.png",
        tasks: ["CREATE_CONTENT", "MANAGE"],
        pageAccessToken: "react-token-baru",
      }),
      managedPage("p-eligible-1", {
        name: "Eligible Satu",
        pictureUrl: "https://img.test/1.png",
        tasks: ["CREATE_CONTENT", "MANAGE"],
        pageAccessToken: "page-token-secret-1",
      }),
      managedPage("p-eligible-2", {
        name: "Eligible Dua",
        pageAccessToken: "page-token-secret-2",
      }),
      managedPage("p-ineligible", {
        name: "Tanpa Izin",
        tasks: ["ANALYZE"],
        canCreateContent: false,
        pageAccessToken: "page-token-ineligible",
      }),
      managedPage("p-other-ws", {
        name: "Milik Workspace Lain",
        pageAccessToken: "page-token-other",
      }),
      managedPage("p-3", { pageAccessToken: "token-p3" }),
      managedPage("p-4", { pageAccessToken: "token-p4" }),
      managedPage("p-5", { pageAccessToken: "token-p5" }),
    ];
    await savePageCandidates(workspace.id, metaAcc.id, allCandidates);

    // Tamu & Editor ditolak
    const guestRes = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-eligible-1"],
    });
    expect(guestRes).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });

    loginAs(editor, workspace.id);
    expect(
      await selectFacebookPages({ metaAccountId: metaAcc.id, fbPageIds: ["p-eligible-1"] }),
    ).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(await syncFacebookPages()).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });

    loginAs(owner, workspace.id);

    // Validasi input dan akun
    expect(
      await selectFacebookPages({ metaAccountId: "bukan-uuid", fbPageIds: ["p-eligible-1"] }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(
      await selectFacebookPages({ metaAccountId: metaAcc.id, fbPageIds: [] }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
    expect(
      await selectFacebookPages({
        metaAccountId: otherMetaAcc.id,
        fbPageIds: ["p-eligible-1"],
      }),
    ).toMatchObject({ ok: false, error: { code: "META_ACCOUNT_NOT_FOUND" } });
    expect(
      await selectFacebookPages({
        metaAccountId: revokedAcc.id,
        fbPageIds: ["p-eligible-1"],
      }),
    ).toMatchObject({ ok: false, error: { code: "META_ACCOUNT_NOT_FOUND" } });
    expect(
      await selectFacebookPages({ metaAccountId: metaAcc.id, fbPageIds: ["p-tidak-ada"] }),
    ).toMatchObject({ ok: false, error: { code: "PAGE_NOT_FOUND" } });

    // Halaman tanpa CREATE_CONTENT ditolak
    expect(
      await selectFacebookPages({ metaAccountId: metaAcc.id, fbPageIds: ["p-ineligible"] }),
    ).toMatchObject({ ok: false, error: { code: "PAGE_NOT_ELIGIBLE" } });

    // Halaman milik workspace lain ditolak 409 PAGE_ALREADY_CONNECTED
    expect(
      await selectFacebookPages({ metaAccountId: metaAcc.id, fbPageIds: ["p-other-ws"] }),
    ).toMatchObject({ ok: false, error: { code: "PAGE_ALREADY_CONNECTED" } });

    // Reconnect Halaman DISABLED milik workspace sendiri -> aktif kembali, connectedAt dipertahankan
    const reactRes = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-react"],
    });
    expect(reactRes).toMatchObject({ ok: true, data: { activePageCount: 1 } });
    const storedReact = await db.facebookPage.findUniqueOrThrow({
      where: { fbPageId: "p-react" },
    });
    expect(storedReact.id).toBe(reactivated.id);
    expect(storedReact.status).toBe("CONNECTED");
    expect(storedReact.name).toBe("Halaman Reaktivasi");
    expect(storedReact.connectedAt.getTime()).toBe(reactivated.connectedAt.getTime());
    expect(storedReact.lastSyncedAt).not.toBeNull();
    expect(decryptPageToken(storedReact)).toBe("react-token-baru");

    // Sukses pilih 2 Halaman baru + token terenkripsi + metadata + audit
    const successRes = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-eligible-1", "p-eligible-2"],
    });
    expect(successRes).toMatchObject({ ok: true, data: { activePageCount: 3 } });
    if (!successRes.ok) return;
    expect(successRes.data.pages).toHaveLength(2);
    expect(JSON.stringify(successRes.data)).not.toContain("page-token-secret");

    const storedPage = await db.facebookPage.findUniqueOrThrow({
      where: { fbPageId: "p-eligible-1" },
    });
    expect(storedPage.status).toBe("CONNECTED");
    expect(storedPage.name).toBe("Eligible Satu");
    expect(storedPage.pictureUrl).toBe("https://img.test/1.png");
    expect(storedPage.tasks).toEqual(["CREATE_CONTENT", "MANAGE"]);
    expect(storedPage.connectedAt).toBeInstanceOf(Date);
    expect(storedPage.lastSyncedAt).not.toBeNull();
    expect(storedPage.pageTokenCiphertext).not.toContain("page-token-secret-1");
    expect(decryptPageToken(storedPage)).toBe("page-token-secret-1");

    const selectAudit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "meta.page_selected" },
      orderBy: { createdAt: "desc" },
    });
    expect(selectAudit).not.toBeNull();
    expect(selectAudit?.entityType).toBe("meta_account");
    expect(selectAudit?.entityId).toBe(metaAcc.id);
    expect(selectAudit?.actorUserId).toBe(owner.id);
    expect(selectAudit?.metadata).toMatchObject({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-eligible-1", "p-eligible-2"],
      pageCount: 2,
    });
    expect(JSON.stringify(selectAudit?.metadata)).not.toContain("page-token-secret");

    // Total aktif 3 + p-3 + p-4 = 5 masih boleh
    const fiveRes = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-3", "p-4"],
    });
    expect(fiveRes).toMatchObject({ ok: true, data: { activePageCount: 5 } });

    // Halaman ke-6 ditolak
    const sixthRes = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-5"],
    });
    expect(sixthRes).toMatchObject({ ok: false, error: { code: "PAGE_LIMIT_REACHED" } });
    expect(
      await db.facebookPage.count({
        where: {
          workspaceId: workspace.id,
          status: { in: ["CONNECTED", "NEEDS_RECONNECT"] },
        },
      }),
    ).toBe(5);
    expect(
      await db.facebookPage.findUnique({ where: { fbPageId: "p-5" } }),
    ).toBeNull();
    // Halaman workspace lain tidak tersentuh
    const otherPage = await db.facebookPage.findUniqueOrThrow({
      where: { fbPageId: "p-other-ws" },
    });
    expect(otherPage.workspaceId).toBe(otherWs.workspace.id);
    expect(otherPage.status).toBe("CONNECTED");
  });

  it("selectFacebookPages mengambil ulang daftar Halaman memakai token user bila kandidat Redis kedaluwarsa", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Refresh");
    const metaAcc = await createMetaAccount(db, workspace.id, "fb-refresh", {
      userToken: "user-token-secret",
    });

    await savePageCandidates(workspace.id, metaAcc.id, [
      managedPage("p-refresh", { name: "Nama Lama", pageAccessToken: "stale-token" }),
    ]);
    const redis = getRedisConnection();
    const key = pageCandidatesKey(workspace.id, metaAcc.id);
    await redis.pexpire(key, 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await redis.get(key)).toBeNull();

    const freshPages = [
      managedPage("p-refresh", {
        name: "Nama Segar",
        pictureUrl: "https://img.test/refresh.png",
        tasks: ["CREATE_CONTENT", "MANAGE"],
        pageAccessToken: "fresh-page-token",
      }),
    ];
    listPagesMock.mockResolvedValue(freshPages);

    loginAs(owner, workspace.id);
    const result = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-refresh"],
    });
    expect(result).toMatchObject({ ok: true, data: { activePageCount: 1 } });
    expect(listPagesMock).toHaveBeenCalledWith("user-token-secret");

    const stored = await db.facebookPage.findUniqueOrThrow({
      where: { fbPageId: "p-refresh" },
    });
    expect(stored.name).toBe("Nama Segar");
    expect(decryptPageToken(stored)).toBe("fresh-page-token");
    expect(await getPageCandidates(workspace.id, metaAcc.id)).toEqual(freshPages);

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "meta.page_selected" },
    });
    expect(audit).not.toBeNull();
  });

  it("selectFacebookPages memetakan error AUTH saat refresh kandidat menjadi META_AUTH_ERROR", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "RefreshAuth");
    const metaAcc = await createMetaAccount(db, workspace.id, "fb-refresh-auth");
    listPagesMock.mockRejectedValue(
      new meta.MetaApiError("access token invalid", {
        httpStatus: 400,
        code: 190,
        requestSent: true,
      }),
    );
    loginAs(owner, workspace.id);

    const result = await selectFacebookPages({
      metaAccountId: metaAcc.id,
      fbPageIds: ["p-refresh-auth"],
    });
    expect(result).toMatchObject({ ok: false, error: { code: "META_AUTH_ERROR" } });
    expect(await db.facebookPage.count({ where: { workspaceId: workspace.id } })).toBe(0);
  });

  it("syncFacebookPages memperbarui metadata & token, menandai NEEDS_RECONNECT (task hilang, halaman absen, token kosong), memulihkan Halaman/akun, dan tidak menyentuh DISABLED", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Sync");
    const metaAcc = await createMetaAccount(db, workspace.id, "fb-sync", {
      userToken: "user-token-secret",
      status: "NEEDS_RECONNECT",
    });

    const pageValid = await createPage(db, {
      workspaceId: workspace.id,
      metaAccountId: metaAcc.id,
      fbPageId: "p-valid",
      name: "Nama Lama",
      token: "old-valid-token",
    });
    await createPage(db, {
      workspaceId: workspace.id,
      metaAccountId: metaAcc.id,
      fbPageId: "p-recover",
      status: "NEEDS_RECONNECT",
      token: "old-recover-token",
    });
    await createPage(db, {
      workspaceId: workspace.id,
      metaAccountId: metaAcc.id,
      fbPageId: "p-no-task",
    });
    await createPage(db, {
      workspaceId: workspace.id,
      metaAccountId: metaAcc.id,
      fbPageId: "p-missing",
    });
    await createPage(db, {
      workspaceId: workspace.id,
      metaAccountId: metaAcc.id,
      fbPageId: "p-empty-token",
    });
    await createPage(db, {
      workspaceId: workspace.id,
      metaAccountId: metaAcc.id,
      fbPageId: "p-invalid-token",
    });
    const disabledPage = await createPage(db, {
      workspaceId: workspace.id,
      metaAccountId: metaAcc.id,
      fbPageId: "p-disabled",
      name: "Disabled Tetap",
      status: "DISABLED",
      token: "disabled-token-lama",
    });

    const freshPages: ManagedPage[] = [
      managedPage("p-valid", {
        name: "Nama Baru",
        pictureUrl: "https://img.test/baru.png",
        tasks: ["CREATE_CONTENT", "MANAGE"],
        pageAccessToken: "fresh-valid-token",
      }),
      managedPage("p-recover", {
        pageAccessToken: "fresh-recover-token",
      }),
      managedPage("p-no-task", {
        tasks: ["ANALYZE"],
        canCreateContent: false,
        pageAccessToken: "fresh-no-task-token",
      }),
      managedPage("p-empty-token", {
        pageAccessToken: "   ",
      }),
      managedPage("p-invalid-token", {
        pageAccessToken: "fresh-invalid-token",
      }),
      managedPage("p-disabled", {
        name: "Coba Aktifkan",
        pageAccessToken: "fresh-disabled-token",
      }),
    ];
    getMeMock.mockResolvedValue({ fbUserId: "fb-sync", name: "Meta Owner" });
    listPagesMock.mockResolvedValue(freshPages);
    getPageInfoMock.mockImplementation(async ({ pageId }) => {
      const page = freshPages.find((item) => item.fbPageId === pageId);
      if (!page) {
        throw new meta.MetaApiError("Halaman tidak ditemukan", {
          httpStatus: 404,
          requestSent: true,
        });
      }
      if (page.fbPageId === "p-invalid-token") {
        throw new meta.MetaApiError("Invalid OAuth access token", {
          httpStatus: 400,
          code: 190,
          requestSent: true,
        });
      }
      return {
        fbPageId: page.fbPageId,
        name: page.name,
        pictureUrl: page.pictureUrl,
        tasks: page.tasks,
        canCreateContent: page.tasks.includes("CREATE_CONTENT"),
      };
    });

    loginAs(owner, workspace.id);
    const result = await syncFacebookPages();
    expect(result).toMatchObject({
      ok: true,
      data: {
        accountsChecked: 1,
        accountsNeedsReconnect: 0,
        pagesUpdated: 2,
        pagesNeedsReconnect: 4,
        pagesRecovered: 1,
        failedAccounts: 0,
      },
    });
    expect(getMeMock).toHaveBeenCalledWith("user-token-secret");
    expect(listPagesMock).toHaveBeenCalledWith("user-token-secret");
    expect(getPageInfoMock).toHaveBeenCalledWith({
      pageId: "p-valid",
      accessToken: "fresh-valid-token",
    });

    const updatedAccount = await db.metaAccount.findUniqueOrThrow({
      where: { id: metaAcc.id },
    });
    expect(updatedAccount.status).toBe("CONNECTED");

    const valid = await db.facebookPage.findUniqueOrThrow({ where: { id: pageValid.id } });
    expect(valid.name).toBe("Nama Baru");
    expect(valid.pictureUrl).toBe("https://img.test/baru.png");
    expect(valid.tasks).toEqual(["CREATE_CONTENT", "MANAGE"]);
    expect(valid.status).toBe("CONNECTED");
    expect(valid.lastSyncedAt).not.toBeNull();
    expect(valid.pageTokenCiphertext).not.toContain("fresh-valid-token");
    expect(decryptPageToken(valid)).toBe("fresh-valid-token");

    const recovered = await db.facebookPage.findUniqueOrThrow({
      where: { fbPageId: "p-recover" },
    });
    expect(recovered.status).toBe("CONNECTED");
    expect(decryptPageToken(recovered)).toBe("fresh-recover-token");

    for (const fbPageId of ["p-no-task", "p-missing", "p-empty-token", "p-invalid-token"]) {
      const page = await db.facebookPage.findUniqueOrThrow({ where: { fbPageId } });
      expect(page.status, fbPageId).toBe("NEEDS_RECONNECT");
    }

    const disabled = await db.facebookPage.findUniqueOrThrow({
      where: { id: disabledPage.id },
    });
    expect(disabled.status).toBe("DISABLED");
    expect(disabled.name).toBe("Disabled Tetap");
    expect(disabled.pageTokenCiphertext).toBe(disabledPage.pageTokenCiphertext);
    expect(disabled.lastSyncedAt).toBeNull();

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "meta.pages_synced" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
    expect(audit?.entityType).toBe("workspace");
    expect(audit?.entityId).toBe(workspace.id);
    expect(audit?.actorUserId).toBe(owner.id);
    expect(audit?.metadata).toMatchObject({
      accountsChecked: 1,
      pagesUpdated: 2,
      pagesNeedsReconnect: 4,
      pagesRecovered: 1,
    });
    expect(JSON.stringify(audit?.metadata)).not.toContain("token");

    // Sinkronisasi ulang: Halaman yang kembali valid dipulihkan ke CONNECTED
    freshPages[2] = managedPage("p-no-task", { pageAccessToken: "recovered-token" });
    const second = await syncFacebookPages();
    expect(second).toMatchObject({
      ok: true,
      data: { pagesUpdated: 3, pagesRecovered: 1, pagesNeedsReconnect: 3 },
    });
    const recoveredAgain = await db.facebookPage.findUniqueOrThrow({
      where: { fbPageId: "p-no-task" },
    });
    expect(recoveredAgain.status).toBe("CONNECTED");
    expect(decryptPageToken(recoveredAgain)).toBe("recovered-token");
  });

  it("syncFacebookPages: error AUTH menandai akun NEEDS_RECONNECT, error transient dicatat tanpa mengubah akun", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "SyncErrors");
    const authAccount = await createMetaAccount(db, workspace.id, "fb-auth", {
      userToken: "token-auth",
    });
    const retryAccount = await createMetaAccount(db, workspace.id, "fb-retry", {
      userToken: "token-retry",
    });
    await createPage(db, {
      workspaceId: workspace.id,
      metaAccountId: authAccount.id,
      fbPageId: "p-auth",
    });
    await createPage(db, {
      workspaceId: workspace.id,
      metaAccountId: retryAccount.id,
      fbPageId: "p-retry",
    });

    getMeMock.mockImplementation(async (token: string) => {
      if (token === "token-auth") {
        throw new meta.MetaApiError("token invalid", {
          httpStatus: 400,
          code: 190,
          requestSent: true,
        });
      }
      throw new meta.MetaApiError("upstream unavailable", {
        httpStatus: 503,
        requestSent: true,
      });
    });

    loginAs(owner, workspace.id);
    const result = await syncFacebookPages();
    expect(result).toMatchObject({
      ok: true,
      data: {
        accountsChecked: 2,
        accountsNeedsReconnect: 1,
        failedAccounts: 1,
        pagesUpdated: 0,
      },
    });
    expect(listPagesMock).not.toHaveBeenCalled();

    const storedAuth = await db.metaAccount.findUniqueOrThrow({
      where: { id: authAccount.id },
    });
    expect(storedAuth.status).toBe("NEEDS_RECONNECT");
    const storedRetry = await db.metaAccount.findUniqueOrThrow({
      where: { id: retryAccount.id },
    });
    expect(storedRetry.status).toBe("CONNECTED");
    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "meta.pages_synced" },
    });
    expect(audit).not.toBeNull();
  });
});
