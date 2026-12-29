import { Worker } from "bullmq";
import { getEnv } from "@autoposter/config";
import { createJobCorrelationId } from "@autoposter/core";
import { createPrismaClient } from "@autoposter/db";
import {
  QUEUE_NAMES,
  closeConnection,
  closeQueues,
  ensureJobSchedulers,
  getRedisConnection,
  maintenanceJobSchema,
} from "@autoposter/queue";
import { startHealthServer } from "./health";
import { runCheckMetaConnections } from "./jobs/check-meta-connections";
import { runReconcileDueSchedules } from "./jobs/reconcile-due-schedules";
import { registerShutdownHook, runShutdown } from "./lifecycle";
import { createPublisherWorker } from "./workers/publisher.worker";
import { createReminderWorker } from "./workers/reminder.worker";

const log = (level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) => {
  console.log(JSON.stringify({ level, msg, ...extra }));
};

async function main() {
  const env = getEnv("worker");
  const bootId = createJobCorrelationId();
  const prisma = createPrismaClient({ max: 5 });

  const health = await startHealthServer({
    port: env.WORKER_PORT,
    version: env.APP_VERSION,
  });
  log("info", "worker_started", { port: health.port, version: env.APP_VERSION, bootId });

  // Urutan close: HTTP health -> queue/Redis -> DB.
  registerShutdownHook(() => health.close());
  registerShutdownHook(() => closeQueues());
  registerShutdownHook(() => closeConnection());
  registerShutdownHook(() => prisma.$disconnect());

  const maintenanceWorker = new Worker(
    QUEUE_NAMES.maintenance,
    async (job) => {
      const parsed = maintenanceJobSchema.safeParse(job.data);
      if (!parsed.success) {
        log("warn", "maintenance_job_invalid_payload", { jobId: job.id });
        return;
      }
      if (parsed.data.task === "reconcile-due-schedules") {
        await runReconcileDueSchedules();
        return;
      }
      if (parsed.data.task === "check-meta-connections") {
        await runCheckMetaConnections();
        return;
      }
      log("info", "maintenance_task_not_implemented", { task: parsed.data.task, jobId: job.id });
    },
    { connection: getRedisConnection(), concurrency: 1 },
  );
  maintenanceWorker.on("failed", (job, error) => {
    log("error", "maintenance_job_failed", {
      jobId: job?.id,
      task: (job?.data as { task?: string } | undefined)?.task,
      error: error.message,
    });
  });
  registerShutdownHook(() => maintenanceWorker.close());

  const publisherWorker = createPublisherWorker();
  registerShutdownHook(() => publisherWorker.close());

  const reminderWorker = createReminderWorker();
  registerShutdownHook(() => reminderWorker.close());

  // Job scheduler maintenance (idempoten; aman untuk multi-replika).
  // Tidak memblokir health server bila Redis belum siap.
  void ensureJobSchedulers().catch((error: unknown) => {
    log("warn", "ensure_job_schedulers_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  });

  let shuttingDown = false;
  const handleSignal = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      log("warn", "force_exit", { signal });
      process.exit(1);
    }
    shuttingDown = true;
    log("info", "shutdown_started", { signal, timeoutMs: 30_000 });
    void runShutdown().then((clean) => {
      log(clean ? "info" : "error", clean ? "shutdown_complete" : "shutdown_timeout", { signal });
      process.exit(clean ? 0 : 1);
    });
  };

  process.on("SIGTERM", handleSignal);
  process.on("SIGINT", handleSignal);
}

main().catch((error: unknown) => {
  log("error", "worker_boot_failed", {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
