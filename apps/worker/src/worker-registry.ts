import { Worker } from "bullmq";
import type { WorkerEnv } from "@autoposter/config";
import type { PrismaClient } from "@autoposter/db";
import {
  QUEUE_NAMES,
  getRedisConnection,
  maintenanceJobSchema,
} from "@autoposter/queue";
import { runCheckMetaConnections } from "./jobs/check-meta-connections";
import { runCleanupDeletedMedia } from "./jobs/cleanup-deleted-media";
import { runDailyDigest } from "./jobs/daily-digest";
import { runPurgeExpiredLogs } from "./jobs/purge-expired-logs";
import { runReconcileDueSchedules } from "./jobs/reconcile-due-schedules";
import { runSendEmail } from "./jobs/send-email";
import { createPublisherWorker } from "./workers/publisher.worker";
import { createReminderWorker } from "./workers/reminder.worker";

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

type RedisConnection = ReturnType<typeof getRedisConnection>;

export interface WorkerRegistryOptions {
  env: WorkerEnv;
  db: PrismaClient;
  connection?: RedisConnection;
}

export interface WorkerRegistry {
  workers: {
    publishPage: Worker;
    profileReminder: Worker;
    email: Worker;
    maintenance: Worker;
  };
  closeAll(force?: boolean): Promise<void>;
}

function attachLogging(worker: Worker, queueName: string): void {
  worker.on("failed", (job, error) => {
    const data = job && typeof job.data === "object" && job.data !== null
      ? (job.data as { correlationId?: unknown })
      : null;
    log("error", "worker_job_failed", {
      queue: queueName,
      jobId: job?.id,
      correlationId: typeof data?.correlationId === "string" ? data.correlationId : undefined,
      error: error.name,
    });
  });
  worker.on("error", (error) => {
    log("error", "worker_error", { queue: queueName, error: error.name });
  });
}

function createEmailWorker(connection: RedisConnection, concurrency: number): Worker {
  const worker = new Worker(
    QUEUE_NAMES.email,
    async (job) => {
      await runSendEmail(job.data);
    },
    {
      connection,
      concurrency,
      // Pengiriman email tidak boleh diulang selamanya; backoff diatur saat enqueue.
    },
  );
  return worker;
}

function createMaintenanceWorker(
  connection: RedisConnection,
  db: PrismaClient,
  concurrency: number,
  appUrl: string,
): Worker {
  const worker = new Worker(
    QUEUE_NAMES.maintenance,
    async (job) => {
      const parsed = maintenanceJobSchema.safeParse(job.data);
      if (!parsed.success) {
        log("warn", "maintenance_job_invalid_payload", { jobId: job.id });
        return;
      }
      switch (parsed.data.task) {
        case "reconcile-due-schedules":
          await runReconcileDueSchedules({ db });
          return;
        case "check-meta-connections":
          await runCheckMetaConnections({ db, appUrl });
          return;
        case "cleanup-deleted-media":
          await runCleanupDeletedMedia({ db });
          return;
        case "purge-expired-logs":
          await runPurgeExpiredLogs({ db });
          return;
        case "daily-digest":
          await runDailyDigest({ db, redis: connection, appUrl });
          return;
      }
    },
    { connection, concurrency },
  );
  return worker;
}

export function createWorkerRegistry(options: WorkerRegistryOptions): WorkerRegistry {
  const connection = options.connection ?? getRedisConnection();
  const publishPage = createPublisherWorker({
    db: options.db,
    connection,
    concurrency: options.env.PUBLISH_CONCURRENCY,
  });
  const profileReminder = createReminderWorker({
    db: options.db,
    connection,
    concurrency: 10,
  });
  const email = createEmailWorker(connection, 5);
  const maintenance = createMaintenanceWorker(connection, options.db, 1, options.env.APP_URL);

  const workers = { publishPage, profileReminder, email, maintenance };
  for (const [name, worker] of Object.entries(workers)) {
    attachLogging(worker, name);
  }

  return {
    workers,
    async closeAll(force = false) {
      if (!force) {
        // Tutup setelah koneksi worker siap; close saat inisialisasi parsial
        // memicu rejection tak tertangani di ioredis/BullMQ.
        await Promise.all(
          Object.values(workers).map((worker) =>
            Promise.race([
              worker.waitUntilReady().catch(() => undefined),
              new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, 2_000);
                timer.unref?.();
              }),
            ]),
          ),
        );
      }
      await Promise.all(
        Object.values(workers).map(async (worker) => {
          try {
            await worker.close(force);
          } catch (error) {
            log("error", "worker_close_failed", {
              error: error instanceof Error ? error.name : "unknown",
            });
          }
        }),
      );
    },
  };
}
