import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import type IORedis from "ioredis";
import { getRedisConnection } from "@autoposter/queue";

export const HEARTBEAT_INTERVAL_MS = 20_000;
export const HEARTBEAT_TTL_SECONDS = 60;
export const HEARTBEAT_KEY_PREFIX = "worker:heartbeat:";

type RedisLike = Pick<IORedis, "set" | "del">;

export interface HeartbeatOptions {
  redis?: RedisLike;
  workerId?: string;
  intervalMs?: number;
  ttlSeconds?: number;
  now?: () => number;
}

export interface HeartbeatHandle {
  workerId: string;
  key: string;
  /** Hentikan timer (key dibiarkan sampai dihapus/dikedaluwarsakan). */
  stop(): void;
  /** Hapus key heartbeat sekarang juga. */
  remove(): Promise<void>;
}

function log(level: "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

export function createWorkerId(): string {
  return `${hostname()}:${process.pid}:${randomBytes(4).toString("hex")}`;
}

/**
 * Tulis `worker:heartbeat:{workerId} = <epoch ms>` dengan TTL 60 detik tiap 20 detik.
 * Divalidasi health check T-60; key hilang sendiri <= 60 detik setelah proses mati.
 */
export async function startHeartbeat(options: HeartbeatOptions = {}): Promise<HeartbeatHandle> {
  const redis = options.redis ?? getRedisConnection();
  const workerId = options.workerId ?? createWorkerId();
  const key = `${HEARTBEAT_KEY_PREFIX}${workerId}`;
  const intervalMs = options.intervalMs ?? HEARTBEAT_INTERVAL_MS;
  const ttlSeconds = options.ttlSeconds ?? HEARTBEAT_TTL_SECONDS;
  const now = options.now ?? Date.now;

  async function beat(): Promise<void> {
    try {
      await redis.set(key, String(now()), "EX", ttlSeconds);
    } catch (error) {
      log("warn", "heartbeat_write_failed", {
        workerId,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  await beat();
  const timer = setInterval(() => void beat(), intervalMs);
  timer.unref?.();

  return {
    workerId,
    key,
    stop() {
      clearInterval(timer);
    },
    async remove() {
      clearInterval(timer);
      try {
        await redis.del(key);
      } catch (error) {
        log("warn", "heartbeat_delete_failed", {
          workerId,
          error: error instanceof Error ? error.name : "unknown",
        });
      }
    },
  };
}
