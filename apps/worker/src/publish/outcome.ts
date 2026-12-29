import type { Prisma, PrismaClient } from "@autoposter/db";
import { needsReconnectTemplate } from "@autoposter/email";
import { classifyMetaError, type MetaApiError } from "@autoposter/meta";
import {
  enqueueEmail,
  enqueuePublish,
  type EmailJob,
  type PublishPageJob,
} from "@autoposter/queue";
import {
  createPublishFailedNotifications,
  recomputeContentStatus,
} from "../jobs/reconcile-due-schedules";
import { canAutoRetry, computeRetryDelayMs, isUserTokenAuthError } from "./retry-policy";

const RETRY_PENDING_MESSAGE =
  "Publikasi tertunda sementara dan akan dicoba ulang otomatis.";
const RETRY_EXHAUSTED_MESSAGE =
  "Publikasi gagal setelah beberapa kali percobaan otomatis. Silakan coba lagi nanti.";
const AUTH_MESSAGE =
  "Token atau izin Halaman tidak valid. Hubungkan ulang Halaman agar publikasi dapat dilanjutkan.";
const PERMANENT_MESSAGE =
  "Konten atau media ditolak oleh Facebook. Periksa format dan isi konten, lalu coba lagi.";
const UNCERTAIN_MESSAGE =
  "Status publikasi belum pasti. Periksa Halaman sebelum mencoba lagi.";
const MAX_TECHNICAL_MESSAGE_LENGTH = 2000;

export type PublishEnqueueFn = (
  payload: PublishPageJob,
  options?: { delayMs?: number },
) => Promise<string>;

export interface PublishOutcomeDeps {
  db: PrismaClient;
  enqueueEmailFn?: typeof enqueueEmail;
  enqueuePublishFn?: PublishEnqueueFn;
}

export interface PublishOutcomeBase {
  attemptId: string;
  scheduleId: string;
  workspaceId: string;
  contentId: string;
  contentTitle: string;
  contentAuthorId: string | null;
  pageId: string;
  pageName: string;
  attemptNo: number;
  finishedAt: Date;
}

export interface PublishSuccessInput extends PublishOutcomeBase {
  externalPostId: string;
  permalinkUrl: string;
  httpStatus: number;
}

export interface PublishErrorInput extends PublishOutcomeBase {
  error: MetaApiError;
  appUrl: string;
}

export type PublishOutcomeResult =
  | { status: "PUBLISHED"; externalPostId: string; permalinkUrl: string }
  | { status: "RETRY_SCHEDULED"; nextAttemptAt: Date; attemptNo: number }
  | { status: "FAILED"; errorCode: string; uncertain?: boolean }
  | { status: "HELD"; errorCode: string };

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

