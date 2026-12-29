export const SHUTDOWN_TIMEOUT_MS = 30_000;
export const FORCE_CLOSE_TIMEOUT_MS = 5_000;

export interface ShutdownTarget {
  shutdown(): Promise<void>;
  forceClose(): Promise<void>;
}

export type ShutdownPhase = "running" | "shutting" | "forcing" | "exited";

export interface ShutdownControllerOptions {
  shutdown: () => Promise<void>;
  forceClose: () => Promise<void>;
  timeoutMs?: number;
  exit?: (code: number) => void;
  log?: (level: "info" | "warn" | "error", msg: string, extra?: Record<string, unknown>) => void;
}

export interface ShutdownController {
  handleSignal(signal: NodeJS.Signals): void;
  getPhase(): ShutdownPhase;
}

function defaultLog(
  level: "info" | "warn" | "error",
  msg: string,
  extra: Record<string, unknown> = {},
): void {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

/**
 * Sinyal pertama: hentikan klaim job, tunggu job aktif selesai (maks 30 detik),
 * exit 0. Sinyal kedua atau timeout: `close(true)` paksa lalu exit 1.
 */
export function createShutdownController(options: ShutdownControllerOptions): ShutdownController {
  const timeoutMs = options.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const log = options.log ?? defaultLog;

  let phase: ShutdownPhase = "running";
  let timer: NodeJS.Timeout | undefined;

  function finish(code: number): void {
    if (phase === "exited") return;
    phase = "exited";
    if (timer) clearTimeout(timer);
    exit(code);
  }

  function force(signal: NodeJS.Signals, reason: string): void {
    if (phase === "forcing" || phase === "exited") return;
    phase = "forcing";
    if (timer) clearTimeout(timer);
    log("error", "worker_force_exit", { signal, reason, timeoutMs });

    const forceCap = new Promise<void>((resolve) => {
      const cap = setTimeout(resolve, FORCE_CLOSE_TIMEOUT_MS);
      cap.unref?.();
    });
    void Promise.race([
      Promise.resolve()
        .then(() => options.forceClose())
        .catch((error: unknown) => {
          log("error", "worker_force_close_failed", {
            error: error instanceof Error ? error.name : "unknown",
          });
        }),
      forceCap,
    ]).finally(() => finish(1));
  }

  function handleSignal(signal: NodeJS.Signals): void {
    if (phase === "running") {
      phase = "shutting";
      log("info", "shutdown_started", { signal, timeoutMs });
      timer = setTimeout(() => {
        log("error", "shutdown_timeout", { signal, timeoutMs });
        force(signal, "timeout");
      }, timeoutMs);
      timer.unref?.();

      void Promise.resolve()
        .then(() => options.shutdown())
        .then(() => {
          if (phase !== "shutting") return;
          log("info", "shutdown_complete", { signal });
          finish(0);
        })
        .catch((error: unknown) => {
          log("error", "shutdown_failed", {
            signal,
            error: error instanceof Error ? error.name : "unknown",
          });
          force(signal, "error");
        });
      return;
    }
    if (phase === "shutting" || phase === "forcing") {
      force(signal, "second_signal");
    }
  }

  return {
    handleSignal,
    getPhase: () => phase,
  };
}

/** Pasang handler SIGTERM/SIGINT; fungsi kembalian melepas handler. */
export function installSignalHandlers(controller: ShutdownController): () => void {
  const onSigterm = () => controller.handleSignal("SIGTERM");
  const onSigint = () => controller.handleSignal("SIGINT");
  process.on("SIGTERM", onSigterm);
  process.on("SIGINT", onSigint);
  return () => {
    process.off("SIGTERM", onSigterm);
    process.off("SIGINT", onSigint);
  };
}
