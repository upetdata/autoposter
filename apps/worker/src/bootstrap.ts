import { getEnv, type WorkerEnv } from "@autoposter/config";
import { initTelemetry } from "./telemetry";
import { log } from "./log";
import { createPrismaClient, type PrismaClient } from "@autoposter/db";
import {
  closeConnection,
  closeQueues,
  getRedisConnection,
  registerSchedulers,
} from "@autoposter/queue";
import { startHeartbeat, type HeartbeatHandle } from "./heartbeat";
import { startHealthServer, type HealthServer } from "./health-server";
import { createWorkerRegistry, type WorkerRegistry } from "./worker-registry";

type RedisConnection = ReturnType<typeof getRedisConnection>;


export interface WorkerBootstrapOptions {
  env?: WorkerEnv;
  prisma?: PrismaClient;
  connection?: RedisConnection;
  workerId?: string;
  startHealth?: boolean;
  registerSchedulerJobs?: boolean;
  heartbeatIntervalMs?: number;
  heartbeatTtlSeconds?: number;
}

export interface WorkerRuntime {
  env: WorkerEnv;
  workerId: string;
  prisma: PrismaClient;
  connection: RedisConnection;
  registry: WorkerRegistry;
  heartbeat: HeartbeatHandle;
  health: HealthServer | null;
  shutdown(): Promise<void>;
  forceClose(): Promise<void>;
}

export async function bootstrapWorker(
  options: WorkerBootstrapOptions = {},
): Promise<WorkerRuntime> {
  const env = options.env ?? getEnv("worker");
  const telemetryEnabled = initTelemetry(env);
  log("info", "worker_telemetry_initialized", { sentryEnabled: telemetryEnabled });
  const prisma = options.prisma ?? createPrismaClient({ max: 5 });
  const connection = options.connection ?? getRedisConnection();

  const health =
    options.startHealth === false
      ? null
      : await startHealthServer({ port: env.WORKER_PORT, version: env.APP_VERSION });
  if (health) {
    log("info", "worker_health_started", { port: health.port, version: env.APP_VERSION });
  }

  if (options.registerSchedulerJobs !== false) {
    try {
      await registerSchedulers();
      log("info", "worker_schedulers_registered");
    } catch (error) {
      log("warn", "register_schedulers_failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  const registry = createWorkerRegistry({ env, db: prisma, connection });
  const heartbeat = await startHeartbeat({
    redis: connection,
    workerId: options.workerId,
    intervalMs: options.heartbeatIntervalMs,
    ttlSeconds: options.heartbeatTtlSeconds,
  });

  log("info", "worker_started", {
    workerId: heartbeat.workerId,
    version: env.APP_VERSION,
    queues: Object.keys(registry.workers),
  });

  let closing: Promise<void> | null = null;
  function shutdown(): Promise<void> {
    if (closing) return closing;
    closing = (async () => {
      heartbeat.stop();
      await health?.close().catch(() => undefined);
      await registry.closeAll(false);
      await heartbeat.remove();
      await closeQueues();
      await closeConnection();
      if (options.connection) {
        await options.connection.quit().catch(() => undefined);
      }
      await prisma.$disconnect().catch(() => undefined);
      log("info", "worker_shutdown_complete", { workerId: heartbeat.workerId });
    })();
    return closing;
  }

  async function forceClose(): Promise<void> {
    closing = null;
    heartbeat.stop();
    await Promise.allSettled([
      health?.close(),
      registry.closeAll(true),
      heartbeat.remove(),
      closeQueues(),
      closeConnection(),
      options.connection ? options.connection.disconnect() : undefined,
      prisma.$disconnect(),
    ]);
  }

  return {
    env,
    workerId: heartbeat.workerId,
    prisma,
    connection,
    registry,
    heartbeat,
    health,
    shutdown,
    forceClose,
  };
}
