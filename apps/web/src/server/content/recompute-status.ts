import { deriveContentStatus, type ContentStatus } from "@autoposter/core";
import type { Prisma, PrismaClient } from "@autoposter/db";

type DbClient = PrismaClient | Prisma.TransactionClient;

/**
 * Hitung ulang status agregat Content dari PageSchedule + approvedAt di dalam
 * transaksi pemanggil. Tidak menulis apa pun bila status tidak berubah.
 */
export async function recomputeContentStatus(
  tx: DbClient,
  contentId: string,
  options: { ignoreTerminalHistory?: boolean } = {},
): Promise<ContentStatus | null> {
  const content = await tx.content.findUnique({
    where: { id: contentId },
    select: {
      status: true,
      approvedAt: true,
      schedules: { select: { status: true } },
    },
  });
  if (!content) return null;

  const schedules = content.schedules
    .map((schedule) => schedule.status)
    .filter(
      (status) =>
        !options.ignoreTerminalHistory ||
        (status !== "FAILED" && status !== "CANCELLED"),
    );
  const nextStatus = deriveContentStatus({
    schedules,
    approvedAt: content.approvedAt,
  });
  if (nextStatus !== content.status) {
    await tx.content.update({
      where: { id: contentId },
      data: { status: nextStatus },
    });
  }
  return nextStatus;
}
