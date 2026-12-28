import { createHash } from "node:crypto";
import IORedis from "ioredis";
import { getEnv } from "@autoposter/config";
import {
  AppError,
  RATE_LIMIT_POLICIES,
  createRateLimiter,
  createRequestCorrelationId,
  type RateLimiter,
  type RateLimitPolicy,
} from "@autoposter/core";

/** Reset password, verifikasi email, dan kirim ulang: 10 permintaan / 15 menit / IP. */
export const AUTH_TOKEN_POLICY: RateLimitPolicy = {
  limit: 10,
  windowMs: 15 * 60_000,
};

const GENERIC_FORGOT_MESSAGE = "Jika email terdaftar, tautan telah dikirim.";

let sharedLimiter: RateLimiter | null = null;
let sharedRedis: IORedis | null = null;

export function getAuthRateLimiter(): RateLimiter {
  if (!sharedLimiter) {
    sharedRedis = new IORedis(getEnv("web").REDIS_URL, {
      maxRetriesPerRequest: 1,
      enableReadyCheck: false,
    });
    sharedRedis.on("error", (error) => {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "auth_rate_limit_redis_error",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    });
    sharedLimiter = createRateLimiter(sharedRedis);
  }
  return sharedLimiter;
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  if (first) return first;
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function loginRateLimitKey(email: string, ip: string): string {
  return `auth:login:${digest(normalizeEmail(email))}:${ip}`;
}

export function forgotEmailRateLimitKey(email: string): string {
  return `auth:forgot:email:${digest(normalizeEmail(email))}`;
}

export function forgotIpRateLimitKey(ip: string): string {
  return `auth:forgot:ip:${ip}`;
}

export function authTokenRateLimitKey(ip: string): string {
  return `auth:token:${ip}`;
}

function rateLimitedResponse(retryAfterSeconds: number): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: "RATE_LIMITED",
        message: "Terlalu banyak permintaan. Coba lagi nanti.",
        correlationId: createRequestCorrelationId(),
      },
    }),
    {
      status: 429,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "retry-after": String(Math.max(1, Math.ceil(retryAfterSeconds))),
        "cache-control": "no-store",
      },
    },
  );
}

function retryAfterFromError(error: AppError): number {
  const details = error.details as { retryAfterSeconds?: unknown } | undefined;
  return typeof details?.retryAfterSeconds === "number" && details.retryAfterSeconds > 0
    ? details.retryAfterSeconds
    : 1;
}

async function enforceOr429(
  limiter: RateLimiter,
  key: string,
  policy: RateLimitPolicy,
): Promise<Response | null> {
  try {
    await limiter.enforce(key, policy);
    return null;
  } catch (error) {
    if (error instanceof AppError && error.code === "RATE_LIMITED") {
      return rateLimitedResponse(retryAfterFromError(error));
    }
    throw error;
  }
}

async function readEmail(request: Request): Promise<string | null> {
  try {
    const payload: unknown = await request.clone().json();
    if (
      payload &&
      typeof payload === "object" &&
      "email" in payload &&
      typeof payload.email === "string" &&
      payload.email.trim()
    ) {
      return payload.email.trim();
    }
  } catch {
    // Body bukan JSON valid; biarkan Better Auth yang mengembalikan 400.
  }
  return null;
}

function pathnameOf(request: Request): string {
  return new URL(request.url).pathname.replace(/\/+$/, "");
}

async function handleSignIn(
  request: Request,
  handler: () => Promise<Response>,
  limiter: RateLimiter,
): Promise<Response> {
  const email = await readEmail(request);
  const ip = getClientIp(request);
  if (!email) return handler();

  const key = loginRateLimitKey(email, ip);
  const blocked = await limiter.checkBlocked(key);
  if (blocked.blocked) return rateLimitedResponse(blocked.retryAfterSeconds);

  const response = await handler();
  if (response.ok) {
    await limiter.reset(key);
    return response;
  }
  if (response.status !== 429) {
    await limiter.recordFailure(key, RATE_LIMIT_POLICIES.loginFailed);
  }
  return response;
}

async function handleForgotPassword(
  request: Request,
  handler: () => Promise<Response>,
  limiter: RateLimiter,
): Promise<Response> {
  const email = await readEmail(request);
  const ip = getClientIp(request);

  if (email) {
    const emailBlocked = await enforceOr429(
      limiter,
      forgotEmailRateLimitKey(email),
      RATE_LIMIT_POLICIES.forgotPasswordEmail,
    );
    if (emailBlocked) return emailBlocked;
  }
  const ipBlocked = await enforceOr429(
    limiter,
    forgotIpRateLimitKey(ip),
    RATE_LIMIT_POLICIES.forgotPasswordIp,
  );
  if (ipBlocked) return ipBlocked;

  const response = await handler();
  if (!response.ok) return response;

  // Selalu respons generik yang sama untuk email terdaftar maupun tidak.
  return new Response(JSON.stringify({ status: true, message: GENERIC_FORGOT_MESSAGE }), {
    status: response.status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/**
 * Wrapper Route Handler Better Auth untuk rate limit Redis:
 * - sign-in: cek blokir, reset saat sukses, catat kegagalan.
 * - request-password-reset: 3/15 mnt per email dan 10/jam per IP + respons generik.
 * - reset-password, verify-email, send-verification-email: 10/15 mnt per IP.
 */
export async function handleAuthRequest(
  request: Request,
  handler: () => Promise<Response>,
  limiter?: RateLimiter,
): Promise<Response> {
  const path = pathnameOf(request);
  const getLimiter = () => limiter ?? getAuthRateLimiter();

  if (path.endsWith("/sign-in/email")) {
    return handleSignIn(request, handler, getLimiter());
  }

  if (path.endsWith("/request-password-reset")) {
    return handleForgotPassword(request, handler, getLimiter());
  }

  if (
    path.endsWith("/reset-password") ||
    path.endsWith("/verify-email") ||
    path.endsWith("/send-verification-email")
  ) {
    const blocked = await enforceOr429(
      getLimiter(),
      authTokenRateLimitKey(getClientIp(request)),
      AUTH_TOKEN_POLICY,
    );
    if (blocked) return blocked;
  }

  return handler();
}
