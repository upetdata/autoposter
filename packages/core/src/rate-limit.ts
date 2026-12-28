import { AppError } from "./errors";
import { RATE_LIMITS } from "./constants";

export interface RateLimitPolicy {
  /** Jumlah maksimal permintaan dalam satu window. */
  limit: number;
  /** Panjang window fixed dalam milidetik. */
  windowMs: number;
  /** Bila diisi, key diblokir selama ini setelah limit terlampaui. */
  blockMs?: number;
}

/** Policy siap pakai: login gagal 5/15 mnt (+blokir 15 mnt), forgot password 3/15 mnt per email & 10/jam per IP, AI captions 5/mnt per user, presign upload 60/jam per user, API umum 120/mnt. */
export const RATE_LIMIT_POLICIES = RATE_LIMITS satisfies Record<string, RateLimitPolicy>;

export type RateLimitPolicyName = keyof typeof RATE_LIMIT_POLICIES;

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  resetAfterSeconds: number;
}

export interface RedisEvalClient {
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  pttl(key: string): Promise<number>;
}

const KEY_PREFIX = "rl";

const countKey = (key: string) => `${KEY_PREFIX}:${key}:c`;
const blockKey = (key: string) => `${KEY_PREFIX}:${key}:b`;

/**
 * Fixed window atomik + blokir opsional.
 * KEYS[1]=count key, KEYS[2]=block key
 * ARGV[1]=limit, ARGV[2]=windowMs, ARGV[3]=blockMs
 * Return: { allowed, remaining, retryMs, resetMs, limit }
 */
const ENFORCE_SCRIPT = `
local countKey = KEYS[1]
local blockKey = KEYS[2]
local limit = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local blockMs = tonumber(ARGV[3])

local blockTtl = redis.call('PTTL', blockKey)
if blockTtl and blockTtl > 0 then
  return {0, 0, blockTtl, blockTtl, limit}
end

local current = redis.call('INCR', countKey)
if current == 1 then
  redis.call('PEXPIRE', countKey, windowMs)
end
local ttl = redis.call('PTTL', countKey)
if ttl < 0 then
  redis.call('PEXPIRE', countKey, windowMs)
  ttl = windowMs
end

if current > limit then
  local retryMs = ttl
  if blockMs > 0 then
    redis.call('SET', blockKey, '1', 'PX', blockMs)
    retryMs = blockMs
  end
  return {0, 0, retryMs, ttl, limit}
end

return {1, limit - current, 0, ttl, limit}
`;

/**
 * Mencatat kegagalan (mis. login gagal). Saat mencapai limit, block key dipasang
 * selama blockMs (atau tetap ditolak sampai window berakhir bila blockMs kosong).
 * KEYS[1]=count key, KEYS[2]=block key
 * ARGV[1]=limit, ARGV[2]=windowMs, ARGV[3]=blockMs
 */
const FAILURE_SCRIPT = `
local countKey = KEYS[1]
local blockKey = KEYS[2]
local limit = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local blockMs = tonumber(ARGV[3])

local current = redis.call('INCR', countKey)
if current == 1 then
  redis.call('PEXPIRE', countKey, windowMs)
end
local ttl = redis.call('PTTL', countKey)
if ttl < 0 then
  redis.call('PEXPIRE', countKey, windowMs)
  ttl = windowMs
end

if current >= limit then
  local retryMs = ttl
  if blockMs > 0 then
    redis.call('SET', blockKey, '1', 'PX', blockMs)
    retryMs = blockMs
  end
  return {0, 0, retryMs, ttl, limit}
end

return {1, limit - current, 0, ttl, limit}
`;

function parseScriptResult(raw: unknown): RateLimitResult {
  if (!Array.isArray(raw) || raw.length < 5) {
    throw new Error("Respons rate limiter tidak valid.");
  }
  const [allowed, remaining, retryMs, resetMs, limit] = raw.map((v) => Number(v));
  return {
    allowed: Number(allowed) === 1,
    limit: Number(limit),
    remaining: Math.max(0, Number(remaining)),
    retryAfterSeconds: Math.max(0, Math.ceil(Number(retryMs) / 1000)),
    resetAfterSeconds: Math.max(0, Math.ceil(Number(resetMs) / 1000)),
  };
}

export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
  };
  if (!result.allowed && result.retryAfterSeconds > 0) {
    headers["Retry-After"] = String(result.retryAfterSeconds);
  }
  return headers;
}

export interface RateLimiter {
  /** Naikkan counter & tolak bila melewati limit. */
  enforce(key: string, policy: RateLimitPolicy): Promise<RateLimitResult>;
  /** Catat satu kegagalan (hanya untuk policy kegagalan seperti login). */
  recordFailure(key: string, policy: RateLimitPolicy): Promise<RateLimitResult>;
  /** Cek blokir aktif tanpa menaikkan counter. */
  checkBlocked(key: string): Promise<{ blocked: boolean; retryAfterSeconds: number }>;
  /** Hapus counter & blokir (mis. setelah login sukses). */
  reset(key: string): Promise<void>;
}

export function createRateLimiter(redis: RedisEvalClient): RateLimiter {
  return {
    async enforce(key, policy) {
      const raw = await redis.eval(
        ENFORCE_SCRIPT,
        2,
        countKey(key),
        blockKey(key),
        policy.limit,
        policy.windowMs,
        policy.blockMs ?? 0,
      );
      const result = parseScriptResult(raw);
      if (!result.allowed) {
        throw new AppError("RATE_LIMITED", {
          message:
            result.retryAfterSeconds > 0
              ? `Terlalu banyak permintaan. Coba lagi dalam ${result.retryAfterSeconds} detik.`
              : undefined,
          details: { retryAfterSeconds: result.retryAfterSeconds },
        });
      }
      return result;
    },

    async recordFailure(key, policy) {
      const raw = await redis.eval(
        FAILURE_SCRIPT,
        2,
        countKey(key),
        blockKey(key),
        policy.limit,
        policy.windowMs,
        policy.blockMs ?? 0,
      );
      return parseScriptResult(raw);
    },

    async checkBlocked(key) {
      const ttl = await redis.pttl(blockKey(key));
      return { blocked: ttl > 0, retryAfterSeconds: ttl > 0 ? Math.ceil(ttl / 1000) : 0 };
    },

    async reset(key) {
      await redis.del(countKey(key), blockKey(key));
    },
  };
}

/** Helper siap pakai: lempar AppError(RATE_LIMITED, 429) bila limit terlampaui. */
export async function enforceRateLimit(
  limiter: RateLimiter,
  key: string,
  policy: RateLimitPolicy,
): Promise<RateLimitResult> {
  return limiter.enforce(key, policy);
}
