import {
  AppError,
  MAX_CONTENT_VERSIONS,
  PREVIEW_URL_TTL_SECONDS,
  PROFILE_REMINDER_SECOND_OFFSET_MINUTES,
  uuidSchema,
  type ContentChangeSource,
  type ContentKind,
  type ContentStatus,
  type ContentTone,
  type FacebookPageStatus,
  type MediaKind,
  type PageScheduleStatus,
  type ProfileReminderStatus,
  type ReminderChannel,
} from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import { presignGet } from "@autoposter/storage";

const FALLBACK_TIMEZONE = "Asia/Jakarta";

function formatDateTime(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: FALLBACK_TIMEZONE,
    }).format(date);
  }
}

export interface ContentDetailMedia {
  id: string;
  kind: MediaKind;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl: string | null;
}

export interface ContentDetailSchedule {
  id: string;
  pageId: string;
  pageName: string;
  pageStatus: FacebookPageStatus;
  status: PageScheduleStatus;
  scheduledFor: string;
  scheduledForLabel: string;
  permalinkUrl: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  uncertain: boolean;
}

export interface ContentDetailReminder {
  remindAt: string;
  remindAtLabel: string;
  secondRemindAt: string;
  secondRemindAtLabel: string;
  channel: ReminderChannel;
  status: ProfileReminderStatus;
  firstSentAtLabel: string | null;
  secondSentAtLabel: string | null;
  postedAtLabel: string | null;
}

export interface ContentDetailVersionMedia {
  filename: string;
  kind: MediaKind;
}

export interface ContentDetailVersion {
  id: string;
  versionNo: number;
  caption: string | null;
  changeSource: ContentChangeSource;
  changedAtLabel: string;
  changedByName: string;
  media: ContentDetailVersionMedia[];
}

export interface ContentDetail {
  id: string;
  kind: ContentKind;
  title: string;
  brief: string | null;
  caption: string | null;
  tone: ContentTone;
  status: ContentStatus;
  version: number;
  authorName: string;
  updatedAt: string;
  updatedAtLabel: string;
  media: ContentDetailMedia[];
  schedules: ContentDetailSchedule[];
  reminder: ContentDetailReminder | null;
  versions: ContentDetailVersion[];
}

export interface ContentDetailOptions {
  presign?: (storageKey: string) => Promise<string>;
  now?: Date;
}

function parseVersionMedia(value: unknown): ContentDetailVersionMedia[] {
  if (!Array.isArray(value)) return [];
  const items: ContentDetailVersionMedia[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const filename = record.originalFilename;
    const kind = record.kind;
    if (
      typeof filename === "string" &&
      (kind === "IMAGE" || kind === "VIDEO")
    ) {
      items.push({ filename, kind });
    }
  }
  return items;
}

