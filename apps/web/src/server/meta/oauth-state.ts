import { randomBytes } from "node:crypto";
import {
  OAUTH_STATE_TTL_MINUTES,
  safeEqual,
  signOAuthState,
  verifyOAuthState,
  type OAuthState,
} from "@autoposter/core";

export const META_OAUTH_STATE_COOKIE = "autoposter.meta_oauth_state";
export const META_OAUTH_STATE_COOKIE_PATH = "/api/meta";
export const META_OAUTH_STATE_TTL_SECONDS = OAUTH_STATE_TTL_MINUTES * 60;

export interface CreateMetaOAuthStateInput {
  workspaceId: string;
  userId: string;
  now?: number;
}

export interface CreatedMetaOAuthState {
  state: OAuthState;
  nonce: string;
  cookieValue: string;
}

/** Buat state OAuth acak + payload bertanda tangan HMAC untuk cookie HttpOnly. */
export function createMetaOAuthState(input: CreateMetaOAuthStateInput): CreatedMetaOAuthState {
  const nonce = randomBytes(32).toString("base64url");
  const now = input.now ?? Date.now();
  const state: OAuthState = {
    nonce,
    workspaceId: input.workspaceId,
    userId: input.userId,
    exp: now + META_OAUTH_STATE_TTL_SECONDS * 1000,
  };
  return { state, nonce, cookieValue: signOAuthState(state) };
}

/** Baca satu nilai cookie dari header Cookie tanpa dependensi framework. */
export function readCookieValue(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName === name) {
      const value = rawValue.join("=");
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return undefined;
}

export interface VerifyMetaOAuthStateInput {
  cookieValue?: string | null;
  returnedState?: string | null;
  userId?: string | null;
  now?: number;
}

/**
 * Verifikasi cookie state: signature HMAC, expiry, nonce = parameter state,
 * dan userId = user sesi saat ini. Null bila satu saja gagal.
 */
export function verifyMetaOAuthState(input: VerifyMetaOAuthStateInput): OAuthState | null {
  if (!input.cookieValue || !input.returnedState || !input.userId) return null;
  const state = verifyOAuthState(input.cookieValue, { now: input.now });
  if (!state) return null;
  if (!safeEqual(state.nonce, input.returnedState)) return null;
  if (state.userId !== input.userId) return null;
  return state;
}