function absoluteUrl(appUrl: string, path: string): string {
  return `${appUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

function technicalErrorMessage(error: MetaApiError): string {
  const details: string[] = [];
  if (error.httpStatus !== null) details.push(`HTTP ${error.httpStatus}`);
  if (error.code !== undefined) details.push(`code ${error.code}`);
  if (error.subcode !== undefined) details.push(`subcode ${error.subcode}`);
  const message = details.length > 0 ? `${error.message} (${details.join(", ")})` : error.message;
  return message.slice(0, MAX_TECHNICAL_MESSAGE_LENGTH);
}

async function deliverEmails(
  emails: EmailJob[],
  enqueueEmailFn: typeof enqueueEmail,
): Promise<void> {
  for (const email of emails) {
    try {
      await enqueueEmailFn(email);
    } catch (error) {
      log("error", "publish_outcome_email_enqueue_failed", {
        idempotencyKey: email.idempotencyKey,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
}

async function writeAudit(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    scheduleId: string;
    contentId: string;
    pageId: string;
    action: string;
    metadata: Record<string, unknown>;
  },
): Promise<void> {
  await tx.auditLog.create({
    data: {
      workspaceId: input.workspaceId,
      actorUserId: null,
      action: input.action,
      entityType: "page_schedule",
      entityId: input.scheduleId,
      metadata: {
        contentId: input.contentId,
        pageId: input.pageId,
        ...input.metadata,
      } as Prisma.InputJsonValue,
      ipHash: null,
    },
  });
}

async function markAttempt(
  tx: Prisma.TransactionClient,
  attemptId: string,
  data: Prisma.PublishAttemptUpdateManyMutationInput,
): Promise<void> {
  const updated = await tx.publishAttempt.updateMany({
    where: { id: attemptId, outcome: null },
    data,
  });
  if (updated.count === 0) {
    throw new Error("PUBLISH_ATTEMPT_ALREADY_FINALIZED");
  }
}

async function createNeedsReconnectNotifications(
  tx: Prisma.TransactionClient,
  input: {
    workspaceId: string;
    pageId: string;
    scheduleId: string;
    attemptNo: number;
    pageName: string;
    appUrl: string;
  },
): Promise<{ notificationsCreated: number; emails: EmailJob[] }> {
  const workspace = await tx.workspace.findUnique({
    where: { id: input.workspaceId },
    select: {
      name: true,
      deletedAt: true,
      members: {
        where: { role: { in: ["OWNER", "ADMIN"] } },
        select: {
          userId: true,
          user: {
            select: {
              email: true,
              notificationPreference: { select: { emailOnReconnect: true } },
            },
          },
        },
      },
    },
  });
  if (!workspace || workspace.deletedAt || workspace.members.length === 0) {
    return { notificationsCreated: 0, emails: [] };
  }

  const title = "Perlu hubungkan ulang";
  const body = `Halaman ${input.pageName} perlu dihubungkan ulang agar jadwal dapat dilanjutkan.`;
  const link = "/pages";
  const created = await tx.notification.createMany({
    data: workspace.members.map((member) => ({
      workspaceId: input.workspaceId,
      userId: member.userId,
      type: "NEEDS_RECONNECT" as const,
      title,
      body,
      link,
      metadata: {
        pageId: input.pageId,
        scheduleId: input.scheduleId,
        pageName: input.pageName,
      } as Prisma.InputJsonValue,
    })),
  });

  const template = needsReconnectTemplate({
    workspaceName: workspace.name,
    pageName: input.pageName,
    accountName: null,
    url: absoluteUrl(input.appUrl, link),
  });
  const emails = workspace.members
    .filter(
      (member) =>
        (member.user.notificationPreference?.emailOnReconnect ?? true) &&
        member.user.email.trim().length > 0,
    )
    .map((member) => ({
      to: member.user.email,
      ...template,
      idempotencyKey: `needs-reconnect/${input.pageId}/${input.scheduleId}/${input.attemptNo}/${member.userId}`,
    }));
  return { notificationsCreated: created.count ?? workspace.members.length, emails };
}

export async function handlePublishSuccess(
  deps: PublishOutcomeDeps,
  input: PublishSuccessInput,
): Promise<PublishOutcomeResult> {
  const applied = await deps.db.$transaction(async (tx) => {
    const updated = await tx.pageSchedule.updateMany({
      where: {
        id: input.scheduleId,
        status: "PROCESSING",
        attemptCount: input.attemptNo,
      },
      data: {
        status: "PUBLISHED",
        externalPostId: input.externalPostId,
        permalinkUrl: input.permalinkUrl,
        publishedAt: input.finishedAt,
        processingStartedAt: null,
        nextAttemptAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        lastErrorUserMessage: null,
        uncertain: false,
      },
    });
    if (updated.count === 0) return false;

    await markAttempt(tx, input.attemptId, {
      outcome: "SUCCESS",
      finishedAt: input.finishedAt,
      httpStatus: input.httpStatus,
      externalPostId: input.externalPostId,
      errorCode: null,
      errorMessage: null,
    });
    await recomputeContentStatus(tx, input.contentId);

    if (input.contentAuthorId) {
      await tx.notification.create({
        data: {
          workspaceId: input.workspaceId,
          userId: input.contentAuthorId,
          type: "PUBLISH_SUCCESS",
          title: "Publikasi berhasil",
          body: `Konten "${input.contentTitle}" berhasil dipublikasikan ke Halaman ${input.pageName}.`,
          link: `/content/${input.contentId}`,
          metadata: {
            contentId: input.contentId,
            scheduleId: input.scheduleId,
            pageId: input.pageId,
            externalPostId: input.externalPostId,
          } as Prisma.InputJsonValue,
        },
      });
    }

    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      scheduleId: input.scheduleId,
      contentId: input.contentId,
      pageId: input.pageId,
      action: "publish.succeeded",
      metadata: {
        attemptId: input.attemptId,
        attemptNo: input.attemptNo,
        outcome: "SUCCESS",
        httpStatus: input.httpStatus,
        externalPostId: input.externalPostId,
        permalinkUrl: input.permalinkUrl,
      },
    });
    return true;
  });

  if (!applied) throw new Error("PUBLISH_SCHEDULE_STATE_CHANGED");
  return {
    status: "PUBLISHED",
    externalPostId: input.externalPostId,
    permalinkUrl: input.permalinkUrl,
  };
}

async function handleRetryable(
  deps: PublishOutcomeDeps,
  input: PublishErrorInput,
): Promise<PublishOutcomeResult> {
  const technicalMessage = technicalErrorMessage(input.error);
  const result = await deps.db.$transaction(async (tx) => {
    const current = await tx.pageSchedule.findUnique({
      where: { id: input.scheduleId },
      select: { autoRetryCount: true, status: true, attemptCount: true },
    });
    if (
      !current ||
      current.status !== "PROCESSING" ||
      current.attemptCount !== input.attemptNo
    ) {
      return null;
    }

    if (canAutoRetry(current.autoRetryCount)) {
      const nextAutoRetryCount = current.autoRetryCount + 1;
      const delayMs = computeRetryDelayMs(nextAutoRetryCount, input.error.retryAfterSeconds);
      const nextScheduledFor = new Date(input.finishedAt.getTime() + delayMs);
      const updated = await tx.pageSchedule.updateMany({
        where: {
          id: input.scheduleId,
          status: "PROCESSING",
          attemptCount: input.attemptNo,
        },
        data: {
          status: "SCHEDULED",
          autoRetryCount: nextAutoRetryCount,
          scheduledFor: nextScheduledFor,
          nextAttemptAt: nextScheduledFor,
          processingStartedAt: null,
          lastErrorCode: "RETRYABLE_ERROR",
          lastErrorMessage: technicalMessage,
          lastErrorUserMessage: RETRY_PENDING_MESSAGE,
          uncertain: false,
        },
      });
      if (updated.count === 0) return null;

      await markAttempt(tx, input.attemptId, {
        outcome: "RETRYABLE_ERROR",
        finishedAt: input.finishedAt,
        httpStatus: input.error.httpStatus,
        errorCode: "RETRYABLE_ERROR",
        errorMessage: technicalMessage,
      });
      await recomputeContentStatus(tx, input.contentId);
      await writeAudit(tx, {
        workspaceId: input.workspaceId,
        scheduleId: input.scheduleId,
        contentId: input.contentId,
        pageId: input.pageId,
        action: "publish.retry_scheduled",
        metadata: {
          attemptId: input.attemptId,
          attemptNo: input.attemptNo,
          outcome: "RETRYABLE_ERROR",
          category: "RETRYABLE",
          autoRetryCount: nextAutoRetryCount,
          delayMs,
          nextAttemptAt: nextScheduledFor.toISOString(),
          httpStatus: input.error.httpStatus,
          metaCode: input.error.code ?? null,
        },
      });
      return { kind: "retry" as const, delayMs, nextScheduledFor };
    }

    const updated = await tx.pageSchedule.updateMany({
      where: {
        id: input.scheduleId,
        status: "PROCESSING",
        attemptCount: input.attemptNo,
      },
      data: {
        status: "FAILED",
        processingStartedAt: null,
        nextAttemptAt: null,
        uncertain: false,
        lastErrorCode: "RETRY_EXHAUSTED",
        lastErrorMessage: technicalMessage,
        lastErrorUserMessage: RETRY_EXHAUSTED_MESSAGE,
      },
    });
    if (updated.count === 0) return null;

    await markAttempt(tx, input.attemptId, {
      outcome: "RETRYABLE_ERROR",
      finishedAt: input.finishedAt,
      httpStatus: input.error.httpStatus,
      errorCode: "RETRYABLE_ERROR",
      errorMessage: technicalMessage,
    });
    await recomputeContentStatus(tx, input.contentId);
    const notification = await createPublishFailedNotifications(tx, {
      workspaceId: input.workspaceId,
      scheduleId: input.scheduleId,
      scheduledForMs: input.finishedAt.getTime(),
      contentId: input.contentId,
      contentTitle: input.contentTitle,
      contentAuthorId: input.contentAuthorId,
      pageId: input.pageId,
      pageName: input.pageName,
      errorCode: "RETRY_EXHAUSTED",
      userMessage: RETRY_EXHAUSTED_MESSAGE,
      appUrl: input.appUrl,
      attemptNo: input.attemptNo,
    });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      scheduleId: input.scheduleId,
      contentId: input.contentId,
      pageId: input.pageId,
      action: "publish.failed",
      metadata: {
        attemptId: input.attemptId,
        attemptNo: input.attemptNo,
        outcome: "RETRYABLE_ERROR",
        category: "RETRYABLE",
        errorCode: "RETRY_EXHAUSTED",
        autoRetryCount: current.autoRetryCount,
        httpStatus: input.error.httpStatus,
        metaCode: input.error.code ?? null,
      },
    });
    return { kind: "failed" as const, emails: notification.emails };
  });

  if (!result) throw new Error("PUBLISH_SCHEDULE_STATE_CHANGED");

  if (result.kind === "retry") {
    const enqueuePublishFn = deps.enqueuePublishFn ?? enqueuePublish;
    try {
      await enqueuePublishFn(
        { scheduleId: input.scheduleId, scheduledFor: result.nextScheduledFor.getTime() },
        { delayMs: result.delayMs },
      );
    } catch (error) {
      log("error", "publish_retry_enqueue_failed", {
        scheduleId: input.scheduleId,
        attemptNo: input.attemptNo,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
    return {
      status: "RETRY_SCHEDULED",
      nextAttemptAt: result.nextScheduledFor,
      attemptNo: input.attemptNo,
    };
  }

  await deliverEmails(result.emails, deps.enqueueEmailFn ?? enqueueEmail);
  return { status: "FAILED", errorCode: "RETRY_EXHAUSTED" };
}

async function handleAuth(
  deps: PublishOutcomeDeps,
  input: PublishErrorInput,
): Promise<PublishOutcomeResult> {
  const technicalMessage = technicalErrorMessage(input.error);
  const userTokenIssue = isUserTokenAuthError(input.error);
  const result = await deps.db.$transaction(async (tx) => {
    const updated = await tx.pageSchedule.updateMany({
      where: {
        id: input.scheduleId,
        status: "PROCESSING",
        attemptCount: input.attemptNo,
      },
      data: {
        status: "HELD",
        processingStartedAt: null,
        nextAttemptAt: null,
        uncertain: false,
        lastErrorCode: "AUTH_ERROR",
        lastErrorMessage: technicalMessage,
        lastErrorUserMessage: AUTH_MESSAGE,
      },
    });
    if (updated.count === 0) return null;

    await markAttempt(tx, input.attemptId, {
      outcome: "PERMANENT_ERROR",
      finishedAt: input.finishedAt,
      httpStatus: input.error.httpStatus,
      errorCode: "AUTH_ERROR",
      errorMessage: technicalMessage,
    });

    const page = await tx.facebookPage.findUnique({
      where: { id: input.pageId },
      select: { metaAccountId: true },
    });
    await tx.facebookPage.updateMany({
      where: { id: input.pageId, status: { not: "DISABLED" } },
      data: { status: "NEEDS_RECONNECT" },
    });
    let metaAccountMarked = false;
    if (page && userTokenIssue) {
      const accountUpdated = await tx.metaAccount.updateMany({
        where: { id: page.metaAccountId, status: { not: "REVOKED" } },
        data: { status: "NEEDS_RECONNECT" },
      });
      metaAccountMarked = accountUpdated.count > 0;
    }

    const otherScheduled = await tx.pageSchedule.findMany({
      where: {
        workspaceId: input.workspaceId,
        pageId: input.pageId,
        status: "SCHEDULED",
      },
      select: { id: true, contentId: true },
    });
    if (otherScheduled.length > 0) {
      await tx.pageSchedule.updateMany({
        where: {
          workspaceId: input.workspaceId,
          pageId: input.pageId,
          status: "SCHEDULED",
        },
        data: {
          status: "HELD",
          processingStartedAt: null,
          nextAttemptAt: null,
        },
      });
    }

    await recomputeContentStatus(tx, input.contentId);
    for (const contentId of new Set(otherScheduled.map((schedule) => schedule.contentId))) {
      await recomputeContentStatus(tx, contentId);
    }

    const notification = await createNeedsReconnectNotifications(tx, {
      workspaceId: input.workspaceId,
      pageId: input.pageId,
      scheduleId: input.scheduleId,
      attemptNo: input.attemptNo,
      pageName: input.pageName,
      appUrl: input.appUrl,
    });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      scheduleId: input.scheduleId,
      contentId: input.contentId,
      pageId: input.pageId,
      action: "publish.failed",
      metadata: {
        attemptId: input.attemptId,
        attemptNo: input.attemptNo,
        outcome: "PERMANENT_ERROR",
        category: "AUTH",
        errorCode: "AUTH_ERROR",
        pageNeedsReconnect: true,
        metaAccountNeedsReconnect: metaAccountMarked,
        schedulesHeld: otherScheduled.length + 1,
        httpStatus: input.error.httpStatus,
        metaCode: input.error.code ?? null,
      },
    });
    return { emails: notification.emails };
  });

  if (!result) throw new Error("PUBLISH_SCHEDULE_STATE_CHANGED");
  await deliverEmails(result.emails, deps.enqueueEmailFn ?? enqueueEmail);
  return { status: "HELD", errorCode: "AUTH_ERROR" };
}

async function handlePermanent(
  deps: PublishOutcomeDeps,
  input: PublishErrorInput,
): Promise<PublishOutcomeResult> {
  const technicalMessage = technicalErrorMessage(input.error);
  const result = await deps.db.$transaction(async (tx) => {
    const updated = await tx.pageSchedule.updateMany({
      where: {
        id: input.scheduleId,
        status: "PROCESSING",
        attemptCount: input.attemptNo,
      },
      data: {
        status: "FAILED",
        processingStartedAt: null,
        nextAttemptAt: null,
        uncertain: false,
        lastErrorCode: "PERMANENT_ERROR",
        lastErrorMessage: technicalMessage,
        lastErrorUserMessage: PERMANENT_MESSAGE,
      },
    });
    if (updated.count === 0) return null;

    await markAttempt(tx, input.attemptId, {
      outcome: "PERMANENT_ERROR",
      finishedAt: input.finishedAt,
      httpStatus: input.error.httpStatus,
      errorCode: "PERMANENT_ERROR",
      errorMessage: technicalMessage,
    });
    await recomputeContentStatus(tx, input.contentId);
    const notification = await createPublishFailedNotifications(tx, {
      workspaceId: input.workspaceId,
      scheduleId: input.scheduleId,
      scheduledForMs: input.finishedAt.getTime(),
      contentId: input.contentId,
      contentTitle: input.contentTitle,
      contentAuthorId: input.contentAuthorId,
      pageId: input.pageId,
      pageName: input.pageName,
      errorCode: "PERMANENT_ERROR",
      userMessage: PERMANENT_MESSAGE,
      appUrl: input.appUrl,
      attemptNo: input.attemptNo,
    });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      scheduleId: input.scheduleId,
      contentId: input.contentId,
      pageId: input.pageId,
      action: "publish.failed",
      metadata: {
        attemptId: input.attemptId,
        attemptNo: input.attemptNo,
        outcome: "PERMANENT_ERROR",
        category: "PERMANENT",
        errorCode: "PERMANENT_ERROR",
        httpStatus: input.error.httpStatus,
        metaCode: input.error.code ?? null,
      },
    });
    return { emails: notification.emails };
  });

  if (!result) throw new Error("PUBLISH_SCHEDULE_STATE_CHANGED");
  await deliverEmails(result.emails, deps.enqueueEmailFn ?? enqueueEmail);
  return { status: "FAILED", errorCode: "PERMANENT_ERROR" };
}

async function handleUncertain(
  deps: PublishOutcomeDeps,
  input: PublishErrorInput,
): Promise<PublishOutcomeResult> {
  const technicalMessage = technicalErrorMessage(input.error);
  const result = await deps.db.$transaction(async (tx) => {
    const updated = await tx.pageSchedule.updateMany({
      where: {
        id: input.scheduleId,
        status: "PROCESSING",
        attemptCount: input.attemptNo,
      },
      data: {
        status: "FAILED",
        uncertain: true,
        processingStartedAt: null,
        nextAttemptAt: null,
        lastErrorCode: "UNCERTAIN",
        lastErrorMessage: technicalMessage,
        lastErrorUserMessage: UNCERTAIN_MESSAGE,
      },
    });
    if (updated.count === 0) return null;

    await markAttempt(tx, input.attemptId, {
      outcome: "UNCERTAIN",
      finishedAt: input.finishedAt,
      httpStatus: input.error.httpStatus,
      errorCode: "UNCERTAIN",
      errorMessage: technicalMessage,
    });
    await recomputeContentStatus(tx, input.contentId);
    const notification = await createPublishFailedNotifications(tx, {
      workspaceId: input.workspaceId,
      scheduleId: input.scheduleId,
      scheduledForMs: input.finishedAt.getTime(),
      contentId: input.contentId,
      contentTitle: input.contentTitle,
      contentAuthorId: input.contentAuthorId,
      pageId: input.pageId,
      pageName: input.pageName,
      errorCode: "UNCERTAIN",
      userMessage: UNCERTAIN_MESSAGE,
      appUrl: input.appUrl,
      attemptNo: input.attemptNo,
    });
    await writeAudit(tx, {
      workspaceId: input.workspaceId,
      scheduleId: input.scheduleId,
      contentId: input.contentId,
      pageId: input.pageId,
      action: "publish.failed",
      metadata: {
        attemptId: input.attemptId,
        attemptNo: input.attemptNo,
        outcome: "UNCERTAIN",
        category: "UNCERTAIN",
        errorCode: "UNCERTAIN",
        uncertain: true,
        httpStatus: input.error.httpStatus,
        metaCode: input.error.code ?? null,
      },
    });
    return { emails: notification.emails };
  });

  if (!result) throw new Error("PUBLISH_SCHEDULE_STATE_CHANGED");
  await deliverEmails(result.emails, deps.enqueueEmailFn ?? enqueueEmail);
  return { status: "FAILED", errorCode: "UNCERTAIN", uncertain: true };
}

export async function handlePublishError(
  deps: PublishOutcomeDeps,
  input: PublishErrorInput,
): Promise<PublishOutcomeResult> {
  const category = classifyMetaError(input.error);
  if (category === "AUTH") return handleAuth(deps, input);
  if (category === "UNCERTAIN") return handleUncertain(deps, input);
  if (category === "PERMANENT") return handlePermanent(deps, input);
  return handleRetryable(deps, input);
}
