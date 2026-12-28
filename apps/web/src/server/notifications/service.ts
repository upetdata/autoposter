import {
  AppError,
  CURSOR_PAGE_SIZE_DEFAULT,
  CURSOR_PAGE_SIZE_MAX,
  uuidSchema,
  type NotificationType,
  type ReminderChannel,
  type WorkspaceRole,
} from "@autoposter/core";
import { getPrisma, type Prisma, type PrismaClient } from "@autoposter/db";
import { enqueueEmail, type EmailJob } from "@autoposter/queue";
import {
  approvalDecidedTemplate,
  approvalRequestedTemplate,
  needsReconnectTemplate,
  profileReminderTemplate,
  publishFailedTemplate,
  workspaceInviteTemplate,
  type EmailTemplate,
} from "@autoposter/email";
import {
  resolveInviteRecipient,
  resolveNotificationRecipients,
  type ResolvedNotificationRecipient,
  type UserContact,
  type WorkspaceMemberWithUser,
} from "./recipients";

export type DbClient = PrismaClient | Prisma.TransactionClient;
export type EmailEnqueuer = (payload: EmailJob) => Promise<unknown>;

export interface NotifyOptions {
  db?: DbClient;
  enqueueEmail?: EmailEnqueuer;
  appUrl?: string;
  now?: Date;
}

interface NotifyCommon {
  workspaceId: string;
  title?: string;
  body?: string;
  link?: string | null;
  metadata?: Record<string, unknown>;
  /** Suffix opsional untuk idempotencyKey (mis. resend undangan). */
  idempotencySuffix?: string;
}

export type NotifyInput = NotifyCommon &
  (
    | {
        type: "PUBLISH_FAILED";
        contentId: string;
        pageName?: string | null;
        errorMessage?: string | null;
      }
    | {
        type: "PUBLISH_SUCCESS";
        contentId: string;
        pageName?: string | null;
      }
    | {
        type: "NEEDS_RECONNECT";
        entityId: string;
        pageName?: string | null;
        accountName?: string | null;
      }
    | {
        type: "APPROVAL_REQUESTED";
        contentId: string;
        submittedById: string;
        submitterName?: string | null;
      }
    | {
        type: "APPROVAL_DECIDED";
        contentId: string;
        submittedById: string;
        decision: "APPROVED" | "REJECTED";
        reviewerName?: string | null;
        note?: string | null;
        /** ID baris ContentApproval agar idempotencyKey unik per keputusan. */
        approvalId?: string | null;
      }
    | {
        type: "PROFILE_REMINDER";
        reminderId: string;
        contentId: string;
        channel: ReminderChannel;
        phase?: "FIRST" | "SECOND";
      }
    | {
        type: "WORKSPACE_INVITE";
        invitationId: string;
        email: string;
        role: WorkspaceRole;
        inviteUrl: string;
        inviterName?: string | null;
        workspaceName?: string;
        expiresAt?: Date | string | null;
      }
  );

export interface NotifyResult {
  notificationsCreated: number;
  emailsEnqueued: number;
}

const USER_CONTACT_SELECT = {
  id: true,
  name: true,
  email: true,
  notificationPreference: {
    select: {
      emailOnPublishFailed: true,
      emailOnReconnect: true,
      emailOnApproval: true,
      emailOnInvite: true,
      emailOnProfileReminder: true,
    },
  },
} as const;

const MEMBERS_INCLUDE = {
  members: {
    select: {
      userId: true,
      role: true,
      user: { select: USER_CONTACT_SELECT },
    },
  },
} as const;

function eventSlug(type: NotificationType): string {
  return type.toLowerCase().replaceAll("_", "-");
}

/** idempotencyKey email: `<event-type>/<entity-id>[/<suffix>]`. */
export function buildEmailIdempotencyKey(
  type: NotificationType,
  entityId: string,
  suffix?: string | null,
): string {
  const base = `${eventSlug(type)}/${entityId}`;
  if (!suffix) return base.slice(0, 256);
  const safeSuffix = suffix.replace(/[^A-Za-z0-9._:-]/g, "-");
  return `${base}/${safeSuffix}`.slice(0, 256);
}

