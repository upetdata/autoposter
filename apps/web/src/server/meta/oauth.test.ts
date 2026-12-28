import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { decryptToken } from "@autoposter/core";
import type { ManagedPage } from "@autoposter/meta";
import type { AuthSessionData } from "@/server/auth/guards";

loadRootEnv(process.cwd());
if (!process.env.BETTER_AUTH_SECRET) {
  process.env.BETTER_AUTH_SECRET = "test-secret-oauth-state-1234567890";
}

const state = vi.hoisted(() => ({
  session: null as AuthSessionData | null,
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
  headers: async () => new Headers(),
}));

vi.mock("@autoposter/meta", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@autoposter/meta")>();
  return {
    ...actual,
    exchangeCodeForLongLivedUserToken: vi.fn(),
    getMe: vi.fn(),
    listManagedPages: vi.fn(),
  };
});

const meta = await import("@autoposter/meta");
const { GET: startOAuth } = await import("@/app/api/meta/oauth/start/route");
const { GET: callbackOAuth } = await import("@/app/api/meta/oauth/callback/route");
const {
  META_OAUTH_STATE_COOKIE,
  META_OAUTH_STATE_TTL_SECONDS,
  createMetaOAuthState,
  verifyMetaOAuthState,
} = await import("./oauth-state");
const { getPageCandidates, pageCandidatesKey } = await import("./page-candidates");
const { getRedisConnection } = await import("@autoposter/queue");

const exchangeMock = vi.mocked(meta.exchangeCodeForLongLivedUserToken);
const getMeMock = vi.mocked(meta.getMe);
const listPagesMock = vi.mocked(meta.listManagedPages);

function makeSession(
  user: { id: string; name: string; email: string },
  options: { emailVerified?: boolean } = {},
): AuthSessionData {
  const now = Date.now();
  return {
    session: {
      id: randomUUID(),
      token: `token-${user.id}`,
      userId: user.id,
      createdAt: new Date(now - 60_000),
      expiresAt: new Date(now + 7 * 24 * 60 * 60 * 1000),
    },
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: options.emailVerified ?? true,
    },
  };
}

function setCookieHeaders(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
}

function findSetCookie(response: Response, name: string): { raw: string; value: string } | null {
  const raw = setCookieHeaders(response).find((header) => header.startsWith(`${name}=`));
  if (!raw) return null;
  const rawValue = raw.slice(name.length + 1).split(";")[0] ?? "";
  let value = rawValue;
  try {
    value = decodeURIComponent(rawValue);
  } catch {
    // biarkan nilai mentah
  }
  return { raw, value };
}

function expectStateCookieCleared(response: Response): void {
  const cleared = findSetCookie(response, META_OAUTH_STATE_COOKIE);
  expect(cleared).not.toBeNull();
  expect(cleared?.value).toBe("");
  expect(cleared?.raw).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i);
}

async function startRequest(
  user: { id: string; name: string; email: string },
  workspaceId: string,
): Promise<Response> {
  state.session = makeSession(user);
  return startOAuth(
    new Request(
      `http://localhost:3000/api/meta/oauth/start?workspaceId=${encodeURIComponent(workspaceId)}`,
      { headers: { cookie: `autoposter.workspace=${workspaceId}` } },
    ),
  );
}

function callbackRequest(input: {
  state?: string;
  code?: string;
  error?: string;
  cookieValue?: string;
}): Request {
  const url = new URL("http://localhost:3000/api/meta/oauth/callback");
  if (input.code !== undefined) url.searchParams.set("code", input.code);
  if (input.error !== undefined) url.searchParams.set("error", input.error);
  if (input.state !== undefined) url.searchParams.set("state", input.state);
  return new Request(url, {
    headers: input.cookieValue
      ? { cookie: `${META_OAUTH_STATE_COOKIE}=${encodeURIComponent(input.cookieValue)}` }
      : {},
  });
}

