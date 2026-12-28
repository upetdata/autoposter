import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Redis from "ioredis";
import { AppError } from "./errors";
import {
  RATE_LIMIT_POLICIES,
  createRateLimiter,
  enforceRateLimit,
  rateLimitHeaders,
  type RateLimiter,
} from "./rate-limit";

const redisUrl = process.env.REDIS_URL;
const describeRedis = redisUrl ? describe : describe.skip;

describeRedis("rate limiter (Redis nyata)", () => {
  let redis: Redis;
  let limiter: RateLimiter;
  const prefix = `test-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  beforeAll(async () => {
    redis = new Redis(redisUrl as string, { maxRetriesPerRequest: 1, lazyConnect: true });
    await redis.connect();
    limiter = createRateLimiter(redis);
  });

  afterAll(async () => {
    if (redis) await redis.quit();
  });

  it("menolak percobaan ke-6 setelah 5 kegagalan dan memasang blokir", async () => {
    const key = `${prefix}:login`;
    const policy = RATE_LIMIT_POLICIES.loginFailed;

    for (let i = 0; i < 5; i += 1) {
      const res = await limiter.recordFailure(key, policy);
      expect(res.allowed).toBe(i < 4);
    }
    const blocked = await limiter.checkBlocked(key);
    expect(blocked.blocked).toBe(true);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    await expect(enforceRateLimit(limiter, key, policy)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
    });
  });

  it("AppError RATE_LIMITED membawa retryAfterSeconds & header Retry-After", async () => {
    const key = `${prefix}:api`;
    const policy = { limit: 1, windowMs: 5_000 };
    const result = await limiter.enforce(key, policy);
    expect(result.allowed).toBe(true);
    expect(rateLimitHeaders(result)["Retry-After"]).toBeUndefined();

    try {
      await limiter.enforce(key, policy);
      throw new Error("seharusnya ditolak");
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.code).toBe("RATE_LIMITED");
      expect(appError.httpStatus).toBe(429);
      expect((appError.details as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThan(0);
      expect(rateLimitHeaders({ ...result, allowed: false, retryAfterSeconds: 5 })).toMatchObject({
        "Retry-After": "5",
      });
    }
  });

  it("atomik saat dipanggil paralel: hanya sejumlah limit yang lolos", async () => {
    const key = `${prefix}:parallel`;
    const policy = { limit: 5, windowMs: 60_000 };
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => limiter.enforce(key, policy)),
    );
    const fulfilled = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected").length;
    expect(fulfilled).toBe(5);
    expect(rejected).toBe(15);
  });

  it("setiap key memiliki TTL dan reset menghapus counter", async () => {
    const key = `${prefix}:ttl`;
    const policy = { limit: 2, windowMs: 60_000 };
    await limiter.enforce(key, policy);
    const countTtl = await redis.pttl(`rl:${key}:c`);
    expect(countTtl).toBeGreaterThan(0);
    expect(countTtl).toBeLessThanOrEqual(60_000);

    await limiter.reset(key);
    expect(await redis.exists(`rl:${key}:c`)).toBe(0);
    expect(await redis.exists(`rl:${key}:b`)).toBe(0);
  });

  it("mengizinkan lagi setelah blokir berakhir (window pendek)", async () => {
    const key = `${prefix}:short-block`;
    const policy = { limit: 1, windowMs: 120, blockMs: 150 };
    await limiter.recordFailure(key, policy);
    expect((await limiter.checkBlocked(key)).blocked).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 220));
    const after = await limiter.enforce(key, { limit: 1, windowMs: 120 });
    expect(after.allowed).toBe(true);
  });

  it("recordFailure tanpa blockMs tetap menolak sampai window berakhir", async () => {
    const key = `${prefix}:window`;
    const policy = { limit: 2, windowMs: 60_000 };
    await limiter.recordFailure(key, policy);
    const blocked = await limiter.recordFailure(key, policy);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect((await limiter.checkBlocked(key)).blocked).toBe(false);
  });
});
