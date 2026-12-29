import type { Prisma, PrismaClient } from "@autoposter/db";

type DbClient = PrismaClient | Prisma.TransactionClient;

export const CLAIMED_SCHEDULE_SELECT = {
  id: true,
  workspaceId: true,
  contentId: true,
  pageId: true,
  scheduledFor: true,
  status: true,
  autoRetryCount: true,
  attemptCount: true,
  content: {
    select: {
      id: true,
      title: true,
      caption: true,
      kind: true,
      deletedAt: true,
      authorId: true,
      media: {
        select: {
          id: true,
          kind: true,
          mimeType: true,
          storageKey: true,
          sortOrder: true,
          status: true,
        },
        orderBy: { sortOrder: "asc" },
      },
    },
  },
  page: {
    select: {
      id: true,
      fbPageId: true,
      name: true,
      status: true,
      pageTokenCiphertext: true,
      pageTokenIv: true,
      pageTokenTag: true,
      tokenKeyVersion: true,
    },
  },
} satisfies Prisma.PageScheduleSelect;

export type ClaimedSchedule = Prisma.PageScheduleGetPayload<{
  select: typeof CLAIMED_SCHEDULE_SELECT;
}>;

export interface ClaimScheduleInput {
  scheduleId: string;
  scheduledForMs: number;
  now: Date;
}

export function isScheduleStale(
  schedule: { status: string; scheduledFor: Date },
  scheduledForMs: number,
): boolean {
  return schedule.status !== "SCHEDULED" || schedule.scheduledFor.getTime() !== scheduledForMs;
}

/**
 * Klaim atomik SCHEDULED -> PROCESSING. Hanya satu worker yang bisa menang
 * karena update bersyarat dilakukan dalam satu statement SQL.
 */
export async function claimSchedule(
  db: DbClient,
  input: ClaimScheduleInput,
): Promise<ClaimedSchedule | null> {
  const updated = await db.pageSchedule.updateMany({
    where: {
      id: input.scheduleId,
      status: "SCHEDULED",
      scheduledFor: { equals: new Date(input.scheduledForMs), lte: input.now },
    },
    data: {
      status: "PROCESSING",
      processingStartedAt: input.now,
      attemptCount: { increment: 1 },
    },
  });
  if (updated.count === 0) return null;
  return db.pageSchedule.findUnique({
    where: { id: input.scheduleId },
    select: CLAIMED_SCHEDULE_SELECT,
  });
}
