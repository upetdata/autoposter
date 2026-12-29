import { AsyncLocalStorage } from "node:async_hooks";
import { pino, type DestinationStream, type Logger } from "pino";

export type { Logger };

export const REDACTED = "[REDACTED]";

const SENSITIVE_KEYS = [
  "password",
  "token",
  "accessToken",
  "access_token",
  "refreshToken",
  "secret",
  "appSecret",
  "authorization",
  "cookie",
  "apiKey",
] as const;

const REDACT_PATHS: string[] = [
  ...SENSITIVE_KEYS,
  ...SENSITIVE_KEYS.map((key) => `*.${key}`),
  ...SENSITIVE_KEYS.map((key) => `*.*.${key}`),
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers['set-cookie']",
  "headers.authorization",
  "headers.cookie",
  "['set-cookie']",
];

const VALID_LEVELS = new Set([
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
]);

const correlationStorage = new AsyncLocalStorage<{ correlationId: string }>();

/** Jalankan fungsi async/sync dengan correlationId yang otomatis menempel di setiap log. */
export function withCorrelationId<T>(correlationId: string, fn: () => T): T {
  return correlationStorage.run({ correlationId }, fn);
}

export function getCorrelationId(): string | undefined {
  return correlationStorage.getStore()?.correlationId;
}

export interface CreateLoggerOptions {
  level?: string;
  destination?: DestinationStream;
}

function resolveLevel(level?: string): string {
  const candidate = level ?? process.env.LOG_LEVEL ?? "info";
  return VALID_LEVELS.has(candidate) ? candidate : "info";
}

/** Logger JSON terstruktur dengan redaksi field sensitif dan correlationId dari AsyncLocalStorage. */
export function createLogger(service: string, options: CreateLoggerOptions = {}): Logger {
  const config = {
    level: resolveLevel(options.level),
    base: {
      service,
      env: process.env.NODE_ENV ?? "development",
      version: process.env.APP_VERSION ?? "0.1.0",
    },
    redact: { paths: REDACT_PATHS, censor: REDACTED },
    mixin() {
      const correlationId = getCorrelationId();
      return correlationId ? { correlationId } : {};
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };
  return options.destination
    ? pino(config, options.destination)
    : pino(config);
}
