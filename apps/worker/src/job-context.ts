import type { Job } from "bullmq";
import { isCorrelationId, withCorrelationId, type Logger } from "@autoposter/core";
import { workerLogger } from "./telemetry";

export interface JobLogContext {
  correlationId: string;
  jobId: string;
  queueName: string;
  attempt: number;
  workspaceId?: string;
  scheduleId?: string;
}

export interface JobContextLogger {
  logger: Logger;
  context: JobLogContext;
}

type JobLike = Pick<Job, "id" | "data" | "attemptsMade">;

function pickString(data: unknown, key: string): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const value = (data as Record<string, unknown>)[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function buildJobContext(job: JobLike, queueName: string): JobLogContext {
  const jobId = job.id ?? "unknown";
  const attempt = (job.attemptsMade ?? 0) + 1;
  const dataCorrelationId = pickString(job.data, "correlationId");
  const correlationId =
    dataCorrelationId && isCorrelationId(dataCorrelationId)
      ? dataCorrelationId
      : `job_${jobId}_${attempt}`;
  const workspaceId = pickString(job.data, "workspaceId");
  const scheduleId = pickString(job.data, "scheduleId");
  return {
    correlationId,
    jobId,
    queueName,
    attempt,
    ...(workspaceId ? { workspaceId } : {}),
    ...(scheduleId ? { scheduleId } : {}),
  };
}

/** Jalankan handler job di dalam ALS correlationId + child logger terikat konteks job. */
export function runJobWithContext<T>(
  job: JobLike,
  queueName: string,
  fn: (ctx: JobContextLogger) => Promise<T>,
): Promise<T> {
  const context = buildJobContext(job, queueName);
  const logger = workerLogger.child({
    correlationId: context.correlationId,
    jobId: context.jobId,
    queueName: context.queueName,
    attempt: context.attempt,
    ...(context.workspaceId ? { workspaceId: context.workspaceId } : {}),
    ...(context.scheduleId ? { scheduleId: context.scheduleId } : {}),
  });
  return withCorrelationId(context.correlationId, () => fn({ logger, context }));
}
