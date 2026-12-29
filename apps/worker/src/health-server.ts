import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { getPrisma } from "@autoposter/db";
import { getRedisConnection } from "@autoposter/queue";
import { HEARTBEAT_KEY_PREFIX } from "./heartbeat";

export const HEALTH_CHECK_TIMEOUT_MS = 1000;
export const HEARTBEAT_FRESH_MS = 60_000;

export type CheckStatus = "ok" | "error";
export type HeartbeatStatus = "fresh" | "stale";

export interface WorkerChecks {
  db: CheckStatus;
  redis: CheckStatus;
  heartbeat: HeartbeatStatus;
}

export interface WorkerHealth {
  status: "ok" | "degraded";
  checks: WorkerChecks;
}

export interface CheckOptions {
  run?: () => Promise<unknown>;
  timeoutMs?: number;
}

export interface HeartbeatOptions {
  read?: () => Promise<number | null>;
  now?: () => number;
  timeoutMs?: number;
}

export interface WorkerHealthDeps {
  database?: CheckOptions;
  redis?: CheckOptions;
  heartbeat?: HeartbeatOptions;
}

function withTimeout<T>(run: () => Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("HEALTH_CHECK_TIMEOUT")), timeoutMs);
    timer.unref?.();
    Promise.resolve()
      .then(run)
      .then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
  });
}

export async function checkDatabase(options: CheckOptions = {}): Promise<CheckStatus> {
  const run = options.run ?? (() => getPrisma().$queryRaw`SELECT 1`);
  try {
    await withTimeout(run, options.timeoutMs ?? HEALTH_CHECK_TIMEOUT_MS);
    return "ok";
  } catch {
    return "error";
  }
}

export async function checkRedis(options: CheckOptions = {}): Promise<CheckStatus> {
  const run = options.run ?? (() => getRedisConnection().ping());
  try {
    await withTimeout(run, options.timeoutMs ?? HEALTH_CHECK_TIMEOUT_MS);
    return "ok";
  } catch {
    return "error";
  }
}

async function latestHeartbeatFromRedis(): Promise<number | null> {
  const redis = getRedisConnection();
  let cursor = "0";
  let latest: number | null = null;
  do {
    const [nextCursor, keys] = await redis.scan(
      cursor,
      "MATCH",
      `${HEARTBEAT_KEY_PREFIX}*`,
      "COUNT",
      100,
    );
    cursor = nextCursor;
    if (keys.length > 0) {
      const values = await redis.mget(...keys);
      for (const value of values) {
        const timestamp = Number(value);
        if (value !== null && Number.isFinite(timestamp) && (latest === null || timestamp > latest)) {
          latest = timestamp;
        }
      }
    }
  } while (cursor !== "0");
  return latest;
}

export async function checkHeartbeat(options: HeartbeatOptions = {}): Promise<HeartbeatStatus> {
  const read = options.read ?? latestHeartbeatFromRedis;
  const now = options.now ?? Date.now;
  try {
    const latest = await withTimeout(read, options.timeoutMs ?? HEALTH_CHECK_TIMEOUT_MS);
    if (latest === null || !Number.isFinite(latest)) return "stale";
    return now() - latest <= HEARTBEAT_FRESH_MS ? "fresh" : "stale";
  } catch {
    return "stale";
  }
}

export async function getWorkerHealth(deps: WorkerHealthDeps = {}): Promise<WorkerHealth> {
  const [db, redis, heartbeat] = await Promise.all([
    checkDatabase(deps.database),
    checkRedis(deps.redis),
    checkHeartbeat(deps.heartbeat),
  ]);
  const healthy = db === "ok" && redis === "ok" && heartbeat === "fresh";
  return {
    status: healthy ? "ok" : "degraded",
    checks: { db, redis, heartbeat },
  };
}

export interface HealthPayload extends WorkerHealth {
  service: "worker";
  version: string;
  uptimeSeconds: number;
}

export interface HealthServer {
  server: Server;
  port: number;
  close(): Promise<void>;
}

export interface HealthServerOptions {
  port: number;
  version: string;
  deps?: WorkerHealthDeps;
  getHealth?: () => WorkerHealth | Promise<WorkerHealth>;
}

/** HTTP server internal worker: hanya GET /health (cek DB, Redis, heartbeat). */
export async function startHealthServer(options: HealthServerOptions): Promise<HealthServer> {
  const server = createServer((req, res) => {
    void (async () => {
      const url = req.url?.split("?")[0];
      if (req.method === "GET" && url === "/health") {
        let health: WorkerHealth;
        try {
          health = await (options.getHealth?.() ?? getWorkerHealth(options.deps));
        } catch {
          health = {
            status: "degraded",
            checks: { db: "error", redis: "error", heartbeat: "stale" },
          };
        }
        const payload: HealthPayload = {
          ...health,
          service: "worker",
          version: options.version,
          uptimeSeconds: Math.round(process.uptime()),
        };
        res.writeHead(health.status === "ok" ? 200 : 503, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify(payload));
        return;
      }
      res.writeHead(404, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "0.0.0.0", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo | null;
  return {
    server,
    port: address?.port ?? options.port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections?.();
      }),
  };
}
