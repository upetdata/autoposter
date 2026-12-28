import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@autoposter/config", () => ({
  getEnv: (kind: "common" | "web" | "worker") =>
    kind === "web"
      ? {
          META_APP_ID: "app-123",
          META_APP_SECRET: "secret-xyz",
          META_GRAPH_VERSION: "v27.0",
          META_REDIRECT_URI: "https://app.test/api/meta/oauth/callback",
        }
      : {
          META_APP_ID: "app-123",
          META_APP_SECRET: "secret-xyz",
          META_GRAPH_VERSION: "v27.0",
        },
}));

const {
  META_ERROR_FIXTURES,
  buildLoginUrl,
  classifyMetaError,
  createMockMetaClient,
  exchangeCodeForLongLivedUserToken,
  getMe,
  parseOAuthCallbackError,
} = await import("./index");

afterEach(() => {
  vi.useRealTimers();
});

describe("OAuth Meta T-30", () => {
  it("buildLoginUrl memuat 4 scope, state, client_id, dan redirect URI", () => {
    const url = new URL(buildLoginUrl({ state: "state-abc" }));
    expect(url.origin).toBe("https://www.facebook.com");
    expect(url.pathname).toBe("/v27.0/dialog/oauth");
    expect(url.searchParams.get("client_id")).toBe("app-123");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://app.test/api/meta/oauth/callback",
    );
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("state-abc");
    expect(url.searchParams.get("scope")?.split(",")).toEqual([
      "pages_show_list",
      "pages_read_engagement",
      "pages_manage_posts",
      "publish_video",
    ]);
    expect(() => buildLoginUrl({ state: "  " })).toThrow();
  });

  it("menukar code 2 langkah menjadi long-lived token dengan expiresAt", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-12-28T10:00:00.000Z");
    vi.setSystemTime(now);
    const { client, calls } = createMockMetaClient(
      [
        { status: 200, body: { access_token: "short-token", expires_in: 3600 } },
        { status: 200, body: { access_token: "long-lived-token", expires_in: 5_184_000 } },
      ],
      { graphVersion: "v27.0" },
    );

    const result = await exchangeCodeForLongLivedUserToken({ code: "auth-code-1" }, client);

    expect(result).toEqual({
      accessToken: "long-lived-token",
      expiresAt: new Date(now.getTime() + 5_184_000 * 1000),
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain("/v27.0/oauth/access_token");
    expect(calls[0]!.query).toMatchObject({
      client_id: "app-123",
      redirect_uri: "https://app.test/api/meta/oauth/callback",
      client_secret: "[redacted]",
      code: "[redacted]",
    });
    expect(calls[1]!.query).toMatchObject({
      grant_type: "fb_exchange_token",
      client_id: "app-123",
      client_secret: "[redacted]",
      fb_exchange_token: "[redacted]",
    });
    const dumped = JSON.stringify(calls);
    expect(dumped).not.toContain("secret-xyz");
    expect(dumped).not.toContain("short-token");
    expect(dumped).not.toContain("auth-code-1");
  });

  it("token tidak valid / code ditolak menghasilkan MetaApiError terklasifikasi", async () => {
    const { client } = createMockMetaClient(META_ERROR_FIXTURES.auth, { graphVersion: "v27.0" });
    const error = await exchangeCodeForLongLivedUserToken({ code: "code" }, client).catch(
      (caught: unknown) => caught,
    );
    expect(classifyMetaError(error)).toBe("AUTH");

    const { client: meClient } = createMockMetaClient(META_ERROR_FIXTURES.auth, {
      graphVersion: "v27.0",
    });
    const meError = await getMe("token-invalid", meClient).catch((caught: unknown) => caught);
    expect(classifyMetaError(meError)).toBe("AUTH");
    expect((meError as Error).message).not.toContain("token-invalid");
  });

  it("parseOAuthCallbackError memetakan access_denied tanpa membocorkan secret", () => {
    expect(parseOAuthCallbackError({})).toBeNull();
    const denied = parseOAuthCallbackError({
      error: "access_denied",
      error_reason: "user_denied",
    });
    expect(denied).not.toBeNull();
    expect(classifyMetaError(denied)).toBe("PERMANENT");
    expect(denied?.message).not.toContain("secret-xyz");

    const other = parseOAuthCallbackError({
      error: "invalid_request",
      error_description: "Missing redirect_uri",
    });
    expect(other?.message).toContain("Missing redirect_uri");
    expect(classifyMetaError(other)).toBe("PERMANENT");
  });

  it("getMe memanggil /me?fields=id,name dan mengembalikan fbUserId + name", async () => {
    const { client, calls } = createMockMetaClient(
      { status: 200, body: { id: "fb-user-1", name: "Budi" } },
      { graphVersion: "v27.0" },
    );
    const result = await getMe("user-token-1", client);
    expect(result).toEqual({ fbUserId: "fb-user-1", name: "Budi" });
    expect(calls[0]!.url).toContain("/v27.0/me");
    expect(calls[0]!.query).toEqual({ fields: "id,name", access_token: "[redacted]" });
  });

  it("respons token tanpa access_token ditolak sebagai PERMANENT", async () => {
    const { client } = createMockMetaClient({ status: 200, body: {} }, { graphVersion: "v27.0" });
    const error = await exchangeCodeForLongLivedUserToken({ code: "c" }, client).catch(
      (caught: unknown) => caught,
    );
    expect(classifyMetaError(error)).toBe("PERMANENT");
  });
});
