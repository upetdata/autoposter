import { createHash, randomUUID } from "node:crypto";
import { APIError, betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import IORedis from "ioredis";
import { getEnv } from "@autoposter/config";
import { PASSWORD_RESET_TTL_MINUTES } from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import {
  passwordChangedTemplate,
  resetPasswordTemplate,
  sendEmail,
  verifyEmailTemplate,
} from "@autoposter/email";
import { assertPasswordPolicy, hashPassword, verifyPassword } from "@/server/auth/password";
import { provisionPersonalWorkspace } from "@/server/auth/workspace-provisioning";

export const SESSION_SLIDING_DAYS = 7;
export const SESSION_UPDATE_AGE_HOURS = 24;
export const SESSION_ABSOLUTE_DAYS = 30;

export interface SecondaryStorageAdapter {
  get: (key: string) => Promise<string | null>;
  getAndDelete: (key: string) => Promise<string | null>;
  increment: (key: string, ttl: number) => Promise<number>;
  set: (key: string, value: string, ttl?: number) => Promise<void>;
  delete: (key: string) => Promise<void>;
}

const GET_AND_DELETE_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if value then
  redis.call('DEL', KEYS[1])
end
return value
`;

const INCREMENT_WITH_TTL_SCRIPT = `
local value = redis.call('INCR', KEYS[1])
if value == 1 and tonumber(ARGV[1]) > 0 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return value
`;

export function createSecondaryStorage(redis: IORedis): SecondaryStorageAdapter {
  return {
    async get(key) {
      return redis.get(key);
    },
    async getAndDelete(key) {
      const value = await redis.eval(GET_AND_DELETE_SCRIPT, 1, key);
      return typeof value === "string" ? value : null;
    },
    async increment(key, ttl) {
      const seconds = Math.max(1, Math.ceil(ttl));
      const value = await redis.eval(INCREMENT_WITH_TTL_SCRIPT, 1, key, seconds);
      return Number(value);
    },
    async set(key, value, ttl) {
      if (ttl === undefined) {
        await redis.set(key, value);
        return;
      }
      await redis.set(key, value, "EX", Math.max(1, Math.ceil(ttl)));
    },
    async delete(key) {
      await redis.del(key);
    },
  };
}

function shortTokenId(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

function logEmailFailure(event: string, error: unknown): void {
  console.error(
    JSON.stringify({
      level: "error",
      msg: "auth_email_failed",
      event,
      error: error instanceof Error ? error.name : typeof error,
    }),
  );
}

function createAuth() {
  const env = getEnv("web");
  const db = getPrisma();
  const isProduction = env.NODE_ENV === "production";

  const redis = new IORedis(env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableReadyCheck: false,
  });
  redis.on("error", (error) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "auth_redis_error",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  });

  return betterAuth({
    appName: "AutoPoster FB",
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [env.APP_URL],
    database: prismaAdapter(db, { provider: "postgresql" }),
    secondaryStorage: createSecondaryStorage(redis),
    // Rate limit auth ditangani wrapper Redis di server/auth/auth-rate-limit.ts (kebijakan PRD).
    rateLimit: { enabled: false },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      requireEmailVerification: false,
      autoSignIn: true,
      resetPasswordTokenExpiresIn: PASSWORD_RESET_TTL_MINUTES * 60,
      revokeSessionsOnPasswordReset: true,
      password: {
        hash: async (password) => {
          try {
            assertPasswordPolicy(password);
          } catch (error) {
            throw APIError.from("BAD_REQUEST", {
              code: "INVALID_PASSWORD",
              message: error instanceof Error ? error.message : "Password tidak valid.",
            });
          }
          return hashPassword(password);
        },
        verify: ({ hash, password }) => verifyPassword(hash, password),
      },
      sendResetPassword: async ({ user, url, token }) => {
        try {
          const template = resetPasswordTemplate({ name: user.name, url });
          await sendEmail({
            to: user.email,
            ...template,
            idempotencyKey: `reset-password/${user.id}/${shortTokenId(token)}`,
          });
        } catch (error) {
          logEmailFailure("reset_password", error);
        }
      },
      onPasswordReset: async ({ user }) => {
        try {
          const template = passwordChangedTemplate({ name: user.name });
          await sendEmail({
            to: user.email,
            ...template,
            idempotencyKey: `password-changed/${user.id}/${randomUUID()}`,
          });
        } catch (error) {
          logEmailFailure("password_changed", error);
        }
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user, url, token }) => {
        try {
          const template = verifyEmailTemplate({ name: user.name, url });
          await sendEmail({
            to: user.email,
            ...template,
            idempotencyKey: `verify-email/${user.id}/${shortTokenId(token)}`,
          });
        } catch (error) {
          logEmailFailure("verify_email", error);
        }
      },
    },
    session: {
      expiresIn: SESSION_SLIDING_DAYS * 24 * 60 * 60,
      updateAge: SESSION_UPDATE_AGE_HOURS * 60 * 60,
      storeSessionInDatabase: true,
    },
    advanced: {
      database: {
        // Schema memakai kolom UUID untuk User/Account/Session/Verification.
        generateId: "uuid",
      },
      useSecureCookies: isProduction,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: isProduction,
      },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            try {
              await provisionPersonalWorkspace(user.id, user.name, db);
            } catch (error) {
              // Jangan tinggalkan user tanpa workspace bila provisioning gagal.
              await db.user.delete({ where: { id: user.id } }).catch(() => undefined);
              throw error;
            }
          },
        },
      },
    },
    plugins: [nextCookies()],
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { __autoposterAuth?: AuthInstance };

/** Singleton Better Auth (aman terhadap hot reload; env & Prisma baru disentuh saat dipanggil). */
export function getAuth(): AuthInstance {
  if (!globalForAuth.__autoposterAuth) {
    globalForAuth.__autoposterAuth = createAuth();
  }
  return globalForAuth.__autoposterAuth;
}

export const auth: AuthInstance = new Proxy({} as AuthInstance, {
  get(_target, prop) {
    const instance = getAuth();
    const value = Reflect.get(instance, prop, instance);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});
