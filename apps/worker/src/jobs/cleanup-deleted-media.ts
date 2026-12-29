import { getPrisma, type PrismaClient } from "@autoposter/db";
import { deleteObject } from "@autoposter/storage";

const DEFAULT_BATCH_SIZE = 100;

export interface CleanupDeletedMediaDeps {
  db?: PrismaClient;
  deleteObjectFn?: typeof deleteObject;
  batchSize?: number;
}

export interface CleanupDeletedMediaResult {
  deleted: number;
  failed: number;
}

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

/**
 * Hapus objek R2 lalu baris DB untuk media PENDING_DELETE. Satu kegagalan
 * dicatat dan dilewati; baris dibiarkan agar dicoba lagi pada run berikutnya.
 */
export async function runCleanupDeletedMedia(
  deps: CleanupDeletedMediaDeps = {},
): Promise<CleanupDeletedMediaResult> {
  const db = deps.db ?? getPrisma();
  const deleteObjectFn = deps.deleteObjectFn ?? deleteObject;
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;

  let deleted = 0;
  let failed = 0;
  const failedIds: string[] = [];

  for (;;) {
    const rows = await db.contentMedia.findMany({
      where: {
        status: "PENDING_DELETE",
        ...(failedIds.length > 0 ? { id: { notIn: failedIds } } : {}),
      },
      orderBy: { createdAt: "asc" },
      take: batchSize,
      select: { id: true, storageKey: true },
    });
    if (rows.length === 0) break;

    for (const row of rows) {
      try {
        await deleteObjectFn(row.storageKey);
        await db.contentMedia.deleteMany({ where: { id: row.id } });
        deleted += 1;
      } catch (error) {
        failed += 1;
        failedIds.push(row.id);
        log("error", "cleanup_deleted_media_failed", {
          mediaId: row.id,
          error: error instanceof Error ? error.name : "unknown",
        });
      }
    }
  }

  log("info", "cleanup_deleted_media_complete", { deleted, failed });
  return { deleted, failed };
}
