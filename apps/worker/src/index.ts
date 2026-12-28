import { getEnv } from "@autoposter/config";
import { createJobCorrelationId } from "@autoposter/core";
import { createPrismaClient } from "@autoposter/db";
import { closeConnection, closeQueues, ensureJobSchedulers } from "@autoposter/queue";
import { startHealthServer } from "./health";
import { registerShutdownHook, runShutdown } from "./lifecycle";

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
