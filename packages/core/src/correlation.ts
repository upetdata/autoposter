import { randomUUID } from "node:crypto";

export type CorrelationPrefix = "req" | "job";

export function createCorrelationId(prefix: CorrelationPrefix = "req"): string {
  return `${prefix}_${randomUUID().replace(/-/g, "")}`;
}

export function createRequestCorrelationId(): string {
  return createCorrelationId("req");
}

export function createJobCorrelationId(): string {
  return createCorrelationId("job");
}

export function isCorrelationId(value: unknown): value is string {
  return typeof value === "string" && /^(req|job)_[a-f0-9]{32}$/.test(value);
}

/** Normalisasi header x-correlation-id dari klien; pakai baru bila tidak valid. */
export function resolveCorrelationId(headerValue: string | null | undefined): string {
  return isCorrelationId(headerValue) ? headerValue : createRequestCorrelationId();
}
