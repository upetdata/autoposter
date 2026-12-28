import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import IORedis from "ioredis";
import { loadRootEnv } from "@autoposter/config";
import { createRateLimiter, type RateLimiter } from "@autoposter/core";
import {
  AUTH_TOKEN_POLICY,
  authTokenRateLimitKey,
  forgotEmailRateLimitKey,
  forgotIpRateLimitKey,
  handleAuthRequest,
  loginRateLimitKey,
} from "./auth-rate-limit";

loadRootEnv(process.cwd());

const redisUrl = process.env.REDIS_URL;
const describeRedis = redisUrl ? describe : describe.skip;

function request(path: string, body: Record<string, unknown>, ip: string): Request {
  return new Request(`http://localhost:3000/api/auth${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

describeRedis("rate limit autentikasi (Redis nyata)", () => {
  let redis: IORedis;
  let limiter: RateLimiter;

  beforeAll(async () => {
    redis = new IORedis(redisUrl as string, { maxRetriesPerRequest: 1, lazyConnect: true });
    await redis.connect();
    limiter = createRateLimiter(redis);
  });

  afterAll(async () => {
    if (redis) await redis.quit();
  });

  it("login gagal ke-6 diblokir 429 + Retry-After, lalu login sukses mereset hitungan", async () => {
    const email = `login-${randomUUID()}@example.test`;
    const ip = `10.0.0.${Math.floor(Math.random() * 200) + 1}`;
    const badHandler = vi.fn(async () => new Response(JSON.stringify({ message: "invalid" }), { status: 401 }));

    for (let i = 0; i < 5; i += 1) {
      const response = await handleAuthRequest(
        request("/sign-in/email", { email, password: "salah" }, ip),
        badHandler,
        limiter,
      );
      expect(response.status).toBe(401);
    }
    expect(badHandler).toHaveBeenCalledTimes(5);

    const blocked = await handleAuthRequest(
      request("/sign-in/email", { email, password: "salah" }, ip),
      badHandler,
      limiter,
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(badHandler).toHaveBeenCalledTimes(5);

    // Instance lain (limiter berbeda, Redis sama) melihat blokir yang sama.
    const otherLimiter = createRateLimiter(redis);
    const requestOtherIp = await handleAuthRequest(
      request("/sign-in/email", { email, password: "salah" }, "10.0.0.250"),
      badHandler,
      otherLimiter,
    );
    expect(requestOtherIp.status).toBe(401);

    const key = loginRateLimitKey(email, ip);
    await limiter.reset(key);

    // Simulasi alur reset: 4 gagal -> sukses -> hitungan kembali nol.
    for (let i = 0; i < 4; i += 1) {
      await handleAuthRequest(
        request("/sign-in/email", { email, password: "salah" }, ip),
        badHandler,
        limiter,
      );
    }
    const okHandler = vi.fn(async () => new Response(JSON.stringify({ user: {} }), { status: 200 }));
    const success = await handleAuthRequest(
      request("/sign-in/email", { email, password: "benar" }, ip),
      okHandler,
      limiter,
    );
    expect(success.status).toBe(200);
    expect(await redis.exists(`rl:${key}:c`)).toBe(0);
    expect((await limiter.checkBlocked(key)).blocked).toBe(false);
  });

  it("forgot password: permintaan ke-4 untuk email sama kena 429; respons generik identik", async () => {
    const ip = `10.1.0.${Math.floor(Math.random() * 200) + 1}`;
    const emailA = `forgot-a-${randomUUID()}@example.test`;
    const emailB = `forgot-b-${randomUUID()}@example.test`;
    const handler = vi.fn(async (req: Request) => {
      const body = (await req.json()) as { email: string };
      return new Response(
        JSON.stringify({
          status: true,
          message: body.email === emailA ? "akun ada" : "akun tidak ada",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const bodies: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const response = await handleAuthRequest(
        request("/request-password-reset", { email: emailA }, ip),
        () => handler(request("/request-password-reset", { email: emailA }, ip)),
        limiter,
      );
      expect(response.status).toBe(200);
      bodies.push(await response.text());
    }
    expect(new Set(bodies).size).toBe(1);

    const fourth = await handleAuthRequest(
      request("/request-password-reset", { email: emailA }, ip),
      () => handler(request("/request-password-reset", { email: emailA }, ip)),
      limiter,
    );
    expect(fourth.status).toBe(429);
    expect(Number(fourth.headers.get("retry-after"))).toBeGreaterThan(0);

    const otherEmail = await handleAuthRequest(
      request("/request-password-reset", { email: emailB }, ip),
      () => handler(request("/request-password-reset", { email: emailB }, ip)),
      limiter,
    );
    expect(otherEmail.status).toBe(200);
    expect(await otherEmail.text()).toBe(bodies[0]);
    expect(handler).toHaveBeenCalledTimes(4);
  });

  it("reset password & verifikasi email dibatasi 10 per 15 menit per IP", async () => {
    const ip = `10.2.0.${Math.floor(Math.random() * 200) + 1}`;
    const handler = vi.fn(async () => new Response("{}", { status: 200 }));

    for (let i = 0; i < 10; i += 1) {
      const path = i % 2 === 0 ? "/reset-password" : "/verify-email";
      const response = await handleAuthRequest(
        request(path, { token: `token-${i}`, newPassword: "Rahasia123" }, ip),
        handler,
        limiter,
      );
      expect(response.status).toBe(200);
    }

    const blocked = await handleAuthRequest(
      request("/reset-password", { token: "token-x", newPassword: "Rahasia123" }, ip),
      handler,
      limiter,
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(handler).toHaveBeenCalledTimes(10);

    const ttl = await redis.pttl(`rl:${authTokenRateLimitKey(ip)}:c`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(AUTH_TOKEN_POLICY.windowMs);

    const emailTtl = await redis.pttl(`rl:${forgotEmailRateLimitKey("x@example.test")}:c`);
    expect(emailTtl).toBeLessThanOrEqual(0);

    await limiter.reset(forgotIpRateLimitKey(ip));
  });
});
