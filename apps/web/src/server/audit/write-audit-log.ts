import { AppError, hashIp } from "@autoposter/core";
import { getPrisma, type Prisma, type PrismaClient } from "@autoposter/db";

export const AUDIT_ACTIONS = {
  META_CONNECTED: "meta.connected",
  META_DISCONNECTED: "meta.disconnected",
  META_PAGE_DISCONNECTED: "meta.page_disconnected",
  META_ACCOUNT_DISCONNECTED: "meta.account_disconnected",
  META_PAGE_SELECTED: "meta.page_selected",
  META_PAGES_SYNCED: "meta.pages_synced",
  META_WEBHOOK_DEAUTHORIZED: "meta.webhook_deauthorized",
  META_DATA_DELETION_RECEIVED: "meta.data_deletion_received",
  MEMBER_INVITED: "member.invited",
  MEMBER_INVITATION_RESENT: "member.invitation_resent",
  MEMBER_INVITATION_REVOKED: "member.invitation_revoked",
  MEMBER_INVITATION_ACCEPTED: "member.invitation_accepted",
  MEMBER_ROLE_CHANGED: "member.role_changed",
  MEMBER_REMOVED: "member.removed",
  WORKSPACE_SETTINGS_UPDATED: "workspace.settings_updated",
  CONTENT_CREATED: "content.created",
  CONTENT_UPDATED: "content.updated",
  CONTENT_DELETED: "content.deleted",
  CONTENT_AUTO_APPROVED: "content.auto_approved",
  APPROVAL_SUBMITTED: "approval.submitted",
  APPROVAL_APPROVED: "approval.approved",
  APPROVAL_REJECTED: "approval.rejected",
  SCHEDULE_CREATED: "schedule.created",
  SCHEDULE_UPDATED: "schedule.updated",
  SCHEDULE_CANCELLED: "schedule.cancelled",
  SCHEDULE_RETRIED: "schedule.retried",
  PUBLISH_SUCCEEDED: "publish.succeeded",
  PUBLISH_FAILED: "publish.failed",
  REMINDER_SCHEDULED: "profile_reminder.scheduled",
  REMINDER_CANCELLED: "profile_reminder.cancelled",
  REMINDER_POSTED: "profile_reminder.posted",
  ACCOUNT_DELETION_REQUESTED: "account.deletion_requested",
  ACCOUNT_TERMS_ACCEPTED: "account.terms_accepted",
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export const AUDIT_REDACTED = "[REDACTED]";
const MAX_METADATA_DEPTH = 8;

const SENSITIVE_KEY_PATTERN =
  /(?:password|passwd|passphrase|secret|token|authorization|cookie|api[-_]?key|credential|session|private[-_]?key|otp)/i;

const URL_SECRET_PATTERN =
  /([?&](?:access_token|token|password|secret|api_key|key|code)=)[^&\s#]+/gi;

export type AuditJsonValue =
  | string
  | number
  | boolean
  | null
  | AuditJsonValue[]
  | { [key: string]: AuditJsonValue };

function sanitizeString(value: string): string {
  const trimmed = value.trim();
  if (/^(?:Bearer|Basic)\s+/i.test(trimmed)) return AUDIT_REDACTED;
  if (/^(?:EAA[A-Za-z0-9]{8,}|re_[A-Za-z0-9_]{8,}|sk-[A-Za-z0-9_-]{8,})$/.test(trimmed)) {
    return AUDIT_REDACTED;
  }
  return value.replace(URL_SECRET_PATTERN, `$1${AUDIT_REDACTED}`);
}

function sanitizeJsonValue(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
): AuditJsonValue | undefined {
  if (value === null) return null;
  if (typeof value === "string") return sanitizeString(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol" || value === undefined) {
    return undefined;
  }
  if (depth >= MAX_METADATA_DEPTH) return "[TRUNCATED]";
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "object") return String(value);
  if (seen.has(value)) return "[Circular]";

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeJsonValue(item, seen, depth + 1) ?? null);
    }
    const result: { [key: string]: AuditJsonValue } = {};
    for (const [key, raw] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        result[key] = AUDIT_REDACTED;
        continue;
      }
      const sanitized = sanitizeJsonValue(raw, seen, depth + 1);
      if (sanitized !== undefined) result[key] = sanitized;
    }
    return result;
  } finally {
    seen.delete(value);
  }
}

/** Redaksi metadata audit secara rekursif; key sensitif selalu diganti penanda. */
export function redactAuditMetadata(metadata: unknown): AuditJsonValue | undefined {
  if (metadata === undefined || metadata === null) return undefined;
  return sanitizeJsonValue(metadata, new WeakSet(), 0);
}

function resolveIpHash(
  input: Pick<WriteAuditLogInput, "ip" | "ipHash">,
  secret: string | undefined,
): string | null {
  if (input.ip && input.ip.trim() !== "") {
    return hashIp(input.ip, { secret });
  }
  if (input.ipHash && input.ipHash.trim() !== "") {
    const normalized = input.ipHash.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(normalized)) {
      throw new AppError("VALIDATION_ERROR", {
        message: "ipHash harus berupa HMAC-SHA256 hex 64 karakter.",
      });
    }
    return normalized;
  }
  return null;
}

export interface WriteAuditLogInput {
  workspaceId: string;
  actorUserId?: string | null;
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  metadata?: unknown;
  /** IP mentah request; di-hash HMAC oleh service sebelum disimpan. */
  ip?: string | null;
  /** Hash IP yang sudah dihitung dengan hashIp() (64 hex), untuk caller yang sudah memilikinya. */
  ipHash?: string | null;
}

export interface WriteAuditLogOptions {
  db?: PrismaClient | Prisma.TransactionClient;
  /** Override secret HMAC (test); default dari env AUDIT_HASH_SECRET / TOKEN_ENCRYPTION_KEY. */
  hashSecret?: string;
}

/**
 * Tulis satu baris AuditLog. Dapat dipakai di dalam transaksi dengan mengirim `options.db = tx`.
 * IP mentah tidak pernah disimpan; metadata diredaksi dari token/password/secret.
 */
export async function writeAuditLog(
  input: WriteAuditLogInput,
  options: WriteAuditLogOptions = {},
): Promise<void> {
  if (!input.workspaceId || !input.entityType) {
    throw new AppError("VALIDATION_ERROR", { message: "workspaceId dan entityType wajib diisi." });
  }
  if (!Object.values(AUDIT_ACTIONS).includes(input.action)) {
    throw new AppError("VALIDATION_ERROR", { message: "Action audit tidak dikenal." });
  }

  const db = options.db ?? getPrisma();
  const ipHash = resolveIpHash(input, options.hashSecret);
  const metadata = redactAuditMetadata(input.metadata);

  await db.auditLog.create({
    data: {
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      metadata: metadata as Prisma.InputJsonValue | undefined,
      ipHash,
    },
  });
}