describe("state OAuth Meta", () => {
  it("membuat state bertanda tangan dan memverifikasi nonce, user, expiry", () => {
    const now = Date.UTC(2026, 11, 28, 10, 0, 0);
    const created = createMetaOAuthState({
      workspaceId: "ws-1",
      userId: "user-1",
      now,
    });

    expect(created.state).toMatchObject({
      nonce: created.nonce,
      workspaceId: "ws-1",
      userId: "user-1",
      exp: now + META_OAUTH_STATE_TTL_SECONDS * 1000,
    });
    expect(
      verifyMetaOAuthState({
        cookieValue: created.cookieValue,
        returnedState: created.nonce,
        userId: "user-1",
        now,
      }),
    ).toEqual(created.state);

    const base = {
      cookieValue: created.cookieValue,
      returnedState: created.nonce,
      userId: "user-1",
      now,
    };
    expect(verifyMetaOAuthState({ ...base, returnedState: "nonce-lain" })).toBeNull();
    expect(verifyMetaOAuthState({ ...base, userId: "user-2" })).toBeNull();
    expect(verifyMetaOAuthState({ ...base, cookieValue: undefined })).toBeNull();
    expect(verifyMetaOAuthState({ ...base, returnedState: null })).toBeNull();
    expect(
      verifyMetaOAuthState({
        ...base,
        now: now + META_OAUTH_STATE_TTL_SECONDS * 1000 + 1,
      }),
    ).toBeNull();
    const tampered = `${created.cookieValue.slice(0, -1)}${
      created.cookieValue.endsWith("A") ? "B" : "A"
    }`;
    expect(verifyMetaOAuthState({ ...base, cookieValue: tampered })).toBeNull();
  });
});

