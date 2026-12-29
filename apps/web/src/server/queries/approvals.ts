import {
  uuidSchema,
  type ApprovalDecision,
  type ContentStatus,
} from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import type { ContentDetail } from "./content-detail";

export const APPROVAL_HISTORY_PAGE_SIZE = 20;
const CAPTION_SUMMARY_MAX_LENGTH = 160;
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

export function summarizeCaption(caption: string | null): string {
  const normalized = (caption ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return "Tanpa caption";
  if (normalized.length <= CAPTION_SUMMARY_MAX_LENGTH) return normalized;
  return `${normalized.slice(0, CAPTION_SUMMARY_MAX_LENGTH - 1)}…`;
}

export interface ApprovalQueueItem {
  contentId: string;
  title: string;
  submitterId: string | null;
  submitterName: string;
  submittedAt: string;
  submittedAtLabel: string;
  captionSummary: string;
  mediaCount: number;
}

/**
 * Antrean konten PENDING_APPROVAL untuk reviewer (OWNER/ADMIN/APPROVER).
 * Urut `submittedAt` terlama lebih dulu agar antrean adil.
 */
export async function listPendingApprovals(input: {
  workspaceId: string;
  timeZone: string;
}): Promise<ApprovalQueueItem[]> {
  const db = getPrisma();
  const rows = await db.content.findMany({
    where: {
      workspaceId: input.workspaceId,
      deletedAt: null,
      status: "PENDING_APPROVAL",
    },
    select: {
      id: true,
      title: true,
      caption: true,
      submittedAt: true,
      updatedAt: true,
      authorId: true,
      author: { select: { name: true } },
      media: { where: { status: "READY" }, select: { id: true } },
      approvals: {
        where: { workspaceId: input.workspaceId, decidedAt: null },
        orderBy: { requestedAt: "desc" },
        take: 1,
        select: {
          requestedById: true,
          requestedBy: { select: { name: true } },
        },
      },
    },
    orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
  });

  return rows.map((row) => {
    const pending = row.approvals[0];
    const submittedAt = row.submittedAt ?? row.updatedAt;
    return {
      contentId: row.id,
      title: row.title,
      submitterId: pending?.requestedById ?? row.authorId,
      submitterName:
        pending?.requestedBy?.name ?? row.author?.name ?? "Tanpa nama",
      submittedAt: submittedAt.toISOString(),
      submittedAtLabel: formatDateTime(submittedAt, input.timeZone),
      captionSummary: summarizeCaption(row.caption),
      mediaCount: row.media.length,
    };
  });
}

export interface ApprovalHistoryItem {
  id: string;
  contentId: string;
  contentTitle: string;
  decision: ApprovalDecision;
  reviewerName: string;
  decidedAt: string;
  decidedAtLabel: string;
  note: string | null;
}

export interface ApprovalHistoryResult {
  items: ApprovalHistoryItem[];
  nextCursor: string | null;
}

export async function listApprovalHistory(input: {
  workspaceId: string;
  timeZone: string;
  cursor?: string | null;
  limit?: number;
}): Promise<ApprovalHistoryResult> {
  const parsedCursor = uuidSchema.safeParse(input.cursor);
  const limit =
    typeof input.limit === "number" && Number.isInteger(input.limit) && input.limit > 0
      ? Math.min(input.limit, 50)
      : APPROVAL_HISTORY_PAGE_SIZE;

  const rows = await getPrisma().contentApproval.findMany({
    where: {
      workspaceId: input.workspaceId,
      decidedAt: { not: null },
      decision: { not: null },
      content: { workspaceId: input.workspaceId, deletedAt: null },
    },
    select: {
      id: true,
      decision: true,
      note: true,
      decidedAt: true,
      reviewer: { select: { name: true } },
      content: { select: { id: true, title: true } },
    },
    orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(parsedCursor.success ? { cursor: { id: parsedCursor.data }, skip: 1 } : {}),
  });

  const hasMore = rows.length > limit;
  const visible = rows.slice(0, limit);
  const items: ApprovalHistoryItem[] = visible.map((row) => ({
    id: row.id,
    contentId: row.content.id,
    contentTitle: row.content.title,
    decision: row.decision as ApprovalDecision,
    reviewerName: row.reviewer?.name ?? "Tanpa nama",
    decidedAt: (row.decidedAt as Date).toISOString(),
    decidedAtLabel: formatDateTime(row.decidedAt as Date, input.timeZone),
    note: row.note,
  }));

  return {
    items,
    nextCursor: hasMore ? (visible[visible.length - 1]?.id ?? null) : null,
  };
}

export interface OwnSubmissionItem {
  contentId: string;
  title: string;
  status: ContentStatus;
  submittedAt: string;
  submittedAtLabel: string;
  decision: ApprovalDecision | null;
  reviewerName: string | null;
  decidedAtLabel: string | null;
  note: string | null;
}

/**
 * Daftar pengajuan milik user (dipakai Editor yang tidak punya `approval.view`).
 * Read-only: memuat status konten dan keputusan terakhir bila ada.
 */
export async function listOwnSubmissions(input: {
  workspaceId: string;
  userId: string;
  timeZone: string;
}): Promise<OwnSubmissionItem[]> {
  const rows = await getPrisma().content.findMany({
    where: {
      workspaceId: input.workspaceId,
      deletedAt: null,
      submittedAt: { not: null },
      OR: [
        { authorId: input.userId },
        {
          approvals: {
            some: { workspaceId: input.workspaceId, requestedById: input.userId },
          },
        },
      ],
    },
    select: {
      id: true,
      title: true,
      status: true,
      submittedAt: true,
      approvals: {
        where: { workspaceId: input.workspaceId },
        orderBy: { requestedAt: "desc" },
        take: 1,
        select: {
          decision: true,
          note: true,
          decidedAt: true,
          reviewer: { select: { name: true } },
        },
      },
    },
    orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
  });

  return rows.map((row) => {
    const submittedAt = row.submittedAt as Date;
    const approval = row.approvals[0];
    return {
      contentId: row.id,
      title: row.title,
      status: row.status,
      submittedAt: submittedAt.toISOString(),
      submittedAtLabel: formatDateTime(submittedAt, input.timeZone),
      decision: approval?.decision ?? null,
      reviewerName: approval?.reviewer?.name ?? null,
      decidedAtLabel:
        approval?.decidedAt != null
          ? formatDateTime(approval.decidedAt, input.timeZone)
          : null,
      note: approval?.note ?? null,
    };
  });
}

export interface ApprovalReviewDetail {
  content: ContentDetail;
  requestedById: string | null;
  submitterName: string;
}
