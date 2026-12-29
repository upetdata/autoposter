import { deriveContentStatus } from "@autoposter/core";
import { getPrisma, type Prisma, type PrismaClient } from "@autoposter/db";
import { publishFailedTemplate } from "@autoposter/email";
import {
  QUEUE_NAMES,
  enqueueEmail,
  enqueueProfileReminder,
  enqueuePublish,
  getQueue,
  profileReminderJobId,
  publishJobId,
  type EmailJob,
} from "@autoposter/queue";

type DbClient = PrismaClient | Prisma.TransactionClient;

const PAST_TOLERANCE_MS = 60 * 60_000;
const PROCESSING_STALE_MS = 5 * 60_000;
const REMINDER_SECOND_DELAY_MS = 15 * 60_000;
const DEFAULT_BATCH_SIZE = 100;

const PAST_TOLERANCE_MESSAGE = "Jadwal terlewat lebih dari 60 menit sehingga publikasi dibatalkan.";
const PAST_TOLERANCE_TECHNICAL = "Scheduled time passed more than 60 minutes ago.";
const UNCERTAIN_MESSAGE =
  "Status publikasi belum pasti. Periksa Halaman sebelum mencoba lagi.";
const UNCERTAIN_TECHNICAL = "Publishing attempt exceeded 5 minutes without completion.";

export interface ReconcileDueSchedulesResult {
  publishJobsEnsured: number;
  pastToleranceFailed: number;
  uncertainFailed: number;
  remindersEnsured: number;
  contentsReconciled: number;
  notificationsCreated: number;
  emailsEnqueued: number;
}

interface ReconcileDeps {
  db?: DbClient;
  now?: Date;
  appUrl?: string;
  limit?: number;
  workspaceId?: string;
  enqueueEmailFn?: typeof enqueueEmail;
}

export interface PublishFailureInput {
  workspaceId: string;
  scheduleId: string;
  scheduledForMs: number;
  contentId: string;
  contentTitle: string;
  contentAuthorId: string | null;
  pageId: string;
  pageName: string | null;
  errorCode: string;
  userMessage: string;
  appUrl: string;
  /** Bila diisi, idempotency email memakai nomor percobaan (bukan waktu jadwal). */
  attemptNo?: number;
}

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