const hasDatabase = Boolean(process.env.DATABASE_URL);
const hasRedis = Boolean(process.env.REDIS_URL);
const describeIntegration = hasDatabase && hasRedis ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeIntegration("Route OAuth Meta T-31 (Postgres + Redis nyata)", () => {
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
    exchangeMock.mockReset();
    getMeMock.mockReset();
    listPagesMock.mockReset();
  });

  async function createUser(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `meta-oauth-${label.toLowerCase()}-${suffix}@example.test`,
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

  async function addMember(
    db: Db,
    workspaceId: string,
    role: "ADMIN" | "EDITOR",
    label: string,
  ) {
    const user = await createUser(db, label);
    await db.workspaceMember.create({ data: { workspaceId, userId: user.id, role } });
    return user;
  }

  async function createMetaAccount(
    db: Db,
    workspaceId: string,
    fbUserId: string,
    status: "CONNECTED" | "NEEDS_RECONNECT" | "REVOKED" = "CONNECTED",
  ) {
    return db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId,
        fbUserName: `Meta ${fbUserId}`,
        userTokenCiphertext: "cipher",
        userTokenIv: "iv",
        userTokenTag: "tag",
        tokenKeyVersion: 1,
        status,
      },
    });
  }

  function mockSuccessfulMeta(): ManagedPage[] {
    const pages: ManagedPage[] = [
      {
        fbPageId: "page-1",
        name: "Halaman Satu",
        pictureUrl: "https://img.test/page-1.png",
        tasks: ["CREATE_CONTENT", "MANAGE"],
        canCreateContent: true,
        pageAccessToken: "page-token-secret-1",
      },
      {
        fbPageId: "page-2",
        name: "Halaman Dua",
        pictureUrl: null,
        tasks: ["ANALYZE"],
        canCreateContent: false,
        pageAccessToken: "page-token-secret-2",
      },
    ];
    exchangeMock.mockResolvedValue({
      accessToken: "long-lived-user-token-secret",
      expiresAt: new Date("2027-01-28T10:00:00.000Z"),
    });
    getMeMock.mockResolvedValue({ fbUserId: "fb-user-101", name: "Budi" });
    listPagesMock.mockResolvedValue(pages);
    return pages;
  }

  it("start mengarahkan ke dialog Meta dengan cookie state HttpOnly, lalu callback menyimpan akun terenkripsi + kandidat + audit", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Happy");

    const startResponse = await startRequest(owner, workspace.id);
    expect(startResponse.status).toBe(302);
    const dialog = new URL(startResponse.headers.get("location")!);
    expect(dialog.origin).toBe("https://www.facebook.com");
    expect(dialog.pathname).toMatch(/^\/v\d+\.\d+\/dialog\/oauth$/);
    expect(dialog.searchParams.get("response_type")).toBe("code");
    expect(dialog.searchParams.get("state")).toBeTruthy();
    const nonce = dialog.searchParams.get("state")!;
    const stateCookie = findSetCookie(startResponse, META_OAUTH_STATE_COOKIE);
    expect(stateCookie).not.toBeNull();
    expect(stateCookie!.value.includes(".")).toBe(true);
    expect(stateCookie!.raw).toMatch(/HttpOnly/i);
    expect(stateCookie!.raw).toMatch(/SameSite=Lax/i);
    expect(stateCookie!.raw).toMatch(/Path=\/api\/meta/i);
    expect(stateCookie!.raw).toMatch(/Max-Age=600/i);

    const pages = mockSuccessfulMeta();
    const callbackResponse = await callbackOAuth(
      callbackRequest({
        code: "auth-code-1",
        state: nonce,
        cookieValue: stateCookie!.value,
      }),
    );

    expect(callbackResponse.status).toBe(302);
    const destination = new URL(callbackResponse.headers.get("location")!);
    expect(destination.pathname).toBe("/pages");
    expect(destination.searchParams.get("connect")).toBe("1");
    const accountId = destination.searchParams.get("account");
    expect(accountId).toMatch(/^[0-9a-f-]{36}$/);
    expectStateCookieCleared(callbackResponse);

    expect(exchangeMock).toHaveBeenCalledWith({ code: "auth-code-1" });
    expect(getMeMock).toHaveBeenCalledWith("long-lived-user-token-secret");
    expect(listPagesMock).toHaveBeenCalledWith("long-lived-user-token-secret");

    const account = await db.metaAccount.findUniqueOrThrow({
      where: { workspaceId_fbUserId: { workspaceId: workspace.id, fbUserId: "fb-user-101" } },
    });
    expect(account.id).toBe(accountId);
    expect(account.status).toBe("CONNECTED");
    expect(account.fbUserName).toBe("Budi");
    expect(account.connectedById).toBe(owner.id);
    expect(account.lastCheckedAt).not.toBeNull();
    expect(account.tokenExpiresAt?.toISOString()).toBe("2027-01-28T10:00:00.000Z");
    expect(account.userTokenCiphertext).not.toContain("long-lived-user-token-secret");
    expect(
      decryptToken({
        ciphertext: account.userTokenCiphertext,
        iv: account.userTokenIv,
        authTag: account.userTokenTag,
        keyVersion: account.tokenKeyVersion,
      }),
    ).toBe("long-lived-user-token-secret");

    const redis = getRedisConnection();
    const key = pageCandidatesKey(workspace.id, account.id);
    const rawCandidates = await redis.get(key);
    expect(rawCandidates).not.toBeNull();
    expect(rawCandidates).not.toContain("page-token-secret-1");
    expect(rawCandidates).not.toContain("page-token-secret-2");
    expect(rawCandidates).not.toContain("long-lived-user-token-secret");
    expect(await getPageCandidates(workspace.id, account.id)).toEqual(pages);
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(600);

    const audit = await db.auditLog.findFirst({
      where: {
        workspaceId: workspace.id,
        action: "meta.connected",
        entityId: account.id,
      },
    });
    expect(audit).not.toBeNull();
    expect(audit?.entityType).toBe("meta_account");
    expect(audit?.actorUserId).toBe(owner.id);
    expect(audit?.metadata).toMatchObject({
      fbUserId: "fb-user-101",
      fbUserName: "Budi",
      pagesFound: 2,
    });
    expect(JSON.stringify(audit?.metadata)).not.toContain("secret");
  });

  it("start menghitung hanya akun aktif: akun ke-4 ditolak, akun REVOKED tidak dihitung", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Limit");
    await createMetaAccount(db, workspace.id, "fb-1");
    await createMetaAccount(db, workspace.id, "fb-2", "NEEDS_RECONNECT");
    await createMetaAccount(db, workspace.id, "fb-3", "REVOKED");

    const allowed = await startRequest(owner, workspace.id);
    expect(allowed.status).toBe(302);
    expect(allowed.headers.get("location")).toContain("facebook.com");
    expect(findSetCookie(allowed, META_OAUTH_STATE_COOKIE)).not.toBeNull();

    await createMetaAccount(db, workspace.id, "fb-4");
    const blocked = await startRequest(owner, workspace.id);
    expect(blocked.status).toBe(302);
    const destination = new URL(blocked.headers.get("location")!);
    expect(destination.pathname).toBe("/pages");
    expect(destination.searchParams.get("error")).toBe("meta_account_limit");
    expect(findSetCookie(blocked, META_OAUTH_STATE_COOKIE)).toBeNull();
  });

  it("start menolak workspace bukan aktif, role non-admin, email belum terverifikasi, dan sesi kosong", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Guard");
    const other = await createWorkspace(db, "Other");
    const editor = await addMember(db, workspace.id, "EDITOR", "Editor");

    state.session = makeSession(owner);
    const mismatch = await startOAuth(
      new Request(
        `http://localhost:3000/api/meta/oauth/start?workspaceId=${other.workspace.id}`,
        { headers: { cookie: `autoposter.workspace=${workspace.id}` } },
      ),
    );
    expect(new URL(mismatch.headers.get("location")!).searchParams.get("error")).toBe(
      "invalid_workspace",
    );
    expect(findSetCookie(mismatch, META_OAUTH_STATE_COOKIE)).toBeNull();

    const editorResponse = await startRequest(editor, workspace.id);
    expect(new URL(editorResponse.headers.get("location")!).searchParams.get("error")).toBe(
      "forbidden",
    );
    expect(findSetCookie(editorResponse, META_OAUTH_STATE_COOKIE)).toBeNull();

    state.session = makeSession(owner, { emailVerified: false });
    const unverified = await startOAuth(
      new Request(
        `http://localhost:3000/api/meta/oauth/start?workspaceId=${workspace.id}`,
        { headers: { cookie: `autoposter.workspace=${workspace.id}` } },
      ),
    );
    expect(new URL(unverified.headers.get("location")!).searchParams.get("error")).toBe(
      "email_not_verified",
    );
    expect(findSetCookie(unverified, META_OAUTH_STATE_COOKIE)).toBeNull();

    state.session = null;
    const anonymous = await startOAuth(
      new Request(`http://localhost:3000/api/meta/oauth/start?workspaceId=${workspace.id}`),
    );
    const login = new URL(anonymous.headers.get("location")!);
    expect(login.pathname).toBe("/login");
    expect(login.searchParams.get("next")).toBe("/pages");
  });

  it("callback menolak state hilang, salah signature, kedaluwarsa, nonce beda, dan user beda tanpa memanggil Meta", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "InvalidState");
    const otherUser = await createUser(db, "otheruser");

    const valid = createMetaOAuthState({ workspaceId: workspace.id, userId: owner.id });
    const expired = createMetaOAuthState({
      workspaceId: workspace.id,
      userId: owner.id,
      now: Date.now() - (META_OAUTH_STATE_TTL_SECONDS + 60) * 1000,
    });
    const forOtherUser = createMetaOAuthState({
      workspaceId: workspace.id,
      userId: otherUser.id,
    });
    const tampered = {
      ...valid,
      cookieValue: `${valid.cookieValue.slice(0, -1)}${
        valid.cookieValue.endsWith("A") ? "B" : "A"
      }`,
    };

    const cases = [
      { cookieValue: undefined, state: valid.nonce, sessionUser: owner },
      { cookieValue: tampered.cookieValue, state: valid.nonce, sessionUser: owner },
      { cookieValue: expired.cookieValue, state: expired.nonce, sessionUser: owner },
      { cookieValue: valid.cookieValue, state: "nonce-salah", sessionUser: owner },
      { cookieValue: forOtherUser.cookieValue, state: forOtherUser.nonce, sessionUser: owner },
    ];

    for (const item of cases) {
      state.session = makeSession(item.sessionUser);
      const response = await callbackOAuth(
        callbackRequest({
          code: "code-1",
          state: item.state,
          cookieValue: item.cookieValue,
        }),
      );
      expect(response.status).toBe(302);
      const destination = new URL(response.headers.get("location")!);
      expect(destination.pathname).toBe("/pages");
      expect(destination.searchParams.get("connect")).toBe("error");
      expect(destination.searchParams.get("reason")).toBe("invalid_state");
      expectStateCookieCleared(response);
    }

    expect(exchangeMock).not.toHaveBeenCalled();
    expect(getMeMock).not.toHaveBeenCalled();
    expect(listPagesMock).not.toHaveBeenCalled();
    expect(
      await db.metaAccount.count({ where: { workspaceId: workspace.id } }),
    ).toBe(0);
    expect(
      await db.auditLog.count({ where: { workspaceId: workspace.id } }),
    ).toBe(0);
  });

  it("callback access_denied / error OAuth tidak menyimpan data dan tidak membocorkan pesan mentah", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Denied");
    const created = createMetaOAuthState({ workspaceId: workspace.id, userId: owner.id });
    state.session = makeSession(owner);

    const denied = await callbackOAuth(
      callbackRequest({
        error: "access_denied",
        state: created.nonce,
        cookieValue: created.cookieValue,
      }),
    );
    const deniedUrl = new URL(denied.headers.get("location")!);
    expect(deniedUrl.pathname).toBe("/pages");
    expect(deniedUrl.searchParams.get("connect")).toBe("error");
    expect(deniedUrl.searchParams.get("reason")).toBe("access_denied");
    expectStateCookieCleared(denied);

    const other = await callbackOAuth(
      callbackRequest({
        error: "internal_detail_rahasia",
        state: created.nonce,
        cookieValue: created.cookieValue,
      }),
    );
    const otherUrl = new URL(other.headers.get("location")!);
    expect(otherUrl.searchParams.get("connect")).toBe("error");
    expect(otherUrl.searchParams.get("reason")).toBe("oauth_error");
    expect(otherUrl.toString()).not.toContain("internal_detail_rahasia");
    expectStateCookieCleared(other);

    expect(exchangeMock).not.toHaveBeenCalled();
    expect(getMeMock).not.toHaveBeenCalled();
    expect(listPagesMock).not.toHaveBeenCalled();
    expect(await db.metaAccount.count({ where: { workspaceId: workspace.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { workspaceId: workspace.id } })).toBe(0);
  });

  it("callback menolak akun ke-4 yang lolos dari start bila kuota terisi sebelum callback selesai", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "RaceLimit");
    await createMetaAccount(db, workspace.id, "fb-1");
    await createMetaAccount(db, workspace.id, "fb-2");

    const startResponse = await startRequest(owner, workspace.id);
    const nonce = new URL(startResponse.headers.get("location")!).searchParams.get("state")!;
    const cookieValue = findSetCookie(startResponse, META_OAUTH_STATE_COOKIE)!.value;

    await createMetaAccount(db, workspace.id, "fb-3");
    exchangeMock.mockResolvedValue({
      accessToken: "long-lived-user-token",
      expiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
    });
    getMeMock.mockResolvedValue({ fbUserId: "fb-user-4", name: "Keempat" });
    listPagesMock.mockResolvedValue([]);

    const response = await callbackOAuth(
      callbackRequest({ code: "code-4", state: nonce, cookieValue }),
    );
    const destination = new URL(response.headers.get("location")!);
    expect(destination.pathname).toBe("/pages");
    expect(destination.searchParams.get("connect")).toBe("error");
    expect(destination.searchParams.get("reason")).toBe("meta_account_limit");
    expectStateCookieCleared(response);

    expect(getMeMock).toHaveBeenCalled();
    expect(listPagesMock).not.toHaveBeenCalled();
    expect(
      await db.metaAccount.count({ where: { workspaceId: workspace.id } }),
    ).toBe(3);
    expect(
      await db.metaAccount.findUnique({
        where: { workspaceId_fbUserId: { workspaceId: workspace.id, fbUserId: "fb-user-4" } },
      }),
    ).toBeNull();
    expect(
      await db.auditLog.count({ where: { workspaceId: workspace.id, action: "meta.connected" } }),
    ).toBe(0);
  });

  it("callback memetakan error AUTH Meta tanpa membocorkan token/pesan internal", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "MetaError");
    const created = createMetaOAuthState({ workspaceId: workspace.id, userId: owner.id });
    state.session = makeSession(owner);
    exchangeMock.mockRejectedValue(
      new meta.MetaApiError("Token secret-code-xyz tidak valid", {
        httpStatus: 400,
        code: 190,
        requestSent: true,
      }),
    );

    const response = await callbackOAuth(
      callbackRequest({
        code: "secret-code-xyz",
        state: created.nonce,
        cookieValue: created.cookieValue,
      }),
    );
    const destination = new URL(response.headers.get("location")!);
    expect(destination.pathname).toBe("/pages");
    expect(destination.searchParams.get("connect")).toBe("error");
    expect(destination.searchParams.get("reason")).toBe("auth");
    expect(destination.toString()).not.toContain("secret-code-xyz");
    expectStateCookieCleared(response);
    expect(await db.metaAccount.count({ where: { workspaceId: workspace.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { workspaceId: workspace.id } })).toBe(0);
  });
});
