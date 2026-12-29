import {
  contentKindSchema,
  contentStatusSchema,
  uuidSchema,
  type ContentKind,
  type ContentStatus,
} from "@autoposter/core";
import { getPrisma } from "@autoposter/db";

export const CONTENT_LIST_PAGE_SIZE = 20;
const ACTIVE_SCHEDULE_STATUSES = ["SCHEDULED", "HELD", "PROCESSING"] as const;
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

export interface ContentScheduleSummary {
  pageName: string;
  scheduledForLabel: string;
}

export interface ContentListItem {
  id: string;
  title: string;
  kind: ContentKind;
  status: ContentStatus;
  authorName: string;
  nextSchedule: ContentScheduleSummary | null;
  updatedAt: string;
  updatedAtLabel: string;
}

export interface ContentListResult {
  items: ContentListItem[];
  nextCursor: string | null;
}

export interface ContentListInput {
  workspaceId: string;
  timeZone: string;
  status?: string | null;
  kind?: string | null;
  pageId?: string | null;
  cursor?: string | null;
  limit?: number;
}

export interface ContentFilterPage {
  id: string;
  name: string;
}

export async function listContentForWorkspace(input: ContentListInput): Promise<ContentListResult> {
  const db = getPrisma();
  const parsedStatus = contentStatusSchema.safeParse(input.status);
  const parsedKind = contentKindSchema.safeParse(input.kind);
  const parsedPageId = uuidSchema.safeParse(input.pageId);
  const parsedCursor = uuidSchema.safeParse(input.cursor);
  const limit =
    typeof input.limit === "number" && Number.isInteger(input.limit) && input.limit > 0
      ? Math.min(input.limit, 50)
      : CONTENT_LIST_PAGE_SIZE;

  const rows = await db.content.findMany({
    where: {
      workspaceId: input.workspaceId,
      deletedAt: null,
      ...(parsedStatus.success ? { status: parsedStatus.data } : {}),
      ...(parsedKind.success ? { kind: parsedKind.data } : {}),
      ...(parsedPageId.success
        ? { schedules: { some: { pageId: parsedPageId.data, workspaceId: input.workspaceId } } }
        : {}),
    },
    select: {
      id: true,
      title: true,
      kind: true,
      status: true,
      updatedAt: true,
      author: { select: { name: true } },
      schedules: {
        where: {
          workspaceId: input.workspaceId,
          status: { in: [...ACTIVE_SCHEDULE_STATUSES] },
        },
        orderBy: { scheduledFor: "asc" },
        take: 1,
        select: {
          scheduledFor: true,
          page: { select: { name: true } },
        },
      },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(parsedCursor.success ? { cursor: { id: parsedCursor.data }, skip: 1 } : {}),
  });

  const hasMore = rows.length > limit;
  const visible = rows.slice(0, limit);
  const items: ContentListItem[] = visible.map((row) => {
    const schedule = row.schedules[0];
    return {
      id: row.id,
      title: row.title,
      kind: row.kind,
      status: row.status,
      authorName: row.author?.name ?? "—",
      nextSchedule: schedule
        ? {
            pageName: schedule.page.name,
            scheduledForLabel: formatDateTime(schedule.scheduledFor, input.timeZone),
          }
        : null,
      updatedAt: row.updatedAt.toISOString(),
      updatedAtLabel: formatDateTime(row.updatedAt, input.timeZone),
    };
  });

  return {
    items,
    nextCursor: hasMore ? (visible[visible.length - 1]?.id ?? null) : null,
  };
}

export async function listContentFilterPages(workspaceId: string): Promise<ContentFilterPage[]> {
  const pages = await getPrisma().facebookPage.findMany({
    where: { workspaceId },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return pages;
}
