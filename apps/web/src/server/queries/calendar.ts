import {
  AppError,
  calendarQuerySchema,
  isValidTimeZone,
  resolveCalendarRange,
  type ContentStatus,
  type PageScheduleStatus,
  type ProfileReminderStatus,
} from "@autoposter/core";
import { getPrisma } from "@autoposter/db";

export type CalendarItemType = "PAGE_SCHEDULE" | "PROFILE_REMINDER";

export interface CalendarItem {
  type: CalendarItemType;
  id: string;
  contentId: string;
  contentTitle: string;
  contentStatus: ContentStatus;
  pageId?: string;
  pageName?: string;
  scheduledFor?: string;
  remindAt?: string;
  status: PageScheduleStatus | ProfileReminderStatus;
  uncertain?: boolean;
}

export interface CalendarResult {
  timezone: string;
  from: string;
  to: string;
  items: CalendarItem[];
}

export interface CalendarQueryInput {
  workspaceId: string;
  timeZone: string;
  from: string;
  to: string;
  pageId?: string;
  status?: PageScheduleStatus;
}

function itemTime(item: CalendarItem): number {
  const value = item.scheduledFor ?? item.remindAt;
  return value ? Date.parse(value) : Number.POSITIVE_INFINITY;
}

export async function getCalendarItems(input: CalendarQueryInput): Promise<CalendarResult> {
  const parsed = calendarQuerySchema.safeParse({
    from: input.from,
    to: input.to,
    pageId: input.pageId,
    status: input.status,
  });
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
  }
  if (!isValidTimeZone(input.timeZone)) {
    throw new AppError("VALIDATION_ERROR", { message: "Zona waktu tidak valid." });
  }
  const range = resolveCalendarRange(parsed.data, input.timeZone);
  const db = getPrisma();

  // Filter pageId/status adalah filter PageSchedule; pengingat profil ikut saat tanpa filter.
  const includeReminders = !parsed.data.pageId && !parsed.data.status;

  const [schedules, reminders] = await Promise.all([
    db.pageSchedule.findMany({
      where: {
        workspaceId: input.workspaceId,
        scheduledFor: { gte: range.from, lte: range.to },
        ...(parsed.data.pageId ? { pageId: parsed.data.pageId } : {}),
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        content: { workspaceId: input.workspaceId, deletedAt: null },
      },
      select: {
        id: true,
        contentId: true,
        scheduledFor: true,
        status: true,
        uncertain: true,
        content: { select: { title: true, status: true } },
        page: { select: { id: true, name: true } },
      },
      orderBy: [{ scheduledFor: "asc" }, { id: "asc" }],
    }),
    includeReminders
      ? db.profileReminder.findMany({
          where: {
            workspaceId: input.workspaceId,
            remindAt: { gte: range.from, lte: range.to },
            content: {
              workspaceId: input.workspaceId,
              deletedAt: null,
              kind: "PROFILE_POST",
            },
          },
          select: {
            id: true,
            contentId: true,
            remindAt: true,
            status: true,
            content: { select: { title: true, status: true } },
          },
          orderBy: [{ remindAt: "asc" }, { id: "asc" }],
        })
      : Promise.resolve([]),
  ]);

  const items: CalendarItem[] = [
    ...schedules.map((row) => ({
      type: "PAGE_SCHEDULE" as const,
      id: row.id,
      contentId: row.contentId,
      contentTitle: row.content.title,
      contentStatus: row.content.status,
      pageId: row.page.id,
      pageName: row.page.name,
      scheduledFor: row.scheduledFor.toISOString(),
      status: row.status,
      uncertain: row.uncertain,
    })),
    ...reminders.map((row) => ({
      type: "PROFILE_REMINDER" as const,
      id: row.id,
      contentId: row.contentId,
      contentTitle: row.content.title,
      contentStatus: row.content.status,
      remindAt: row.remindAt.toISOString(),
      status: row.status,
    })),
  ];
  items.sort((a, b) => itemTime(a) - itemTime(b) || a.id.localeCompare(b.id));

  return {
    timezone: input.timeZone,
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    items,
  };
}