function resolveAppUrl(explicit?: string): string {
  const raw = explicit ?? process.env.APP_URL ?? "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

function absoluteUrl(appUrl: string, path: string | null | undefined): string {
  if (!path) return appUrl;
  if (/^https?:\/\//i.test(path)) return path;
  return `${appUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

function logEnqueueFailure(type: NotificationType, error: unknown): void {
  console.error(
    JSON.stringify({
      level: "error",
      msg: "notification_email_enqueue_failed",
      notificationType: type,
      error: error instanceof Error ? error.name : "unknown",
    }),
  );
}

function toJsonValue(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function memberContacts(
  members: readonly { userId: string; role: WorkspaceRole; user: UserContact }[],
): WorkspaceMemberWithUser[] {
  return members.map((member) => ({
    userId: member.userId,
    role: member.role,
    user: { ...member.user, id: member.userId },
  }));
}

async function loadUserContact(db: DbClient, userId: string): Promise<UserContact | null> {
  return db.user.findUnique({
    where: { id: userId },
    select: USER_CONTACT_SELECT,
  });
}

/**
 * Buat baris Notification untuk penerima event + enqueue email sesuai preferensi.
 * Kegagalan enqueue email tidak menggagalkan aksi bisnis (di-log, retry via BullMQ).
 */
export async function notify(
  input: NotifyInput,
  options: NotifyOptions = {},
): Promise<NotifyResult> {
  const db = options.db ?? getPrisma();
  const enqueue = options.enqueueEmail ?? enqueueEmail;
  const appUrl = resolveAppUrl(options.appUrl);

  if (input.type === "WORKSPACE_INVITE") {
    const workspace = await db.workspace.findUnique({
      where: { id: input.workspaceId },
      select: { name: true, deletedAt: true },
    });
    if (!workspace || workspace.deletedAt) throw new AppError("WORKSPACE_NOT_FOUND");

    const existingUser = await db.user.findFirst({
      where: { email: { equals: input.email.trim(), mode: "insensitive" } },
      select: {
        notificationPreference: { select: { emailOnInvite: true } },
      },
    });
    const recipient = resolveInviteRecipient({
      email: input.email,
      preference: existingUser?.notificationPreference,
    });
    if (!recipient.emailEnabled || !recipient.email) {
      return { notificationsCreated: 0, emailsEnqueued: 0 };
    }

    const template = workspaceInviteTemplate({
      workspaceName: input.workspaceName ?? workspace.name,
      inviterName: input.inviterName,
      role: input.role,
      url: input.inviteUrl,
      expiresAt: input.expiresAt,
    });
    const idempotencyKey = buildEmailIdempotencyKey(
      input.type,
      input.invitationId,
      input.idempotencySuffix,
    );
    try {
      await enqueue({
        to: recipient.email,
        ...template,
        idempotencyKey,
      });
      return { notificationsCreated: 0, emailsEnqueued: 1 };
    } catch (error) {
      logEnqueueFailure(input.type, error);
      return { notificationsCreated: 0, emailsEnqueued: 0 };
    }
  }

  const workspace = await db.workspace.findUnique({
    where: { id: input.workspaceId },
    select: { id: true, name: true, deletedAt: true, ...MEMBERS_INCLUDE },
  });
  if (!workspace || workspace.deletedAt) throw new AppError("WORKSPACE_NOT_FOUND");
  const members = memberContacts(workspace.members);

  let content: {
    id: string;
    title: string;
    caption: string | null;
    authorId: string | null;
    author: UserContact | null;
  } | null = null;

  const contentId = "contentId" in input ? input.contentId : null;
  if (contentId) {
    const found = await db.content.findFirst({
      where: { id: contentId, workspaceId: input.workspaceId },
      select: {
        id: true,
        title: true,
        caption: true,
        authorId: true,
        author: { select: USER_CONTACT_SELECT },
      },
    });
    if (!found) throw new AppError("CONTENT_NOT_FOUND");
    content = found;
  }

  let recipients: ResolvedNotificationRecipient[];
  let entityId: string;
  let defaultTitle: string;
  let defaultBody: string;
  let defaultLink: string | null;
  let metadata: Record<string, unknown> | undefined;
  let buildTemplate: (url: string) => EmailTemplate;
  let keySuffix: string | undefined;

  switch (input.type) {
    case "PUBLISH_FAILED": {
      if (!content) throw new AppError("CONTENT_NOT_FOUND");
      recipients = resolveNotificationRecipients({
        type: input.type,
        members,
        author: content.author,
      });
      entityId = content.id;
      defaultTitle = "Publikasi gagal";
      defaultBody = `Konten "${content.title}" gagal dipublikasikan${
        input.pageName ? ` ke Halaman ${input.pageName}` : ""
      }.${input.errorMessage ? ` ${input.errorMessage}` : ""}`;
      defaultLink = `/content/${content.id}`;
      metadata = { contentId: content.id };
      buildTemplate = (url) =>
        publishFailedTemplate({
          contentTitle: content.title,
          pageName: input.pageName,
          errorMessage: input.errorMessage,
          workspaceName: workspace.name,
          url,
        });
      break;
    }
    case "PUBLISH_SUCCESS": {
      if (!content) throw new AppError("CONTENT_NOT_FOUND");
      recipients = resolveNotificationRecipients({
        type: input.type,
        author: content.author,
      });
      entityId = content.id;
      defaultTitle = "Publikasi berhasil";
      defaultBody = `Konten "${content.title}" berhasil dipublikasikan${
        input.pageName ? ` ke Halaman ${input.pageName}` : ""
      }.`;
      defaultLink = `/content/${content.id}`;
      metadata = { contentId: content.id };
      buildTemplate = () => publishFailedTemplate({ contentTitle: content!.title, url: appUrl });
      break;
    }
    case "NEEDS_RECONNECT": {
      recipients = resolveNotificationRecipients({ type: input.type, members });
      entityId = input.entityId;
      const target = input.pageName
        ? `Halaman ${input.pageName}`
        : input.accountName
          ? `akun Meta ${input.accountName}`
          : "Koneksi Facebook";
      defaultTitle = "Perlu hubungkan ulang";
      defaultBody = `${target} perlu dihubungkan ulang agar jadwal dapat dilanjutkan.`;
      defaultLink = "/pages";
      metadata = { pageName: input.pageName ?? null, accountName: input.accountName ?? null };
      buildTemplate = (url) =>
        needsReconnectTemplate({
          workspaceName: workspace.name,
          pageName: input.pageName,
          accountName: input.accountName,
          url,
        });
      break;
    }
    case "APPROVAL_REQUESTED": {
      if (!content) throw new AppError("CONTENT_NOT_FOUND");
      recipients = resolveNotificationRecipients({
        type: input.type,
        members,
        submitterId: input.submittedById,
      });
      const submitter =
        members.find((member) => member.userId === input.submittedById)?.user ??
        (await loadUserContact(db, input.submittedById));
      const submitterName = input.submitterName ?? submitter?.name ?? "Anggota workspace";
      entityId = content.id;
      defaultTitle = "Menunggu persetujuan";
      defaultBody = `${submitterName} mengajukan konten "${content.title}" untuk disetujui.`;
      defaultLink = "/approvals";
      metadata = { contentId: content.id, submittedById: input.submittedById };
      buildTemplate = (url) =>
        approvalRequestedTemplate({
          contentTitle: content.title,
          submitterName,
          workspaceName: workspace.name,
          url,
        });
      break;
    }
    case "APPROVAL_DECIDED": {
      if (!content) throw new AppError("CONTENT_NOT_FOUND");
      const submitter =
        members.find((member) => member.userId === input.submittedById)?.user ??
        (await loadUserContact(db, input.submittedById));
      recipients = resolveNotificationRecipients({ type: input.type, submitter });
      const approved = input.decision === "APPROVED";
      entityId = input.approvalId ?? content.id;
      defaultTitle = approved ? "Konten disetujui" : "Konten ditolak";
      defaultBody = `Konten "${content.title}" ${approved ? "disetujui" : "ditolak"}${
        input.reviewerName ? ` oleh ${input.reviewerName}` : ""
      }.${input.note ? ` Catatan: ${input.note}` : ""}`;
      defaultLink = `/content/${content.id}`;
      metadata = { contentId: content.id, decision: input.decision };
      buildTemplate = (url) =>
        approvalDecidedTemplate({
          contentTitle: content.title,
          decision: input.decision,
          reviewerName: input.reviewerName,
          note: input.note,
          workspaceName: workspace.name,
          url,
        });
      break;
    }
    case "PROFILE_REMINDER": {
      if (!content) throw new AppError("CONTENT_NOT_FOUND");
      recipients = resolveNotificationRecipients({
        type: input.type,
        author: content.author,
        channel: input.channel,
      });
      entityId = input.reminderId;
      const second = input.phase === "SECOND";
      defaultTitle = second ? "Pengingat ulang posting profil" : "Pengingat posting profil";
      defaultBody = `Waktunya memposting konten "${content.title}" ke profil Facebook pribadi. Salin caption dan unggah manual.`;
      defaultLink = `/content/${content.id}`;
      metadata = {
        contentId: content.id,
        reminderId: input.reminderId,
        phase: input.phase ?? null,
      };
      keySuffix = input.idempotencySuffix ?? input.phase?.toLowerCase();
      buildTemplate = (url) =>
        profileReminderTemplate({
          contentTitle: content.title,
          caption: content.caption,
          phase: input.phase,
          url,
        });
      break;
    }
    default: {
      const exhaustive: never = input;
      throw new AppError("VALIDATION_ERROR", { message: `Tipe event tidak dikenal: ${String(exhaustive)}` });
    }
  }

  const title = input.title ?? defaultTitle;
  const body = input.body ?? defaultBody;
  const link = input.link === undefined ? defaultLink : input.link;
  const notificationMetadata = toJsonValue({ ...metadata, ...input.metadata });
  const inAppRecipients = recipients.filter((recipient) => recipient.inApp);

  let notificationsCreated = 0;
  if (inAppRecipients.length > 0) {
    const result = await db.notification.createMany({
      data: inAppRecipients.map((recipient) => ({
        workspaceId: input.workspaceId,
        userId: recipient.userId,
        type: input.type,
        title,
        body,
        link,
        ...(notificationMetadata === undefined ? {} : { metadata: notificationMetadata }),
      })),
    });
    notificationsCreated = result?.count ?? inAppRecipients.length;
  }

  let emailsEnqueued = 0;
  const emailRecipients = recipients.filter((recipient) => recipient.sendEmail && recipient.email);
  for (const recipient of emailRecipients) {
    const template = buildTemplate(absoluteUrl(appUrl, link));
    const suffix = [keySuffix, recipient.userId].filter(Boolean).join("-");
    const idempotencyKey = buildEmailIdempotencyKey(input.type, entityId, suffix);
    try {
      await enqueue({
        to: recipient.email,
        ...template,
        idempotencyKey,
      });
      emailsEnqueued += 1;
    } catch (error) {
      logEnqueueFailure(input.type, error);
    }
  }

  return { notificationsCreated, emailsEnqueued };
}

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface NotificationListResult {
  items: NotificationItem[];
  nextCursor: string | null;
  unreadCount: number;
}

export interface ListNotificationsInput {
  workspaceId: string;
  userId: string;
  unreadOnly?: boolean;
  cursor?: string;
  limit?: number;
  db?: DbClient;
}

/** Daftar notifikasi milik user di workspace aktif dengan cursor pagination. */
export async function listNotificationsForUser(
  input: ListNotificationsInput,
): Promise<NotificationListResult> {
  const db = input.db ?? getPrisma();
  const limit = input.limit ?? CURSOR_PAGE_SIZE_DEFAULT;
  if (!Number.isInteger(limit) || limit < 1 || limit > CURSOR_PAGE_SIZE_MAX) {
    throw new AppError("VALIDATION_ERROR", {
      message: `limit harus bilangan bulat 1-${CURSOR_PAGE_SIZE_MAX}.`,
    });
  }

  const baseWhere: Prisma.NotificationWhereInput = {
    workspaceId: input.workspaceId,
    userId: input.userId,
    ...(input.unreadOnly ? { readAt: null } : {}),
  };

  let cursorFilter: Prisma.NotificationWhereInput | null = null;
  if (input.cursor) {
    const parsedCursor = uuidSchema.safeParse(input.cursor);
    if (!parsedCursor.success) {
      throw new AppError("VALIDATION_ERROR", { message: "Cursor tidak valid." });
    }
    const cursorRow = await db.notification.findFirst({
      where: { id: parsedCursor.data, workspaceId: input.workspaceId, userId: input.userId },
      select: { id: true, createdAt: true },
    });
    if (!cursorRow) {
      throw new AppError("VALIDATION_ERROR", { message: "Cursor tidak valid." });
    }
    cursorFilter = {
      OR: [
        { createdAt: { lt: cursorRow.createdAt } },
        { createdAt: cursorRow.createdAt, id: { lt: cursorRow.id } },
      ],
    };
  }

  const where: Prisma.NotificationWhereInput = cursorFilter
    ? { AND: [baseWhere, cursorFilter] }
    : baseWhere;

  const [rows, unreadCount] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        link: true,
        readAt: true,
        createdAt: true,
      },
    }),
    db.notification.count({
      where: { workspaceId: input.workspaceId, userId: input.userId, readAt: null },
    }),
  ]);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? (page[page.length - 1]?.id ?? null) : null;

  return { items: page, nextCursor, unreadCount };
}

export interface MarkNotificationReadInput {
  workspaceId: string;
  userId: string;
  notificationId: string;
  now?: Date;
  db?: DbClient;
}

export interface MarkNotificationReadResult {
  notificationId: string;
  readAt: Date;
  alreadyRead: boolean;
}

/** Tandai satu notifikasi milik user sebagai dibaca; idempoten & tidak menyentuh user lain. */
export async function markNotificationReadForUser(
  input: MarkNotificationReadInput,
): Promise<MarkNotificationReadResult> {
  const parsedId = uuidSchema.safeParse(input.notificationId);
  if (!parsedId.success) {
    throw new AppError("VALIDATION_ERROR", { message: "notificationId harus UUID valid." });
  }
  const db = input.db ?? getPrisma();
  const scope = {
    id: parsedId.data,
    workspaceId: input.workspaceId,
    userId: input.userId,
  };
  const existing = await db.notification.findFirst({
    where: scope,
    select: { id: true, readAt: true },
  });
  if (!existing) throw new AppError("NOTIFICATION_NOT_FOUND");
  if (existing.readAt) {
    return { notificationId: existing.id, readAt: existing.readAt, alreadyRead: true };
  }

  const now = input.now ?? new Date();
  await db.notification.updateMany({
    where: { ...scope, readAt: null },
    data: { readAt: now },
  });
  const current = await db.notification.findFirst({
    where: scope,
    select: { readAt: true },
  });
  return {
    notificationId: existing.id,
    readAt: current?.readAt ?? now,
    alreadyRead: false,
  };
}

export interface MarkAllNotificationsReadInput {
  workspaceId: string;
  userId: string;
  now?: Date;
  db?: DbClient;
}

/** Tandai semua notifikasi belum dibaca milik user di workspace aktif; idempoten. */
export async function markAllNotificationsReadForUser(
  input: MarkAllNotificationsReadInput,
): Promise<{ updated: number }> {
  const db = input.db ?? getPrisma();
  const result = await db.notification.updateMany({
    where: { workspaceId: input.workspaceId, userId: input.userId, readAt: null },
    data: { readAt: input.now ?? new Date() },
  });
  return { updated: result.count };
}
