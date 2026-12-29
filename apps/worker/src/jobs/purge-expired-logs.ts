import { getPrisma, type PrismaClient } from "@autoposter/db";

const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_YEARS_DAYS = 365;
const NOTIFICATION_RETENTION_DAYS = 90;
const DEFAULT_BATCH_SIZE = 1_000;

export interface PurgeExpiredLogsDeps {
  db?: PrismaClient;
  now?: Date;
  batchSize?: number;
}

export interface PurgeExpiredLogsResult {
  publishAttempts: number;
  auditLogs: number;
  notifications: number;
}

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

async function deleteInBatches<T extends { id: string }>(
  batchSize: number,
  findIds: (take: number) => Promise<T[]>,
  deleteIds: (ids: string[]) => Promise<{ count: number }>,
): Promise<number> {
  let total = 0;
  for (;;) {
    const rows = await findIds(batchSize);
    if (rows.length === 0) break;
    const result = await deleteIds(rows.map((row) => row.id));
    total += result.count;
    if (rows.length < batchSize) break;
  }
  return total;
}

export async function runPurgeExpiredLogs(
  deps: PurgeExpiredLogsDeps = {},
): Promise<PurgeExpiredLogsResult> {
  const db = deps.db ?? getPrisma();
  const now = deps.now ?? new Date();
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
  const yearCutoff = new Date(now.getTime() - RETENTION_YEARS_DAYS * DAY_MS);
  const notificationCutoff = new Date(
    now.getTime() - NOTIFICATION_RETENTION_DAYS * DAY_MS,
  );

  const publishAttempts = await deleteInBatches(
    batchSize,
    (take) =>
      db.publishAttempt.findMany({
        where: { createdAt: { lt: yearCutoff } },
        select: { id: true },
        orderBy: { createdAt: "asc" },
        take,
      }),
    (ids) => db.publishAttempt.deleteMany({ where: { id: { in: ids } } }),
  );

  const auditLogs = await deleteInBatches(
    batchSize,
    (take) =>
      db.auditLog.findMany({
        where: { createdAt: { lt: yearCutoff } },
        select: { id: true },
        orderBy: { createdAt: "asc" },
        take,
      }),
    (ids) => db.auditLog.deleteMany({ where: { id: { in: ids } } }),
  );

  const notifications = await deleteInBatches(
    batchSize,
    (take) =>
      db.notification.findMany({
        where: { createdAt: { lt: notificationCutoff } },
        select: { id: true },
        orderBy: { createdAt: "asc" },
        take,
      }),
    (ids) => db.notification.deleteMany({ where: { id: { in: ids } } }),
  );

  const result = { publishAttempts, auditLogs, notifications };
  log("info", "purge_expired_logs_complete", result);
  return result;
}
