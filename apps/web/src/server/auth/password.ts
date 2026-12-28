import { hash, verify, type Algorithm } from "@node-rs/argon2";
import { z } from "zod";

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/** Nilai enum `Algorithm.Argon2id` (const enum tidak bisa diakses langsung dengan isolatedModules). */
const ARGON2ID = 2 as Algorithm;

/** Argon2id: 64 MiB, 3 iterasi, paralel 4, output 32 byte. */
export const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
  outputLen: 32,
} as const;

export const passwordPolicySchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password minimal ${PASSWORD_MIN_LENGTH} karakter.`)
  .max(PASSWORD_MAX_LENGTH, `Password maksimal ${PASSWORD_MAX_LENGTH} karakter.`)
  .regex(/[A-Za-z]/, "Password harus mengandung huruf.")
  .regex(/\d/, "Password harus mengandung angka.");

export type PasswordPolicyResult =
  | { ok: true }
  | { ok: false; message: string };

export function checkPasswordPolicy(password: string): PasswordPolicyResult {
  const result = passwordPolicySchema.safeParse(password);
  if (result.success) return { ok: true };
  return { ok: false, message: result.error.issues[0]?.message ?? "Password tidak valid." };
}

export function assertPasswordPolicy(password: string): void {
  const result = checkPasswordPolicy(password);
  if (!result.ok) throw new Error(result.message);
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(hashValue: string, password: string): Promise<boolean> {
  try {
    return await verify(hashValue, password, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}
