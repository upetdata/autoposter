import { decryptToken } from "@autoposter/core";
import type { PrismaClient } from "@autoposter/db";
import { MetaApiError } from "@autoposter/meta";
import { enqueueEmail, type PublishPageJob } from "@autoposter/queue";
import {
  claimSchedule,
  isScheduleStale,
  type ClaimedSchedule,
} from "./claim";
import {
  handlePublishError,
  handlePublishSuccess,
  type PublishEnqueueFn,
  type PublishOutcomeResult,
} from "./outcome";
import {
  createPublishFailedNotifications,
  recomputeContentStatus,
} from "../jobs/reconcile-due-schedules";

const PAST_TOLERANCE_MS = 60 * 60_000;
const PAST_TOLERANCE_MESSAGE = "Jadwal terlewat lebih dari 60 menit sehingga publikasi dibatalkan.";
const PAST_TOLERANCE_TECHNICAL = "Scheduled time passed more than 60 minutes ago.";
const CONTENT_INVALID_MESSAGE = "Konten sudah dihapus atau tidak dapat dipublikasikan.";
const CONTENT_INVALID_TECHNICAL = "Content is deleted or not a PAGE_POST.";
const PAGE_NEEDS_RECONNECT_MESSAGE = "Halaman perlu dihubungkan ulang sebelum publikasi.";
const PAGE_NEEDS_RECONNECT_TECHNICAL = "Facebook page needs reconnect.";
const PAGE_DISABLED_MESSAGE = "Halaman Facebook sedang dinonaktifkan.";
const PAGE_DISABLED_TECHNICAL = "Facebook page is disabled.";
const MEDIA_NOT_READY_MESSAGE = "Media belum selesai diunggah atau gagal diproses.";
const MEDIA_NOT_READY_TECHNICAL = "One or more media items are not READY.";
const PAGE_TOKEN_INVALID_MESSAGE = "Token Halaman tidak dapat digunakan. Hubungkan ulang Halaman.";
const PAGE_TOKEN_INVALID_TECHNICAL = "Failed to decrypt page token.";

export interface PublishMediaInput {
  id: string;
  kind: "IMAGE" | "VIDEO";
  mimeType: string;
  storageKey: string;
  sortOrder: number;
}

export interface PublishPageInput {
  workspaceId: string;
  scheduleId: string;
  contentId: string;
  pageId: string;
  fbPageId: string;
  pageAccessToken: string;
  caption: string;
  media: PublishMediaInput[];
}

export interface PublishPageResult {
  externalPostId: string;
  permalinkUrl: string;
}

export type PublishPageFn = (input: PublishPageInput) => Promise<PublishPageResult>;

export type PublishScheduleResult =
  | { status: "NOOP"; reason: "NOT_FOUND" | "STALE" | "NOT_CLAIMABLE" }
  | { status: "PAST_TOLERANCE" }
  | PublishOutcomeResult;

export interface PublishScheduleDeps {
  db: PrismaClient;
  now?: Date;
  appUrl?: string;
  enqueueEmailFn?: typeof enqueueEmail;
  enqueuePublishFn?: PublishEnqueueFn;
  publishFn: PublishPageFn;
}

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

