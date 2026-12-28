import { config as loadDotenv } from "dotenv";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";

/** Cari file .env di root monorepo lalu muat tanpa menimpa env yang sudah ada. */
export function loadRootEnv(startDir = process.cwd()): void {
  let dir = resolve(startDir);
  for (let i = 0; i < 8; i += 1) {
    const candidate = join(dir, ".env");
    if (existsSync(candidate)) {
      loadDotenv({ path: candidate, override: false, quiet: true });
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
}

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());
const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());

function isBase64Key32(value: string): boolean {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) return false;
  const decoded = Buffer.from(value, "base64");
  return decoded.length === 32 && decoded.toString("base64") === value;
}

const encryptionKey = z
  .string()
  .refine(isBase64Key32, "harus base64 valid dari tepat 32 byte");

const optionalEncryptionKey = z.preprocess(
  emptyToUndefined,
  encryptionKey.optional(),
);

const nodeEnv = z.enum(["development", "test", "production"]).default("development");
const logLevel = z
  .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
  .default("info");

export const commonEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  APP_URL: z.string().url(),
  APP_VERSION: z.string().min(1).default("0.1.0"),
  DATABASE_URL: z.string().min(1, "wajib diisi"),
  REDIS_URL: z.string().min(1, "wajib diisi"),
  META_APP_ID: z.string().min(1, "wajib diisi"),
  META_APP_SECRET: z.string().min(1, "wajib diisi"),
  META_GRAPH_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/, "format harus v<major>.<minor>, contoh v27.0")
    .default("v27.0"),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1, "wajib diisi"),
  TOKEN_ENCRYPTION_KEY: encryptionKey,
  TOKEN_ENCRYPTION_KEY_PREVIOUS: optionalEncryptionKey,
  TOKEN_ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).default(1),
  R2_ACCOUNT_ID: z.string().min(1, "wajib diisi"),
  R2_ACCESS_KEY_ID: z.string().min(1, "wajib diisi"),
  R2_SECRET_ACCESS_KEY: z.string().min(1, "wajib diisi"),
  R2_BUCKET: z.string().min(1, "wajib diisi"),
  R2_ENDPOINT: z.string().url(),
  OPENAI_API_KEY: z.string().min(1, "wajib diisi"),
  AI_MODEL: z.string().min(1),
  RESEND_API_KEY: z.string().min(1, "wajib diisi"),
  EMAIL_FROM: z.string().min(1, "wajib diisi"),
  SENTRY_DSN: optionalUrl,
  LOG_LEVEL: logLevel,
  AUDIT_HASH_SECRET: optionalString,
});

export const webEnvSchema = commonEnvSchema.extend({
  BETTER_AUTH_SECRET: z.string().min(32, "minimal 32 karakter"),
  BETTER_AUTH_URL: z.string().url(),
  META_REDIRECT_URI: z.string().url(),
  CRON_SECRET: z.string().min(16, "minimal 16 karakter"),
});

export const workerEnvSchema = commonEnvSchema.extend({
  PUBLISH_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  WORKER_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
});

export type CommonEnv = z.infer<typeof commonEnvSchema>;
export type WebEnv = z.infer<typeof webEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;
export type EnvKind = "common" | "web" | "worker";

/** Format error tanpa pernah menyertakan nilai variabel (mencegah bocornya secret). */
export function formatEnvError(error: z.ZodError): string {
  const lines = error.issues.map((issue) => {
    const field = issue.path.join(".") || "(env)";
    return `- ${field}: ${issue.message}`;
  });
  return `Konfigurasi environment tidak valid:\n${lines.join("\n")}`;
}

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Konfigurasi environment tidak valid:\n${issues.join("\n")}`);
    this.name = "EnvValidationError";
  }
}

function schemaFor(kind: EnvKind) {
  if (kind === "web") return webEnvSchema;
  if (kind === "worker") return workerEnvSchema;
  return commonEnvSchema;
}

export function parseEnv<K extends EnvKind>(
  kind: K,
  source: NodeJS.ProcessEnv | Record<string, unknown> = process.env,
): K extends "web" ? WebEnv : K extends "worker" ? WorkerEnv : CommonEnv {
  const schema = schemaFor(kind);
  const result = schema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const field = issue.path.join(".") || "(env)";
      return `${field}: ${issue.message}`;
    });
    throw new EnvValidationError(issues);
  }
  return result.data as K extends "web" ? WebEnv : K extends "worker" ? WorkerEnv : CommonEnv;
}

const cached: Partial<Record<EnvKind, unknown>> = {};

export function getEnv<K extends EnvKind>(
  kind: K,
  options: { source?: NodeJS.ProcessEnv | Record<string, unknown>; reload?: boolean } = {},
): K extends "web" ? WebEnv : K extends "worker" ? WorkerEnv : CommonEnv {
  if (options.reload || !(kind in cached)) {
    if (!options.source) loadRootEnv();
    cached[kind] = parseEnv(kind, options.source ?? process.env);
  }
  return cached[kind] as K extends "web" ? WebEnv : K extends "worker" ? WorkerEnv : CommonEnv;
}

/** Reset cache (dipakai unit test). */
export function resetEnvCache(): void {
  for (const key of Object.keys(cached)) delete cached[key as EnvKind];
}

export type { z };
export { z as zod };
