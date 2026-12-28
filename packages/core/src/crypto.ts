import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";

export interface EncryptedToken {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
}

interface Keyring {
  current: Buffer;
  previous?: Buffer;
  version: number;
}

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const ALGORITHM = "aes-256-gcm";

function decodeKey(value: string, field: string): Buffer {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new Error(`${field} harus berupa base64 valid dari 32 byte.`);
  }
  const buffer = Buffer.from(value, "base64");
  if (buffer.length !== 32 || buffer.toString("base64") !== value) {
    throw new Error(`${field} harus berupa base64 valid dari 32 byte.`);
  }
  return buffer;
}

const tokenEnvSchema = z.object({
  TOKEN_ENCRYPTION_KEY: z.string().min(1),
  TOKEN_ENCRYPTION_KEY_PREVIOUS: z.string().optional(),
  TOKEN_ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).default(1),
});

export function loadTokenKeyring(
  source: Record<string, string | undefined> = process.env,
): Keyring {
  const parsed = tokenEnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error("Konfigurasi kunci enkripsi token tidak lengkap.");
  }
  const current = decodeKey(parsed.data.TOKEN_ENCRYPTION_KEY, "TOKEN_ENCRYPTION_KEY");
  const previous = parsed.data.TOKEN_ENCRYPTION_KEY_PREVIOUS
    ? decodeKey(parsed.data.TOKEN_ENCRYPTION_KEY_PREVIOUS, "TOKEN_ENCRYPTION_KEY_PREVIOUS")
    : undefined;
  return { current, previous, version: parsed.data.TOKEN_ENCRYPTION_KEY_VERSION };
}

export function encryptToken(
  plaintext: string,
  options: { keyring?: Keyring } = {},
): EncryptedToken {
  const keyring = options.keyring ?? loadTokenKeyring();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, keyring.current, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion: keyring.version,
  };
}

function tryDecrypt(key: Buffer, payload: EncryptedToken, iv: Buffer, authTag: Buffer): string {
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export function decryptToken(
  payload: EncryptedToken,
  options: { keyring?: Keyring } = {},
): string {
  const keyring = options.keyring ?? loadTokenKeyring();
  let iv: Buffer;
  let authTag: Buffer;
  try {
    iv = Buffer.from(payload.iv, "base64");
    authTag = Buffer.from(payload.authTag, "base64");
  } catch {
    throw new Error("Gagal mendekripsi token.");
  }
  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error("Gagal mendekripsi token.");
  }

  const candidates: Array<Buffer | undefined> =
    payload.keyVersion === keyring.version
      ? [keyring.current, keyring.previous]
      : [keyring.previous, keyring.current];

  for (const key of candidates) {
    if (!key) continue;
    try {
      return tryDecrypt(key, payload, iv, authTag);
    } catch {
      // coba kunci berikutnya (rotasi kunci)
    }
  }
  throw new Error("Gagal mendekripsi token.");
}

// ── OAuth state ──────────────────────────────────────────────────────

export const oauthStateSchema = z.object({
  workspaceId: z.string().min(1),
  userId: z.string().min(1),
  nonce: z.string().min(1),
  exp: z.number().finite(),
});
export type OAuthState = z.infer<typeof oauthStateSchema>;

function resolveOAuthSecret(secret?: string): string {
  const value =
    secret ?? process.env.BETTER_AUTH_SECRET ?? process.env.TOKEN_ENCRYPTION_KEY ?? "";
  if (value.length < 16) {
    throw new Error("Secret penandatangan state OAuth belum dikonfigurasi.");
  }
  return value;
}

function signPayload(encodedPayload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(encodedPayload).digest();
}

export function signOAuthState(
  state: OAuthState,
  options: { secret?: string } = {},
): string {
  const payload = oauthStateSchema.parse(state);
  const secret = resolveOAuthSecret(options.secret);
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = signPayload(encoded, secret).toString("base64url");
  return `${encoded}.${signature}`;
}

export function verifyOAuthState(
  token: string,
  options: { secret?: string; now?: number } = {},
): OAuthState | null {
  try {
    const secret = resolveOAuthSecret(options.secret);
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [encoded, signature] = parts;
    if (!encoded || !signature) return null;

    const expected = signPayload(encoded, secret);
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

    const parsed = oauthStateSchema.safeParse(
      JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")),
    );
    if (!parsed.success) return null;

    const now = options.now ?? Date.now();
    if (parsed.data.exp <= now) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

// ── HMAC hash & perbandingan aman ────────────────────────────────────

function resolveAuditSecret(secret?: string): string {
  const value = [secret, process.env.AUDIT_HASH_SECRET, process.env.TOKEN_ENCRYPTION_KEY].find(
    (candidate) => typeof candidate === "string" && candidate.trim().length >= 16,
  );
  if (!value) {
    throw new Error("Secret hash belum dikonfigurasi.");
  }
  return value.trim();
}

export function hmacHex(value: string, secret: string): string {
  return createHmac("sha256", secret).update(value).digest("hex");
}

/** Hash IP mentah untuk audit (HMAC-SHA256, tidak dapat dibalik). */
export function hashIp(ip: string, options: { secret?: string } = {}): string {
  return hmacHex(ip.trim(), resolveAuditSecret(options.secret));
}

/** Hash token undangan/reset agar token mentah tidak pernah disimpan di DB. */
export function hashToken(token: string, options: { secret?: string } = {}): string {
  const secret =
    [
      options.secret,
      process.env.AUDIT_HASH_SECRET,
      process.env.BETTER_AUTH_SECRET,
      process.env.TOKEN_ENCRYPTION_KEY,
    ]
      .find((value) => typeof value === "string" && value.trim().length > 0)
      ?.trim() ?? "";
  if (secret.length < 16) {
    throw new Error("Secret hash token belum dikonfigurasi.");
  }
  return hmacHex(token, secret);
}

/** Perbandingan string/buffer tahan timing attack (hash dulu agar panjang sama). */
export function safeEqual(a: string | Buffer, b: string | Buffer): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

/** Token acak base64url (mis. undangan tim). */
export function generateSecureToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