function resolveAppUrl(explicit?: string): string {
  const raw = explicit ?? process.env.APP_URL ?? "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

function absoluteUrl(appUrl: string, path: string): string {
  return `${appUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function recomputeContentStatus(
  tx: Prisma.TransactionClient,
  contentId: string,
): Promise<boolean> {
  const content = await tx.content.findUnique({
    where: { id: contentId },
    select: {
      status: true,
      approvedAt: true,
      schedules: { select: { status: true } },
    },
  });
  if (!content) return false;
  const nextStatus = deriveContentStatus({
    schedules: content.schedules.map((schedule) => schedule.status),
    approvedAt: content.approvedAt,
  });
  if (nextStatus === content.status) return false;
  await tx.content.update({
    where: { id: contentId },
    data: { status: nextStatus },
  });
  return true;
}

export async function createPublishFailedNotifications(
  tx: Prisma.TransactionClient,
  input: PublishFailureInput,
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
              name: true,
              email: true,
              notificationPreference: { select: { emailOnPublishFailed: true } },
            },
          },
        },
      },
    },
  });
  if (!workspace || workspace.deletedAt) return { notificationsCreated: 0, emails: [] };

  const author = input.contentAuthorId
    ? await tx.user.findUnique({
        where: { id: input.contentAuthorId },
        select: {
          id: true,
          name: true,
          email: true,
          notificationPreference: { select: { emailOnPublishFailed: true } },
        },
      })
    : null;

  const recipients = new Map<
    string,
    { userId: string; name: string; email: string; emailAllowed: boolean }
  >();
  if (author) {
    recipients.set(author.id, {
      userId: author.id,
      name: author.name,
      email: author.email,
      emailAllowed: author.notificationPreference?.emailOnPublishFailed ?? true,
    });
  }
  for (const member of workspace.members) {
    if (recipients.has(member.userId)) continue;
    recipients.set(member.userId, {
      userId: member.userId,
      name: member.user.name,
      email: member.user.email,
      emailAllowed: member.user.notificationPreference?.emailOnPublishFailed ?? true,
    });
  }
  if (recipients.size === 0) return { notificationsCreated: 0, emails: [] };

  const uncertain = input.errorCode === "UNCERTAIN";
  const pageLabel = input.pageName ? ` ke Halaman ${input.pageName}` : "";
  const title = uncertain ? "Status publikasi belum pasti" : "Publikasi gagal";
  const body = uncertain
    ? `Status publikasi konten "${input.contentTitle}"${pageLabel} belum pasti. ${input.userMessage}`
    : `Konten "${input.contentTitle}"${pageLabel} gagal dipublikasikan. ${input.userMessage}`;
  const link = `/content/${input.contentId}`;

  const created = await tx.notification.createMany({
    data: [...recipients.values()].map((recipient) => ({
      workspaceId: input.workspaceId,
      userId: recipient.userId,
      type: "PUBLISH_FAILED" as const,
      title,
      body,
      link,
      metadata: {
        contentId: input.contentId,
        scheduleId: input.scheduleId,
        pageId: input.pageId,
        errorCode: input.errorCode,
        uncertain,
      } as Prisma.InputJsonValue,
    })),
  });

  const template = publishFailedTemplate({
    contentTitle: input.contentTitle,
    pageName: input.pageName,
    errorMessage: input.userMessage,
    workspaceName: workspace.name,
    url: absoluteUrl(input.appUrl, link),
  });

  const emails = [...recipients.values()]
    .filter((recipient) => recipient.emailAllowed && recipient.email.trim().length > 0)
    .map((recipient) => ({
      to: recipient.email,
      ...template,
      idempotencyKey:
        input.attemptNo !== undefined
          ? `publish-failed/${input.scheduleId}/${input.attemptNo}/${recipient.userId}`
          : `publish-failed/${input.scheduleId}/${input.scheduledForMs}/${recipient.userId}`,
    }));
  return { notificationsCreated: created.count ?? recipients.size, emails };
}

async function deliverEmails(
  emails: EmailJob[],
  enqueueEmailFn: typeof enqueueEmail,
  summary: ReconcileDueSchedulesResult,
): Promise<void> {
  for (const email of emails) {
    try {
      await enqueueEmailFn(email);
      summary.emailsEnqueued += 1;
    } catch (error) {
      log("error", "reconcile_due_schedules_email_enqueue_failed", {
        idempotencyKey: email.idempotencyKey,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
}

async function ensurePublishJob(
  scheduleId: string,
  scheduledFor: Date,
  summary: ReconcileDueSchedulesResult,
): Promise<void> {
  const scheduledForMs = scheduledFor.getTime();
  const jobId = publishJobId(scheduleId, scheduledForMs);
  try {
    const existing = await getQueue(QUEUE_NAMES.publishPage).getJob(jobId);
    if (existing) return;
    await enqueuePublish({ scheduleId, scheduledFor: scheduledForMs }, { delayMs: 0 });
    summary.publishJobsEnsured += 1;
  } catch (error) {
    log("error", "reconcile_publish_job_ensure_failed", {
      scheduleId,
      error: error instanceof Error ? error.name : "unknown",
    });
  }
}

async function ensureReminderJob(
  reminderId: string,
  phase: "FIRST" | "SECOND",
  dueAtMs: number,
  summary: ReconcileDueSchedulesResult,
): Promise<void> {
  const jobId = profileReminderJobId(reminderId, phase, dueAtMs);
  try {
    const existing = await getQueue(QUEUE_NAMES.profileReminder).getJob(jobId);
    if (existing) return;
    await enqueueProfileReminder({ reminderId, phase, dueAt: dueAtMs }, { delayMs: 0 });
    summary.remindersEnsured += 1;
  } catch (error) {
    log("error", "reconcile_reminder_job_ensure_failed", {
      reminderId,
      phase,
      error: error instanceof Error ? error.name : "unknown",
    });
  }
}

export async function runReconcileDueSchedules(
  deps: ReconcileDeps = {},
): Promise<ReconcileDueSchedulesResult> {
  const db = deps.db ?? getPrisma();
  const now = deps.now ?? new Date();
  const appUrl = resolveAppUrl(deps.appUrl);
  const enqueueEmailFn = deps.enqueueEmailFn ?? enqueueEmail;
  const limit = Math.max(1, deps.limit ?? DEFAULT_BATCH_SIZE);
  const workspaceFilter = deps.workspaceId ? { workspaceId: deps.workspaceId } : {};
  const pastCutoff = new Date(now.getTime() - PAST_TOLERANCE_MS);
  const staleCutoff = new Date(now.getTime() - PROCESSING_STALE_MS);

  const summary: ReconcileDueSchedulesResult = {
    publishJobsEnsured: 0,
    pastToleranceFailed: 0,
    uncertainFailed: 0,
    remindersEnsured: 0,
    contentsReconciled: 0,
    notificationsCreated: 0,
    emailsEnqueued: 0,
  };

  // 1. Jadwal SCHEDULED yang jatuh tempo dalam toleransi 60 menit: pastikan job ada.
  const dueSchedules = await db.pageSchedule.findMany({
    where: {
      status: "SCHEDULED",
      scheduledFor: { lte: now, gt: pastCutoff },
      ...workspaceFilter,
    },
    select: { id: true, scheduledFor: true },
    orderBy: { scheduledFor: "asc" },
    take: limit,
  });
  for (const schedule of dueSchedules) {
    await ensurePublishJob(schedule.id, schedule.scheduledFor, summary);
  }

  // 2. Jadwal SCHEDULED yang terlewat lebih dari 60 menit: FAILED + notifikasi.
  const overdueSchedules = await db.pageSchedule.findMany({
    where: {
      status: "SCHEDULED",
      scheduledFor: { lte: pastCutoff },
      ...workspaceFilter,
    },
    select: {
      id: true,
      workspaceId: true,
      contentId: true,
      pageId: true,
      scheduledFor: true,
      content: { select: { title: true, authorId: true } },
      page: { select: { name: true } },
    },
    orderBy: { scheduledFor: "asc" },
    take: limit,
  });
  for (const schedule of overdueSchedules) {
    try {
      const result = await db.$transaction(async (tx) => {
        const claimed = await tx.pageSchedule.updateMany({
          where: {
            id: schedule.id,
            status: "SCHEDULED",
            scheduledFor: { lte: pastCutoff },
          },
          data: {
            status: "FAILED",
            lastErrorCode: "PAST_TOLERANCE",
            lastErrorMessage: PAST_TOLERANCE_TECHNICAL,
            lastErrorUserMessage: PAST_TOLERANCE_MESSAGE,
            nextAttemptAt: null,
          },
        });
        if (claimed.count === 0) return null;
        await recomputeContentStatus(tx, schedule.contentId);
        const notification = await createPublishFailedNotifications(tx, {
          workspaceId: schedule.workspaceId,
          scheduleId: schedule.id,
          scheduledForMs: schedule.scheduledFor.getTime(),
          contentId: schedule.contentId,
          contentTitle: schedule.content.title,
          contentAuthorId: schedule.content.authorId,
          pageId: schedule.pageId,
          pageName: schedule.page.name,
          errorCode: "PAST_TOLERANCE",
          userMessage: PAST_TOLERANCE_MESSAGE,
          appUrl,
        });
        return notification;
      });
      if (!result) continue;
      summary.pastToleranceFailed += 1;
      summary.notificationsCreated += result.notificationsCreated;
      await deliverEmails(result.emails, enqueueEmailFn, summary);
    } catch (error) {
      log("error", "reconcile_overdue_schedule_failed", {
        scheduleId: schedule.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // 3. Jadwal PROCESSING macet > 5 menit: FAILED + uncertain + PublishAttempt.
  const staleProcessing = await db.pageSchedule.findMany({
    where: {
      status: "PROCESSING",
      processingStartedAt: { lt: staleCutoff },
      ...workspaceFilter,
    },
    select: {
      id: true,
      workspaceId: true,
      contentId: true,
      pageId: true,
      scheduledFor: true,
      processingStartedAt: true,
      content: { select: { title: true, authorId: true } },
      page: { select: { name: true } },
    },
    orderBy: { processingStartedAt: "asc" },
    take: limit,
  });
  for (const schedule of staleProcessing) {
    try {
      const result = await db.$transaction(async (tx) => {
        const claimed = await tx.pageSchedule.updateMany({
          where: {
            id: schedule.id,
            status: "PROCESSING",
            processingStartedAt: { lt: staleCutoff },
          },
          data: {
            status: "FAILED",
            uncertain: true,
            lastErrorCode: "UNCERTAIN",
            lastErrorMessage: UNCERTAIN_TECHNICAL,
            lastErrorUserMessage: UNCERTAIN_MESSAGE,
            nextAttemptAt: null,
          },
        });
        if (claimed.count === 0) return null;

        const runningAttempt = await tx.publishAttempt.findFirst({
          where: { scheduleId: schedule.id, outcome: null },
          orderBy: { attemptNo: "desc" },
          select: { id: true },
        });
        if (runningAttempt) {
          await tx.publishAttempt.update({
            where: { id: runningAttempt.id },
            data: {
              outcome: "UNCERTAIN",
              finishedAt: now,
              errorCode: "UNCERTAIN",
              errorMessage: UNCERTAIN_TECHNICAL,
            },
          });
        } else {
          const lastAttempt = await tx.publishAttempt.findFirst({
            where: { scheduleId: schedule.id },
            orderBy: { attemptNo: "desc" },
            select: { attemptNo: true },
          });
          await tx.publishAttempt.create({
            data: {
              scheduleId: schedule.id,
              workspaceId: schedule.workspaceId,
              attemptNo: (lastAttempt?.attemptNo ?? 0) + 1,
              trigger: "AUTO",
              startedAt: schedule.processingStartedAt ?? now,
              finishedAt: now,
              outcome: "UNCERTAIN",
              errorCode: "UNCERTAIN",
              errorMessage: UNCERTAIN_TECHNICAL,
            },
          });
        }

        await recomputeContentStatus(tx, schedule.contentId);
        const notification = await createPublishFailedNotifications(tx, {
          workspaceId: schedule.workspaceId,
          scheduleId: schedule.id,
          scheduledForMs: schedule.scheduledFor.getTime(),
          contentId: schedule.contentId,
          contentTitle: schedule.content.title,
          contentAuthorId: schedule.content.authorId,
          pageId: schedule.pageId,
          pageName: schedule.page.name,
          errorCode: "UNCERTAIN",
          userMessage: UNCERTAIN_MESSAGE,
          appUrl,
        });
        return notification;
      });
      if (!result) continue;
      summary.uncertainFailed += 1;
      summary.notificationsCreated += result.notificationsCreated;
      await deliverEmails(result.emails, enqueueEmailFn, summary);
    } catch (error) {
      log("error", "reconcile_stale_processing_failed", {
        scheduleId: schedule.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // 4. ProfileReminder jatuh tempo yang job-nya hilang: pulihkan job deterministik.
  const dueReminders = await db.profileReminder.findMany({
    where: {
      status: { in: ["SCHEDULED", "REMINDED"] },
      remindAt: { lte: now },
      postedAt: null,
      content: { deletedAt: null },
      ...workspaceFilter,
    },
    select: {
      id: true,
      status: true,
      remindAt: true,
      firstSentAt: true,
      secondSentAt: true,
    },
    orderBy: { remindAt: "asc" },
    take: limit,
  });
  for (const reminder of dueReminders) {
    if (reminder.firstSentAt === null) {
      await ensureReminderJob(reminder.id, "FIRST", reminder.remindAt.getTime(), summary);
      continue;
    }
    if (
      reminder.status === "REMINDED" &&
      reminder.secondSentAt === null &&
      now.getTime() >= reminder.remindAt.getTime() + REMINDER_SECOND_DELAY_MS
    ) {
      await ensureReminderJob(
        reminder.id,
        "SECOND",
        reminder.remindAt.getTime() + REMINDER_SECOND_DELAY_MS,
        summary,
      );
    }
  }

  // 5. Konten dengan status tidak konsisten: hitung ulang dari jadwal aktual.
  const inconsistentContents = await db.content.findMany({
    where: {
      deletedAt: null,
      kind: "PAGE_POST",
      ...workspaceFilter,
      OR: [
        { status: "PROCESSING", schedules: { none: { status: "PROCESSING" } } },
        {
          status: "SCHEDULED",
          OR: [
            { schedules: { none: { status: { in: ["SCHEDULED", "HELD"] } } } },
            { schedules: { some: { status: "PROCESSING" } } },
          ],
        },
      ],
    },
    select: { id: true },
    orderBy: { updatedAt: "asc" },
    take: limit,
  });
  for (const content of inconsistentContents) {
    try {
      const changed = await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT id FROM contents WHERE id = ${content.id} FOR UPDATE`;
        return recomputeContentStatus(tx, content.id);
      });
      if (changed) summary.contentsReconciled += 1;
    } catch (error) {
      log("error", "reconcile_content_status_failed", {
        contentId: content.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  log("info", "reconcile_due_schedules_done", summary as unknown as Record<string, unknown>);
  return summary;
}
