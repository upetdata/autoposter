import * as Sentry from "@sentry/node";
import type { Breadcrumb, ErrorEvent, NodeOptions } from "@sentry/node";

type DataCollection = NonNullable<NodeOptions["dataCollection"]>;
import { createLogger, getCorrelationId } from "@autoposter/core";

export const workerLogger = createLogger("worker");

const SENSITIVE_KEYS = new Set([
  "password",
  "token",
  "access_token",
  "accesstoken",
  "refresh_token",
  "refreshtoken",
  "secret",
  "appsecret",
  "app_secret",
  "authorization",
  "cookie",
  "set-cookie",
  "apikey",
  "api_key",
]);

const SENSITIVE_HEADERS = new Set(["authorization", "cookie", "set-cookie"]);

function scrubRecord(record: Record<string, unknown>, depth = 0): void {
  if (depth > 6) return;
  for (const key of Object.keys(record)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      delete record[key];
      continue;
    }
    const value = record[key];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      scrubRecord(value as Record<string, unknown>, depth + 1);
    }
  }
}

function scrubHeaders(headers: Record<string, unknown> | undefined): void {
  if (!headers) return;
  for (const key of Object.keys(headers)) {
    if (SENSITIVE_HEADERS.has(key.toLowerCase())) delete headers[key];
  }
}

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  if (breadcrumb.data && typeof breadcrumb.data === "object") {
    scrubRecord(breadcrumb.data as Record<string, unknown>);
  }
  return breadcrumb;
}

export function scrubSensitiveEvent(
  event: ErrorEvent,
  correlationId?: string,
): ErrorEvent {
  if (event.request) {
    scrubHeaders(event.request.headers as Record<string, unknown> | undefined);
    if (event.request.data && typeof event.request.data === "object") {
      scrubRecord(event.request.data as Record<string, unknown>);
    }
  }
  if (event.extra) scrubRecord(event.extra);
  if (event.contexts) scrubRecord(event.contexts);
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map((crumb) => scrubBreadcrumb(crumb));
  }
  if (correlationId) {
    event.tags = { ...event.tags, correlationId };
  }
  return event;
}

export interface WorkerSentryOptionsInput {
  dsn?: string;
  environment?: string;
  release?: string;
  nodeEnv?: string;
}

export type WorkerSentryOptions = NodeOptions & {
  sendDefaultPii: false;
  dataCollection: DataCollection;
};

export function createWorkerSentryOptions(
  input: WorkerSentryOptionsInput = {},
): WorkerSentryOptions {
  const nodeEnv = input.nodeEnv ?? process.env.NODE_ENV ?? "development";
  return {
    dsn: input.dsn,
    environment: input.environment ?? nodeEnv,
    release: input.release ?? process.env.APP_VERSION ?? "0.1.0",
    sendDefaultPii: false,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    tracesSampleRate: nodeEnv === "production" ? 0.1 : 0,
    beforeSend(event) {
      return scrubSensitiveEvent(event, getCorrelationId());
    },
    beforeBreadcrumb(breadcrumb) {
      return scrubBreadcrumb(breadcrumb);
    },
  };
}

export function initTelemetry(env?: {
  SENTRY_DSN?: string;
  NODE_ENV?: string;
  APP_VERSION?: string;
}): boolean {
  const dsn = env?.SENTRY_DSN ?? process.env.SENTRY_DSN;
  if (!dsn) return false;
  Sentry.init(
    createWorkerSentryOptions({
      dsn,
      environment: env?.NODE_ENV ?? process.env.NODE_ENV,
      release: env?.APP_VERSION ?? process.env.APP_VERSION,
      nodeEnv: env?.NODE_ENV ?? process.env.NODE_ENV,
    }),
  );
  return true;
}

export interface ProcessErrorHandlerOptions {
  exit?: (code: number) => void;
  flush?: (timeoutMs: number) => Promise<boolean>;
  logger?: ReturnType<typeof createLogger>;
  target?: NodeJS.Process;
}

/** Tangkap error tak tertangani ke Sentry + log, flush 2 detik, lalu keluar(1). */
export function installProcessErrorHandlers(
  options: ProcessErrorHandlerOptions = {},
): () => void {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const flush = options.flush ?? ((timeoutMs: number) => Sentry.flush(timeoutMs));
  const log = options.logger ?? workerLogger;
  const target = options.target ?? process;
  const seen = new Set<unknown>();

  const handle = (event: string, error: unknown) => {
    if (seen.has(error)) return;
    seen.add(error);
    const err = error instanceof Error ? error : new Error(String(error));
    const correlationId = getCorrelationId();
    log.error(
      { event, error: err.name, errorMessage: err.message, correlationId },
      event,
    );
    Sentry.captureException(err, {
      tags: correlationId ? { correlationId } : undefined,
    });
    void Promise.resolve()
      .then(() => flush(2_000))
      .catch(() => false)
      .finally(() => exit(1));
  };

  const onRejection = (reason: unknown) => handle("worker_unhandled_rejection", reason);
  const onException = (error: Error) => handle("worker_uncaught_exception", error);
  target.on("unhandledRejection", onRejection);
  target.on("uncaughtException", onException);

  return () => {
    target.off("unhandledRejection", onRejection);
    target.off("uncaughtException", onException);
  };
}
