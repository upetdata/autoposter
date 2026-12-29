import { getPrisma } from "@autoposter/db";
import { getRedisConnection } from "@autoposter/queue";

export const HEALTH_CHECK_TIMEOUT_MS = 1000;

export type HealthCheckStatus = "ok" | "error";

export interface CheckOptions {
  run?: () => Promise<unknown>;
  timeoutMs?: number;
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

export async function checkDatabase(options: CheckOptions = {}): Promise<HealthCheckStatus> {
  const run = options.run ?? (() => getPrisma().$queryRaw`SELECT 1`);
  try {
    await withTimeout(run, options.timeoutMs ?? HEALTH_CHECK_TIMEOUT_MS);
    return "ok";
  } catch {
    return "error";
  }
}

export async function checkRedis(options: CheckOptions = {}): Promise<HealthCheckStatus> {
  const run = options.run ?? (() => getRedisConnection().ping());
  try {
    await withTimeout(run, options.timeoutMs ?? HEALTH_CHECK_TIMEOUT_MS);
    return "ok";
  } catch {
    return "error";
  }
}
