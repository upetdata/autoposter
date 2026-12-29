import { bootstrapWorker } from "./bootstrap";
import { log } from "./log";
import { createShutdownController, installSignalHandlers } from "./shutdown";
import { installProcessErrorHandlers } from "./telemetry";


async function main() {
  const runtime = await bootstrapWorker();
  const controller = createShutdownController({
    shutdown: runtime.shutdown,
    forceClose: runtime.forceClose,
  });
  installSignalHandlers(controller);
  installProcessErrorHandlers();
}

main().catch((error: unknown) => {
  // EnvValidationError hanya memuat nama field + pesan, bukan nilai secret.
  log("error", "worker_boot_failed", {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
