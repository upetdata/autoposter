import { workerLogger } from "./telemetry";

export function log(
  level: "info" | "warn" | "error",
  msg: string,
  extra: Record<string, unknown> = {},
): void {
  workerLogger[level](extra, msg);
}
