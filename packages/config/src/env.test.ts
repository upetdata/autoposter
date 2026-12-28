import { describe, expect, it } from "vitest";
import {
  EnvValidationError,
  commonEnvSchema,
  parseEnv,
  workerEnvSchema,
  webEnvSchema,
} from "./env";

// 32 byte base64 ("0123456789abcdef0123456789abcdef")
const VALID_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
const OTHER_VALID_KEY = Buffer.alloc(32, 7).toString("base64");

const common = {
  NODE_ENV: "test",
  APP_URL: "http://localhost:3000",
  APP_VERSION: "0.1.0",
  DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/autoposter",
  REDIS_URL: "redis://localhost:6379",
  META_APP_ID: "meta-app-id",
  META_APP_SECRET: "meta-secret",
  META_GRAPH_VERSION: "v27.0",
  META_WEBHOOK_VERIFY_TOKEN: "webhook-token",
  TOKEN_ENCRYPTION_KEY: VALID_KEY,
  TOKEN_ENCRYPTION_KEY_VERSION: "1",
  R2_ACCOUNT_ID: "acc",
  R2_ACCESS_KEY_ID: "access",
  R2_SECRET_ACCESS_KEY: "r2-secret",
  R2_BUCKET: "bucket",
  R2_ENDPOINT: "https://r2.example.com",
  OPENAI_API_KEY: "sk-test",
  AI_MODEL: "gpt-test",
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "AutoPoster <no-reply@example.com>",
  LOG_LEVEL: "info",
};

const web = {
  ...common,
  BETTER_AUTH_SECRET: "x".repeat(40),
  BETTER_AUTH_URL: "http://localhost:3000",
  META_REDIRECT_URI: "http://localhost:3000/api/meta/oauth/callback",
  CRON_SECRET: "cron-secret-1234567890",
};

const worker = {
  ...common,
  PUBLISH_CONCURRENCY: "5",
  WORKER_PORT: "3001",
};

describe("env validation", () => {
  it("menerima env web valid dan memberi default", () => {
    const parsed = webEnvSchema.parse(web);
    expect(parsed.META_GRAPH_VERSION).toBe("v27.0");
    expect(parsed.TOKEN_ENCRYPTION_KEY_VERSION).toBe(1);
    expect(parsed.LOG_LEVEL).toBe("info");
  });

  it("menerima env worker valid dengan default concurrency & port", () => {
    const parsed = workerEnvSchema.parse(common);
    expect(parsed.PUBLISH_CONCURRENCY).toBe(5);
    expect(parsed.WORKER_PORT).toBe(3001);
  });

  it("menerima SENTRY_DSN kosong sebagai undefined", () => {
    const parsed = commonEnvSchema.parse({ ...common, SENTRY_DSN: "" });
    expect(parsed.SENTRY_DSN).toBeUndefined();
  });

  it("menolak variabel wajib yang hilang dengan pesan jelas", () => {
    const { DATABASE_URL: _missing, ...withoutDb } = web;
    expect(() => parseEnv("web", withoutDb)).toThrow(EnvValidationError);
    try {
      parseEnv("web", withoutDb);
    } catch (error) {
      expect((error as EnvValidationError).issues.join("\n")).toContain("DATABASE_URL");
    }
  });

  it("menolak TOKEN_ENCRYPTION_KEY yang bukan 32 byte", () => {
    const shortKey = Buffer.alloc(16, 1).toString("base64");
    expect(() => parseEnv("web", { ...web, TOKEN_ENCRYPTION_KEY: shortKey })).toThrow(
      /TOKEN_ENCRYPTION_KEY/,
    );
  });

  it("menolak TOKEN_ENCRYPTION_KEY_PREVIOUS yang bukan 32 byte", () => {
    expect(() =>
      parseEnv("web", { ...web, TOKEN_ENCRYPTION_KEY_PREVIOUS: "not-base64" }),
    ).toThrow(/TOKEN_ENCRYPTION_KEY_PREVIOUS/);
  });

  it("menerima TOKEN_ENCRYPTION_KEY_PREVIOUS valid", () => {
    const parsed = parseEnv("web", { ...web, TOKEN_ENCRYPTION_KEY_PREVIOUS: OTHER_VALID_KEY });
    expect(parsed.TOKEN_ENCRYPTION_KEY_PREVIOUS).toBe(OTHER_VALID_KEY);
  });

  it("menolak BETTER_AUTH_SECRET < 32 karakter & CRON_SECRET < 16 karakter", () => {
    expect(() => parseEnv("web", { ...web, BETTER_AUTH_SECRET: "short" })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
    expect(() => parseEnv("web", { ...web, CRON_SECRET: "short" })).toThrow(/CRON_SECRET/);
  });

  it("pesan error tidak membocorkan nilai secret", () => {
    const secret = "super-secret-value-should-not-appear";
    try {
      parseEnv("web", { ...web, BETTER_AUTH_SECRET: secret, DATABASE_URL: undefined });
      throw new Error("should fail");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toContain(secret);
      expect(message).toContain("DATABASE_URL");
    }
  });

  it("parseEnv('worker') memakai skema worker", () => {
    const parsed = parseEnv("worker", { ...worker, PUBLISH_CONCURRENCY: "8", WORKER_PORT: "4001" });
    expect(parsed.PUBLISH_CONCURRENCY).toBe(8);
    expect(parsed.WORKER_PORT).toBe(4001);
  });
});
