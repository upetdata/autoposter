import type * as SentryNext from "@sentry/nextjs";
import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

type SentryOptions = Parameters<typeof SentryNext.init>[0];
type DataCollection = NonNullable<SentryOptions["dataCollection"]>;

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

export function scrubSensitiveEvent(event: ErrorEvent, correlationId?: string): ErrorEvent {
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

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  if (breadcrumb.data && typeof breadcrumb.data === "object") {
    scrubRecord(breadcrumb.data as Record<string, unknown>);
  }
  return breadcrumb;
}

export interface SentryOptionsInput {
  dsn?: string;
  environment?: string;
  release?: string;
  nodeEnv?: string;
  getCorrelationId?: () => string | undefined;
}

export type WebSentryOptions = SentryOptions & {
  sendDefaultPii: false;
  dataCollection: DataCollection;
};

export function createSentryOptions(input: SentryOptionsInput = {}): WebSentryOptions {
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
      return scrubSensitiveEvent(event, input.getCorrelationId?.());
    },
    beforeBreadcrumb(breadcrumb) {
      return scrubBreadcrumb(breadcrumb);
    },
  };
}