function resolveAppUrl(explicit?: string): string {
  const raw = explicit ?? process.env.APP_URL ?? "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

function attemptTrigger(schedule: ClaimedSchedule) {
  const attemptNo = schedule.attemptCount;
  if (attemptNo <= 1) return "AUTO" as const;
  if (schedule.autoRetryCount > 0) return "RETRY" as const;
  return "MANUAL" as const;
}

async function deliverEmails(
  emails: Array<{ idempotencyKey?: string }>,
  enqueueEmailFn: typeof enqueueEmail,
): Promise<void> {
  for (const email of emails) {
    try {
      await enqueueEmailFn(email as Parameters<typeof enqueueEmail>[0]);
    } catch (error) {
      log("error", "publish_failure_email_enqueue_failed", {
        idempotencyKey: email.idempotencyKey,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
}

async function failClaimedSchedule(
  deps: PublishScheduleDeps,
  claimed: ClaimedSchedule,
  input: {
    status: "FAILED" | "HELD";
    errorCode: string;
    userMessage: string;
    technicalMessage: string;
    appUrl: string;
  },
): Promise<boolean> {
  const db = deps.db;
  const enqueueEmailFn = deps.enqueueEmailFn ?? enqueueEmail;
  const result = await db.$transaction(async (tx) => {
    const updated = await tx.pageSchedule.updateMany({
      where: {
        id: claimed.id,
        status: "PROCESSING",
        attemptCount: claimed.attemptCount,
      },
      data: {
        status: input.status,
        processingStartedAt: null,
        nextAttemptAt: null,
        lastErrorCode: input.errorCode,
        lastErrorMessage: input.technicalMessage,
        lastErrorUserMessage: input.userMessage,
      },
    });
    if (updated.count === 0) return null;
    await recomputeContentStatus(tx, claimed.contentId);
    if (input.status === "HELD") return { notificationsCreated: 0, emails: [] };
    return createPublishFailedNotifications(tx, {
      workspaceId: claimed.workspaceId,
      scheduleId: claimed.id,
      scheduledForMs: claimed.scheduledFor.getTime(),
      contentId: claimed.contentId,
      contentTitle: claimed.content.title,
      contentAuthorId: claimed.content.authorId,
      pageId: claimed.pageId,
      pageName: claimed.page.name,
      errorCode: input.errorCode,
      userMessage: input.userMessage,
      appUrl: input.appUrl,
    });
  });
  if (!result) return false;
  await deliverEmails(result.emails, enqueueEmailFn);
  return true;
}

export async function publishSchedule(
  payload: PublishPageJob,
  deps: PublishScheduleDeps,
): Promise<PublishScheduleResult> {
  const db = deps.db;
  const now = deps.now ?? new Date();
  const appUrl = resolveAppUrl(deps.appUrl);

  const existing = await db.pageSchedule.findUnique({
    where: { id: payload.scheduleId },
    select: { status: true, scheduledFor: true },
  });
  if (!existing) return { status: "NOOP", reason: "NOT_FOUND" };
  if (isScheduleStale(existing, payload.scheduledFor)) {
    return { status: "NOOP", reason: "STALE" };
  }

  const claimed = await claimSchedule(db, {
    scheduleId: payload.scheduleId,
    scheduledForMs: payload.scheduledFor,
    now,
  });
  if (!claimed) return { status: "NOOP", reason: "NOT_CLAIMABLE" };

  if (now.getTime() > claimed.scheduledFor.getTime() + PAST_TOLERANCE_MS) {
    const failed = await failClaimedSchedule(deps, claimed, {
      status: "FAILED",
      errorCode: "PAST_TOLERANCE",
      userMessage: PAST_TOLERANCE_MESSAGE,
      technicalMessage: PAST_TOLERANCE_TECHNICAL,
      appUrl,
    });
    return failed ? { status: "PAST_TOLERANCE" } : { status: "NOOP", reason: "NOT_CLAIMABLE" };
  }

  const content = claimed.content;
  if (!content || content.deletedAt !== null || content.kind !== "PAGE_POST") {
    const failed = await failClaimedSchedule(deps, claimed, {
      status: "FAILED",
      errorCode: "CONTENT_INVALID",
      userMessage: CONTENT_INVALID_MESSAGE,
      technicalMessage: CONTENT_INVALID_TECHNICAL,
      appUrl,
    });
    return failed ? { status: "FAILED", errorCode: "CONTENT_INVALID" } : { status: "NOOP", reason: "NOT_CLAIMABLE" };
  }

  if (claimed.page.status === "NEEDS_RECONNECT") {
    const held = await failClaimedSchedule(deps, claimed, {
      status: "HELD",
      errorCode: "PAGE_NEEDS_RECONNECT",
      userMessage: PAGE_NEEDS_RECONNECT_MESSAGE,
      technicalMessage: PAGE_NEEDS_RECONNECT_TECHNICAL,
      appUrl,
    });
    return held ? { status: "HELD", errorCode: "PAGE_NEEDS_RECONNECT" } : { status: "NOOP", reason: "NOT_CLAIMABLE" };
  }

  if (claimed.page.status === "DISABLED") {
    const failed = await failClaimedSchedule(deps, claimed, {
      status: "FAILED",
      errorCode: "PAGE_DISABLED",
      userMessage: PAGE_DISABLED_MESSAGE,
      technicalMessage: PAGE_DISABLED_TECHNICAL,
      appUrl,
    });
    return failed ? { status: "FAILED", errorCode: "PAGE_DISABLED" } : { status: "NOOP", reason: "NOT_CLAIMABLE" };
  }

  if (content.media.some((media) => media.status !== "READY")) {
    const failed = await failClaimedSchedule(deps, claimed, {
      status: "FAILED",
      errorCode: "MEDIA_NOT_READY",
      userMessage: MEDIA_NOT_READY_MESSAGE,
      technicalMessage: MEDIA_NOT_READY_TECHNICAL,
      appUrl,
    });
    return failed ? { status: "FAILED", errorCode: "MEDIA_NOT_READY" } : { status: "NOOP", reason: "NOT_CLAIMABLE" };
  }

  let pageAccessToken: string;
  try {
    pageAccessToken = decryptToken({
      ciphertext: claimed.page.pageTokenCiphertext,
      iv: claimed.page.pageTokenIv,
      authTag: claimed.page.pageTokenTag,
      keyVersion: claimed.page.tokenKeyVersion,
    });
  } catch {
    const failed = await failClaimedSchedule(deps, claimed, {
      status: "FAILED",
      errorCode: "PAGE_TOKEN_INVALID",
      userMessage: PAGE_TOKEN_INVALID_MESSAGE,
      technicalMessage: PAGE_TOKEN_INVALID_TECHNICAL,
      appUrl,
    });
    return failed ? { status: "FAILED", errorCode: "PAGE_TOKEN_INVALID" } : { status: "NOOP", reason: "NOT_CLAIMABLE" };
  }

  const attemptNo = claimed.attemptCount;
  const attempt = await db.publishAttempt.create({
    data: {
      scheduleId: claimed.id,
      workspaceId: claimed.workspaceId,
      attemptNo,
      trigger: attemptTrigger(claimed),
      startedAt: now,
    },
    select: { id: true },
  });

  const outcomeBase = {
    attemptId: attempt.id,
    scheduleId: claimed.id,
    workspaceId: claimed.workspaceId,
    contentId: claimed.contentId,
    contentTitle: content.title,
    contentAuthorId: content.authorId,
    pageId: claimed.pageId,
    pageName: claimed.page.name,
    attemptNo,
    finishedAt: now,
  };

  // Panggilan Meta terjadi di luar transaksi DB; token hanya hidup di memori proses.
  let published;
  try {
    published = await deps.publishFn({
      workspaceId: claimed.workspaceId,
      scheduleId: claimed.id,
      contentId: claimed.contentId,
      pageId: claimed.pageId,
      fbPageId: claimed.page.fbPageId,
      pageAccessToken,
      caption: content.caption ?? "",
      media: content.media.map((media) => ({
        id: media.id,
        kind: media.kind,
        mimeType: media.mimeType,
        storageKey: media.storageKey,
        sortOrder: media.sortOrder,
      })),
    });
  } catch (error) {
    log("error", "publish_meta_call_failed", {
      scheduleId: claimed.id,
      attemptNo,
      error: error instanceof Error ? error.name : "unknown",
    });
    if (error instanceof MetaApiError) {
      return handlePublishError(
        {
          db,
          enqueueEmailFn: deps.enqueueEmailFn,
          enqueuePublishFn: deps.enqueuePublishFn,
        },
        { ...outcomeBase, error, appUrl },
      );
    }
    // Exception tak terduga: biarkan PROCESSING agar rekonsiliasi menandai UNCERTAIN.
    throw error;
  }

  return handlePublishSuccess(
    { db },
    {
      ...outcomeBase,
      externalPostId: published.externalPostId,
      permalinkUrl: published.permalinkUrl,
      httpStatus: 200,
    },
  );
}
