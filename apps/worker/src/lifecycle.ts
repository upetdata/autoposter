type Closer = () => Promise<unknown> | unknown;

const closers: Closer[] = [];

/** Daftarkan langkah shutdown (dijalankan LIFO). */
export function registerShutdownHook(closer: Closer): void {
  closers.push(closer);
}

export const SHUTDOWN_TIMEOUT_MS = 30_000;

/**
 * Jalankan semua hook shutdown berurutan (LIFO) dengan batas total 30 detik.
 * Hook worker BullMQ (`worker.close()`) otomatis menunggu job aktif selesai.
 */
export async function runShutdown(timeoutMs: number = SHUTDOWN_TIMEOUT_MS): Promise<boolean> {
  const hooks = closers.splice(0).reverse();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });

  const execution = (async () => {
    for (const hook of hooks) {
      try {
        await hook();
      } catch (error) {
        console.error(
          JSON.stringify({
            level: "error",
            msg: "shutdown_hook_failed",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
    return "done" as const;
  })();

  const result = await Promise.race([execution, timeout]);
  if (timer) clearTimeout(timer);
  return result === "done";
}
