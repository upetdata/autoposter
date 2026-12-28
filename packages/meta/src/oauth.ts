import { MetaClient } from "./client";
import { getMetaOAuthConfig, META_OAUTH_DIALOG_BASE, META_OAUTH_SCOPES } from "./constants";
import { MetaApiError } from "./errors";

export interface BuildLoginUrlInput {
  state: string;
}

export interface MetaOAuthCallbackParams {
  error?: string | null;
  error_reason?: string | null;
  error_description?: string | null;
}

export interface ExchangeCodeInput {
  code: string;
}

export interface LongLivedUserToken {
  accessToken: string;
  expiresAt: Date;
}

export interface MeInfo {
  fbUserId: string;
  name: string;
}

interface AccessTokenResponse {
  access_token?: unknown;
  expires_in?: unknown;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new MetaApiError(`Respons Meta tidak memuat ${label}.`, {
      httpStatus: 200,
      requestSent: true,
    });
  }
  return value;
}

/** URL dialog OAuth Meta dengan 4 scope wajib, state, dan redirect URI dari env. */
export function buildLoginUrl(input: BuildLoginUrlInput): string {
  const state = input.state.trim();
  if (state === "") {
    throw new Error("state OAuth wajib diisi.");
  }
  const { appId, redirectUri, graphVersion } = getMetaOAuthConfig();
  const url = new URL(`${META_OAUTH_DIALOG_BASE}/${graphVersion}/dialog/oauth`);
  url.searchParams.set("client_id", appId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", META_OAUTH_SCOPES.join(","));
  url.searchParams.set("state", state);
  return url.toString();
}

/**
 * Ubah parameter error redirect OAuth (`?error=access_denied`) menjadi MetaApiError
 * yang dapat diklasifikasikan (PERMANENT). Null bila tidak ada error.
 */
export function parseOAuthCallbackError(
  params: MetaOAuthCallbackParams,
): MetaApiError | null {
  const code = params.error?.trim();
  if (!code) return null;
  if (code === "access_denied") {
    return new MetaApiError("Pengguna menolak izin akses ke Meta.", {
      httpStatus: 403,
      requestSent: true,
    });
  }
  const detail = params.error_description?.trim() || params.error_reason?.trim();
  return new MetaApiError(
    detail ? `OAuth Meta gagal: ${detail}` : `OAuth Meta gagal (${code}).`,
    { httpStatus: 400, requestSent: true },
  );
}

/**
 * Tukar authorization code menjadi long-lived user token (2 langkah):
 * 1) code -> short-lived token, 2) fb_exchange_token -> long-lived token.
 */
export async function exchangeCodeForLongLivedUserToken(
  input: ExchangeCodeInput,
  client: MetaClient = new MetaClient(),
): Promise<LongLivedUserToken> {
  const code = input.code.trim();
  if (code === "") {
    throw new Error("code OAuth wajib diisi.");
  }
  const { appId, appSecret, redirectUri } = getMetaOAuthConfig();

  const shortLived = await client.request<AccessTokenResponse>("/oauth/access_token", {
    query: {
      client_id: appId,
      redirect_uri: redirectUri,
      client_secret: appSecret,
      code,
    },
  });
  const shortToken = requireString(shortLived?.access_token, "access_token");

  const longLived = await client.request<AccessTokenResponse>("/oauth/access_token", {
    query: {
      grant_type: "fb_exchange_token",
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortToken,
    },
  });
  const accessToken = requireString(longLived?.access_token, "access_token");
  const expiresIn =
    typeof longLived?.expires_in === "number" && longLived.expires_in > 0
      ? longLived.expires_in
      : 60 * 24 * 60 * 60;
  return { accessToken, expiresAt: new Date(Date.now() + expiresIn * 1000) };
}

/** Validasi user token dan ambil identitas Meta user. */
export async function getMe(
  userToken: string,
  client: MetaClient = new MetaClient(),
): Promise<MeInfo> {
  const data = await client.request<{ id?: unknown; name?: unknown }>("/me", {
    query: { fields: "id,name" },
    accessToken: userToken,
  });
  return {
    fbUserId: requireString(data?.id, "id"),
    name: typeof data?.name === "string" ? data.name : "",
  };
}
