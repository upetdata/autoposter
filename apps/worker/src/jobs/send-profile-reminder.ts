import { getPrisma, type PrismaClient } from "@autoposter/db";
import { profileReminderTemplate } from "@autoposter/email";
import {
  enqueueEmail,
  enqueueProfileReminder,
  type ProfileReminderJob,
  type ProfileReminderPhase,
} from "@autoposter/queue";

const SECOND_DELAY_MS = 15 * 60_000;

type DbClient = PrismaClient;

export interface SendProfileReminderDeps {
  db?: DbClient;
  now?: Date;
  appUrl?: string;
  enqueueEmailFn?: typeof enqueueEmail;
  enqueueProfileReminderFn?: typeof enqueueProfileReminder;
}

export type SendProfileReminderResult =
  | { status: "NOOP"; reason: "NOT_FOUND" | "NOT_DUE" | "ALREADY_SENT" | "INACTIVE" }
  | { status: "SENT"; phase: ProfileReminderPhase; notificationsCreated: number; emailEnqueued: boolean };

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

function phaseToDueAt(remindAt: Date, phase: ProfileReminderPhase): number {
  const base = remindAt.getTime();
  return phase === "FIRST" ? base : base + SECOND_DELAY_MS;
}

function phaseLabel(phase: ProfileReminderPhase): "first" | "second" {
  return phase === "FIRST" ? "first" : "second";
}

export async function sendProfileReminder(
  payload: ProfileReminderJob,
  deps: SendProfileReminderDeps = {},
): Promise<SendProfileReminderResult> {
  const db = deps.db ?? getPrisma();
  const now = deps.now ?? new Date();
  const appUrl = resolveAppUrl(deps.appUrl);
  const enqueueEmailFn = deps.enqueueEmailFn ?? enqueueEmail;
  const enqueueProfileReminderFn = deps.enqueueProfileReminderFn ?? enqueueProfileReminder;

  const reminder = await db.profileReminder.findUnique({
    where: { id: payload.reminderId },
    select: {
      id: true,
      workspaceId: true,
      contentId: true,
      remindAt: true,
      channel: true,
      status: true,
      firstSentAt: true,
      secondSentAt: true,
      postedAt: true,
      content: {
        select: {
          id: true,
          title: true,
          caption: true,
          authorId: true,
          deletedAt: true,
          author: {
            select: {
              id: true,
              name: true,
              email: true,
              notificationPreference: { select: { emailOnProfileReminder: true } },
            },
          },
        },
      },
    },
  });
  if (!reminder || !reminder.content || reminder.content.deletedAt) {
    return { status: "NOOP", reason: "NOT_FOUND" };
  }

  if (
    reminder.postedAt !== null ||
    reminder.status === "POSTED" ||
    reminder.status === "CANCELLED"
  ) {
    return { status: "NOOP", reason: "INACTIVE" };
  }

  const dueAtMs = phaseToDueAt(reminder.remindAt, payload.phase);
  if (now.getTime() < dueAtMs) {
    // Belum jatuh tempo: pulihkan job delayed (idempoten).
    await enqueueProfileReminderFn(
      { reminderId: reminder.id, phase: payload.phase, dueAt: dueAtMs },
      { delayMs: dueAtMs - now.getTime() },
    );
    return { status: "NOOP", reason: "NOT_DUE" };
  }

  if (payload.phase === "FIRST" && reminder.firstSentAt !== null) {
    return { status: "NOOP", reason: "ALREADY_SENT" };
  }
  if (payload.phase === "SECOND") {
    if (reminder.firstSentAt === null) {
      // FIRST belum tercatat; biarkan rekonsiliasi/urutan normal yang memulihkan.
      return { status: "NOOP", reason: "NOT_DUE" };
    }
    if (reminder.secondSentAt !== null) {
      return { status: "NOOP", reason: "ALREADY_SENT" };
    }
  }

  const author = reminder.content.author;
  const wantsInApp = reminder.channel === "IN_APP" || reminder.channel === "BOTH";
  const wantsEmail =
    (reminder.channel === "EMAIL" || reminder.channel === "BOTH") &&
    Boolean(author?.email) &&
    (author?.notificationPreference?.emailOnProfileReminder ?? true);

  const link = `/content/${reminder.contentId}`;
  const title =
    payload.phase === "SECOND"
      ? "Pengingat ulang posting profil"
      : "Pengingat posting profil";
  const body = `Waktunya memposting konten "${reminder.content.title}" ke profil Facebook pribadi. Salin caption dan unggah manual.`;
  const metadata = {
    contentId: reminder.contentId,
    reminderId: reminder.id,
    phase: payload.phase,
  };

  const result = await db.$transaction(async (tx) => {
    const claim = await tx.profileReminder.updateMany({
      where: {
        id: reminder.id,
        postedAt: null,
        status: { in: ["SCHEDULED", "REMINDED"] },
        ...(payload.phase === "FIRST"
          ? { firstSentAt: null }
          : { firstSentAt: { not: null }, secondSentAt: null }),
      },
      data:
        payload.phase === "FIRST"
          ? { firstSentAt: now, status: "REMINDED" }
          : { secondSentAt: now, status: "REMINDED" },
    });
    if (claim.count === 0) return null;

    let notificationsCreated = 0;
    if (wantsInApp && author) {
      await tx.notification.create({
        data: {
          workspaceId: reminder.workspaceId,
          userId: author.id,
          type: "PROFILE_REMINDER",
          title,
          body,
          link,
          metadata,
        },
      });
      notificationsCreated = 1;
    }
    return { notificationsCreated };
  });

  if (!result) return { status: "NOOP", reason: "ALREADY_SENT" };

  let emailEnqueued = false;
  if (wantsEmail && author?.email) {
    const template = profileReminderTemplate({
      contentTitle: reminder.content.title,
      caption: reminder.content.caption,
      phase: payload.phase,
      url: absoluteUrl(appUrl, link),
    });
    try {
      await enqueueEmailFn({
        to: author.email,
        ...template,
        idempotencyKey: `profile-reminder/${reminder.id}/${phaseLabel(payload.phase)}`,
      });
      emailEnqueued = true;
    } catch (error) {
      log("error", "profile_reminder_email_enqueue_failed", {
        reminderId: reminder.id,
        phase: payload.phase,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  if (payload.phase === "FIRST") {
    const secondDueAt = reminder.remindAt.getTime() + SECOND_DELAY_MS;
    try {
      await enqueueProfileReminderFn(
        { reminderId: reminder.id, phase: "SECOND", dueAt: secondDueAt },
        { delayMs: Math.max(0, secondDueAt - now.getTime()) },
      );
    } catch (error) {
      log("error", "profile_reminder_second_enqueue_failed", {
        reminderId: reminder.id,
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  return {
    status: "SENT",
    phase: payload.phase,
    notificationsCreated: result.notificationsCreated,
    emailEnqueued,
  };
}
