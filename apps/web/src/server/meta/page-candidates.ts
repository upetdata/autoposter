import {
  OAUTH_STATE_TTL_MINUTES,
  decryptToken,
  encryptToken,
  type EncryptedToken,
} from "@autoposter/core";
import type { ManagedPage } from "@autoposter/meta";
import { getRedisConnection } from "@autoposter/queue";

/** Kandidat Halaman disimpan 10 menit setelah OAuth; setelah itu ambil ulang dari Meta. */
export const PAGE_CANDIDATES_TTL_SECONDS = OAUTH_STATE_TTL_MINUTES * 60;

export interface MetaCandidateRedis {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: "EX", ttlSeconds: number): Promise<unknown>;
}

interface StoredPageCandidate {
  fbPageId: string;
  name: string;
  pictureUrl: string | null;
  tasks: string[];
  canCreateContent: boolean;
  pageToken: EncryptedToken;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEncryptedToken(value: unknown): EncryptedToken | null {
  if (!isRecord(value)) return null;
  const { ciphertext, iv, authTag, keyVersion } = value;
  if (typeof ciphertext !== "string" || typeof iv !== "string" || typeof authTag !== "string") {
    return null;
  }
  if (typeof keyVersion !== "number" || !Number.isInteger(keyVersion) || keyVersion < 1) {
    return null;
  }
  return { ciphertext, iv, authTag, keyVersion };
}

function parseStoredCandidate(value: unknown): StoredPageCandidate | null {
  if (!isRecord(value)) return null;
  if (typeof value.fbPageId !== "string" || value.fbPageId === "") return null;
  if (typeof value.name !== "string") return null;
  if (value.pictureUrl !== null && typeof value.pictureUrl !== "string") return null;
  if (!Array.isArray(value.tasks) || !value.tasks.every((task) => typeof task === "string")) {
    return null;
  }
  if (typeof value.canCreateContent !== "boolean") return null;
  const pageToken = parseEncryptedToken(value.pageToken);
  if (!pageToken) return null;
  return {
    fbPageId: value.fbPageId,
    name: value.name,
    pictureUrl: value.pictureUrl,
    tasks: value.tasks as string[],
    canCreateContent: value.canCreateContent,
    pageToken,
  };
}

export function pageCandidatesKey(workspaceId: string, metaAccountId: string): string {
  return `meta:oauth:${workspaceId}:${metaAccountId}`;
}

function resolveRedis(redis?: MetaCandidateRedis): MetaCandidateRedis {
  return redis ?? getRedisConnection();
}

/** Simpan kandidat Halaman ke Redis; token Halaman dienkripsi sebelum ditulis. */
export async function savePageCandidates(
  workspaceId: string,
  metaAccountId: string,
  pages: readonly ManagedPage[],
  options: { redis?: MetaCandidateRedis; ttlSeconds?: number } = {},
): Promise<void> {
  const stored: StoredPageCandidate[] = pages.map((page) => ({
    fbPageId: page.fbPageId,
    name: page.name,
    pictureUrl: page.pictureUrl,
    tasks: page.tasks,
    canCreateContent: page.canCreateContent,
    pageToken: encryptToken(page.pageAccessToken),
  }));
  const ttlSeconds = options.ttlSeconds ?? PAGE_CANDIDATES_TTL_SECONDS;
  await resolveRedis(options.redis).set(
    pageCandidatesKey(workspaceId, metaAccountId),
    JSON.stringify(stored),
    "EX",
    ttlSeconds,
  );
}

/**
 * Ambil kandidat Halaman (token didekripsi). Null bila belum ada, kedaluwarsa,
 * atau isinya rusak sehingga pemanggil perlu mengambil ulang daftar dari Meta.
 */
export async function getPageCandidates(
  workspaceId: string,
  metaAccountId: string,
  options: { redis?: MetaCandidateRedis } = {},
): Promise<ManagedPage[] | null> {
  let raw: string | null;
  try {
    raw = await resolveRedis(options.redis).get(pageCandidatesKey(workspaceId, metaAccountId));
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const pages: ManagedPage[] = [];
    for (const item of parsed) {
      const candidate = parseStoredCandidate(item);
      if (!candidate) return null;
      pages.push({
        fbPageId: candidate.fbPageId,
        name: candidate.name,
        pictureUrl: candidate.pictureUrl,
        tasks: candidate.tasks,
        canCreateContent: candidate.canCreateContent,
        pageAccessToken: decryptToken(candidate.pageToken),
      });
    }
    return pages;
  } catch {
    return null;
  }
}