export async function getContentDetail(input: {
  workspaceId: string;
  contentId: string;
  timeZone: string;
  options?: ContentDetailOptions;
}): Promise<ContentDetail> {
  const parsedId = uuidSchema.safeParse(input.contentId);
  if (!parsedId.success) {
    throw new AppError("CONTENT_NOT_FOUND");
  }

  const db = getPrisma();
  const content = await db.content.findFirst({
    where: {
      id: parsedId.data,
      workspaceId: input.workspaceId,
      deletedAt: null,
    },
    select: {
      id: true,
      kind: true,
      title: true,
      brief: true,
      caption: true,
      tone: true,
      status: true,
      version: true,
      updatedAt: true,
      author: { select: { name: true } },
      media: {
        where: { status: { not: "PENDING_DELETE" } },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          kind: true,
          originalFilename: true,
          mimeType: true,
          sizeBytes: true,
          status: true,
          storageKey: true,
        },
      },
      schedules: {
        where: { workspaceId: input.workspaceId },
        orderBy: { scheduledFor: "asc" },
        select: {
          id: true,
          pageId: true,
          status: true,
          scheduledFor: true,
          permalinkUrl: true,
          lastErrorCode: true,
          lastErrorUserMessage: true,
          uncertain: true,
          page: { select: { name: true, status: true } },
        },
      },
      reminder: {
        select: {
          remindAt: true,
          channel: true,
          status: true,
          firstSentAt: true,
          secondSentAt: true,
          postedAt: true,
        },
      },
      versions: {
        orderBy: { versionNo: "desc" },
        take: MAX_CONTENT_VERSIONS,
        select: {
          id: true,
          versionNo: true,
          caption: true,
          mediaSnapshot: true,
          changeSource: true,
          createdAt: true,
          changedBy: { select: { name: true } },
        },
      },
    },
  });

  if (!content) {
    throw new AppError("CONTENT_NOT_FOUND");
  }

  const presign =
    input.options?.presign ??
    ((storageKey: string) =>
      presignGet({ key: storageKey, expiresIn: PREVIEW_URL_TTL_SECONDS }));

  const media: ContentDetailMedia[] = await Promise.all(
    content.media.map(async (item) => {
      let previewUrl: string | null = null;
      if (item.status === "READY") {
        try {
          previewUrl = await presign(item.storageKey);
        } catch {
          previewUrl = null;
        }
      }
      return {
        id: item.id,
        kind: item.kind,
        originalFilename: item.originalFilename,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        previewUrl,
      };
    }),
  );

  return {
    id: content.id,
    kind: content.kind,
    title: content.title,
    brief: content.brief,
    caption: content.caption,
    tone: content.tone,
    status: content.status,
    version: content.version,
    authorName: content.author?.name ?? "—",
    updatedAt: content.updatedAt.toISOString(),
    updatedAtLabel: formatDateTime(content.updatedAt, input.timeZone),
    media,
    schedules: content.schedules.map((schedule) => ({
      id: schedule.id,
      pageId: schedule.pageId,
      pageName: schedule.page.name,
      pageStatus: schedule.page.status,
      status: schedule.status,
      scheduledFor: schedule.scheduledFor.toISOString(),
      scheduledForLabel: formatDateTime(schedule.scheduledFor, input.timeZone),
      permalinkUrl: schedule.permalinkUrl,
      errorCode: schedule.lastErrorCode,
      errorMessage: schedule.lastErrorUserMessage,
      uncertain: schedule.uncertain,
    })),
    reminder: content.reminder
      ? {
          remindAt: content.reminder.remindAt.toISOString(),
          remindAtLabel: formatDateTime(content.reminder.remindAt, input.timeZone),
          secondRemindAt: new Date(
            content.reminder.remindAt.getTime() + PROFILE_REMINDER_SECOND_OFFSET_MINUTES * 60_000,
          ).toISOString(),
          secondRemindAtLabel: formatDateTime(
            new Date(
              content.reminder.remindAt.getTime() + PROFILE_REMINDER_SECOND_OFFSET_MINUTES * 60_000,
            ),
            input.timeZone,
          ),
          channel: content.reminder.channel,
          status: content.reminder.status,
          firstSentAtLabel: content.reminder.firstSentAt
            ? formatDateTime(content.reminder.firstSentAt, input.timeZone)
            : null,
          secondSentAtLabel: content.reminder.secondSentAt
            ? formatDateTime(content.reminder.secondSentAt, input.timeZone)
            : null,
          postedAtLabel: content.reminder.postedAt
            ? formatDateTime(content.reminder.postedAt, input.timeZone)
            : null,
        }
      : null,
    versions: content.versions.map((version) => ({
      id: version.id,
      versionNo: version.versionNo,
      caption: version.caption,
      changeSource: version.changeSource,
      changedAtLabel: formatDateTime(version.createdAt, input.timeZone),
      changedByName: version.changedBy?.name ?? "—",
      media: parseVersionMedia(version.mediaSnapshot),
    })),
  };
}
