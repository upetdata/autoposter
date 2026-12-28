import { describe, expect, it, beforeEach } from "vitest";
import {
  decryptToken,
  encryptToken,
  generateSecureToken,
  hashIp,
  hashToken,
  loadTokenKeyring,
  safeEqual,
  signOAuthState,
  verifyOAuthState,
} from "./crypto";

const KEY_V1 = Buffer.alloc(32, 1).toString("base64");
const KEY_V2 = Buffer.alloc(32, 2).toString("base64");

describe("encryptToken / decryptToken", () => {
  const keyring = { current: Buffer.from(KEY_V1, "base64"), version: 1 };

  it("roundtrip enkripsi & dekripsi", () => {
    const encrypted = encryptToken("EAAGm0PX4ZCpsBAexampletoken", { keyring });
    expect(encrypted.keyVersion).toBe(1);
    expect(encrypted.ciphertext).not.toContain("EAAGm0PX4ZCpsBA");
    expect(encrypted.iv.length).toBeGreaterThan(0);
    expect(encrypted.authTag.length).toBeGreaterThan(0);
    expect(decryptToken(encrypted, { keyring })).toBe("EAAGm0PX4ZCpsBAexampletoken");
  });

  it("hasil enkripsi berbeda tiap panggilan (IV acak)", () => {
    const a = encryptToken("sama", { keyring });
    const b = encryptToken("sama", { keyring });
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it("menolak ciphertext atau authTag yang dimodifikasi", () => {
    const encrypted = encryptToken("token-rahasia", { keyring });
    const tamperedCipher = Buffer.from(encrypted.ciphertext, "base64");
    tamperedCipher[0] = (tamperedCipher[0] ?? 0) ^ 0xff;
    expect(() =>
      decryptToken({ ...encrypted, ciphertext: tamperedCipher.toString("base64") }, { keyring }),
    ).toThrow(/Gagal mendekripsi token/);

    const tamperedTag = Buffer.from(encrypted.authTag, "base64");
    tamperedTag[0] = (tamperedTag[0] ?? 0) ^ 0xff;
    expect(() =>
      decryptToken({ ...encrypted, authTag: tamperedTag.toString("base64") }, { keyring }),
    ).toThrow(/Gagal mendekripsi token/);
  });

  it("token dengan kunci lama tetap bisa didekripsi setelah rotasi", () => {
    const oldEncrypted = encryptToken("token-lama", { keyring });
    const rotated = {
      current: Buffer.from(KEY_V2, "base64"),
      previous: Buffer.from(KEY_V1, "base64"),
      version: 2,
    };
    const decrypted = decryptToken(oldEncrypted, { keyring: rotated });
    expect(decrypted).toBe("token-lama");

    const newEncrypted = encryptToken("token-baru", { keyring: rotated });
    expect(newEncrypted.keyVersion).toBe(2);
    expect(decryptToken(newEncrypted, { keyring: rotated })).toBe("token-baru");
  });

  it("gagal bila kunci tidak cocok sama sekali", () => {
    const encrypted = encryptToken("x", { keyring });
    const wrong = { current: Buffer.from(KEY_V2, "base64"), version: 1 };
    expect(() => decryptToken(encrypted, { keyring: wrong })).toThrow(/Gagal mendekripsi token/);
  });

  it("loadTokenKeyring menolak kunci bukan 32 byte dan pesan tidak memuat nilai", () => {
    const badKey = Buffer.alloc(16, 9).toString("base64");
    expect(() => loadTokenKeyring({ TOKEN_ENCRYPTION_KEY: badKey })).toThrow(/32 byte/);
    try {
      loadTokenKeyring({ TOKEN_ENCRYPTION_KEY: badKey });
    } catch (error) {
      expect((error as Error).message).not.toContain(badKey);
    }
  });

  it("loadTokenKeyring membaca kunci previous & versi", () => {
    const keyringLoaded = loadTokenKeyring({
      TOKEN_ENCRYPTION_KEY: KEY_V2,
      TOKEN_ENCRYPTION_KEY_PREVIOUS: KEY_V1,
      TOKEN_ENCRYPTION_KEY_VERSION: "2",
    });
    expect(keyringLoaded.version).toBe(2);
    expect(keyringLoaded.previous?.equals(Buffer.from(KEY_V1, "base64"))).toBe(true);
  });
});

describe("OAuth state", () => {
  const secret = "test-secret-untuk-oauth-state-32";
  const state = {
    workspaceId: "ws-1",
    userId: "user-1",
    nonce: "nonce-acak",
    exp: 2_000_000,
  };

  it("sign & verify mengembalikan payload yang sama", () => {
    const token = signOAuthState(state, { secret });
    expect(token.split(".")).toHaveLength(2);
    expect(verifyOAuthState(token, { secret, now: 1_000_000 })).toEqual(state);
  });

  it("menolak signature yang diubah", () => {
    const token = signOAuthState(state, { secret });
    const [payload, sig] = token.split(".");
    const tampered = `${payload}.${sig?.slice(0, -2)}xx`;
    expect(verifyOAuthState(tampered, { secret, now: 1_000_000 })).toBeNull();
  });

  it("menolak state kedaluwarsa", () => {
    const token = signOAuthState(state, { secret });
    expect(verifyOAuthState(token, { secret, now: 2_000_000 })).toBeNull();
    expect(verifyOAuthState(token, { secret, now: 2_000_001 })).toBeNull();
  });

  it("menolak payload diubah (signature tidak cocok)", () => {
    const token = signOAuthState(state, { secret });
    const [, sig] = token.split(".");
    const fakePayload = Buffer.from(
      JSON.stringify({ ...state, workspaceId: "ws-lain" }),
    ).toString("base64url");
    expect(verifyOAuthState(`${fakePayload}.${sig}`, { secret, now: 1_000_000 })).toBeNull();
  });
});

describe("hash & safeEqual", () => {
  it("hashIp deterministik dan bukan IP mentah", () => {
    const hashed = hashIp("203.0.113.10", { secret: "audit-secret-1234567890" });
    expect(hashed).toMatch(/^[a-f0-9]{64}$/);
    expect(hashed).not.toContain("203.0.113.10");
    expect(hashIp("203.0.113.10", { secret: "audit-secret-1234567890" })).toBe(hashed);
    expect(hashIp("203.0.113.11", { secret: "audit-secret-1234567890" })).not.toBe(hashed);
  });

  it("hashIp mengabaikan AUDIT_HASH_SECRET kosong dan fallback ke TOKEN_ENCRYPTION_KEY", () => {
    const previousAudit = process.env.AUDIT_HASH_SECRET;
    const previousToken = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.AUDIT_HASH_SECRET = "";
    process.env.TOKEN_ENCRYPTION_KEY = "token-key-fallback-1234567890";
    try {
      expect(hashIp("203.0.113.10")).toBe(
        hashIp("203.0.113.10", { secret: "token-key-fallback-1234567890" }),
      );
    } finally {
      if (previousAudit === undefined) delete process.env.AUDIT_HASH_SECRET;
      else process.env.AUDIT_HASH_SECRET = previousAudit;
      if (previousToken === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
      else process.env.TOKEN_ENCRYPTION_KEY = previousToken;
    }
  });

  it("hashToken deterministik & berbeda untuk token berbeda", () => {
    const secret = "token-secret-1234567890";
    expect(hashToken("abc", { secret })).toBe(hashToken("abc", { secret }));
    expect(hashToken("abc", { secret })).not.toBe(hashToken("abd", { secret }));
  });

  it("safeEqual membandingkan string & buffer", () => {
    expect(safeEqual("rahasia", "rahasia")).toBe(true);
    expect(safeEqual("rahasia", "rahasla")).toBe(false);
    expect(safeEqual("pendek", "lebih-panjang")).toBe(false);
    expect(safeEqual(Buffer.from("a"), Buffer.from("a"))).toBe(true);
  });

  it("generateSecureToken menghasilkan token acak base64url", () => {
    const a = generateSecureToken();
    const b = generateSecureToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

let originalEnv: NodeJS.ProcessEnv;
beforeEach(() => {
  originalEnv = { ...process.env };
  return () => {
    process.env = originalEnv;
  };
});
