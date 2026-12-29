import { bootstrapWorker } from "./bootstrap";
import { createShutdownController, installSignalHandlers } from "./shutdown";

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

async function main() {
  const runtime = await bootstrapWorker();
  const controller = createShutdownController({
    shutdown: runtime.shutdown,
    forceClose: runtime.forceClose,
  });
  installSignalHandlers(controller);

  process.on("unhandledRejection", (reason: unknown) => {
    log("error", "worker_unhandled_rejection", {
      error: reason instanceof Error ? reason.name : typeof reason,
    });
  });
  process.on("uncaughtException", (error: Error) => {
    log("error", "worker_uncaught_exception", { error: error.name });
  });
}

main().catch((error: unknown) => {
  // EnvValidationError hanya memuat nama field + pesan, bukan nilai secret.
  log("error", "worker_boot_failed", {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
