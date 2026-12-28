import { createHmac, timingSafeEqual } from "node:crypto";

export const META_WEBHOOK_SIGNATURE_HEADER = "x-hub-signature-256";

export interface MetaWebhookVerifyInput {
  rawBody: string;
  signatureHeader?: string | null;
  appSecret: string;
}

/** Verifikasi X-Hub-Signature-256 (`sha256=<hex>`) dengan perbandingan timing-safe. */
export function verifyMetaWebhookSignature(input: MetaWebhookVerifyInput): boolean {
  const header = input.signatureHeader?.trim();
  if (!header) return false;
  const [scheme, providedHex, ...rest] = header.split("=");
  if (rest.length > 0 || scheme?.toLowerCase() !== "sha256" || !providedHex) return false;
  if (!/^[a-f0-9]{64}$/i.test(providedHex)) return false;

  const expected = createHmac("sha256", input.appSecret).update(input.rawBody, "utf8").digest();
  const provided = Buffer.from(providedHex, "hex");
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

export type MetaWebhookEvent =
  | { type: "deauthorize"; fbUserId: string }
  | { type: "data_deletion"; fbUserId: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readId(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function extractUserId(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const direct = readId(value.user_id) ?? readId(value.userId);
  if (direct) return direct;
  const user = value.user;
  if (isRecord(user)) return readId(user.id);
  if (typeof user === "string" || typeof user === "number") return readId(user);
  return null;
}

function pushEvent(events: MetaWebhookEvent[], event: MetaWebhookEvent): void {
  if (events.some((item) => item.type === event.type && item.fbUserId === event.fbUserId)) {
    return;
  }
  events.push(event);
}

/**
 * Parse payload webhook Meta menjadi event yang dikenali.
 * Mendukung bentuk Graph webhook (`object`/`entry`) dan bentuk payload langsung.
 * Payload tidak dikenal menghasilkan array kosong (caller tetap balas 200).
 */
export function parseMetaWebhookPayload(payload: unknown): MetaWebhookEvent[] {
  if (!isRecord(payload)) return [];
  const events: MetaWebhookEvent[] = [];

  const directUser = extractUserId(payload);
  const explicitType = typeof payload.type === "string" ? payload.type.toLowerCase() : "";

  if (Array.isArray(payload.entry)) {
    for (const entry of payload.entry) {
      if (!isRecord(entry)) continue;
      const entryUserId = extractUserId(entry);
      if (Array.isArray(entry.changes)) {
        for (const change of entry.changes) {
          if (!isRecord(change)) continue;
          const field = typeof change.field === "string" ? change.field.toLowerCase() : "";
          const value = isRecord(change.value) ? change.value : undefined;
          const fbUserId =
            (value ? extractUserId(value) : null) ?? entryUserId ?? directUser;
          if (!fbUserId) continue;
          if (field === "deauthorize" || field === "deauthorized") {
            pushEvent(events, { type: "deauthorize", fbUserId });
          } else if (field === "data_deletion" || field === "data_deletion_request") {
            pushEvent(events, { type: "data_deletion", fbUserId });
          }
        }
      }
      // Beberapa payload memakai entry tanpa `changes`.
      if (!Array.isArray(entry.changes)) {
        const fbUserId = entryUserId ?? directUser;
        if (fbUserId && payload.object === "user") {
          pushEvent(events, { type: "deauthorize", fbUserId });
        }
      }
    }
  }

  // Bentuk eksplisit: { type: "deauthorize"|"data_deletion", user_id|user.id }
  if (directUser && (explicitType === "deauthorize" || explicitType === "data_deletion")) {
    pushEvent(events, {
      type: explicitType === "data_deletion" ? "data_deletion" : "deauthorize",
      fbUserId: directUser,
    });
  }

  // Bentuk deauthorize langsung: { "user": { "id": "..." } } (tanpa entry/type lain).
  if (
    events.length === 0 &&
    directUser &&
    isRecord(payload.user) &&
    !Array.isArray(payload.entry) &&
    explicitType === ""
  ) {
    pushEvent(events, { type: "deauthorize", fbUserId: directUser });
  }

  // Bentuk data deletion langsung: { "user_id": "..." } dengan field penanda.
  if (
    events.length === 0 &&
    directUser &&
    typeof payload.user_id === "string" &&
    ("confirm_code" in payload || "signed_request" in payload)
  ) {
    pushEvent(events, { type: "data_deletion", fbUserId: directUser });
  }

  return events;
}
