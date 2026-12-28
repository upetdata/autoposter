import { MAX_CONTENT_VERSIONS, type ContentChangeSource, type MediaKind } from "@autoposter/core";
import type { Prisma } from "@autoposter/db";

export interface ContentMediaSnapshotItem {
  id: string;
  kind: MediaKind;
  storageKey: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  sortOrder: number;
}

export type ContentMediaSnapshot = ContentMediaSnapshotItem[];

export interface MediaSnapshotSource {
  id: string;
  kind: MediaKind;
  storageKey: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  sortOrder: number;
}

/** Bentuk snapshot media yang disimpan pada ContentVersion.mediaSnapshot. */
export function toMediaSnapshot(media: readonly MediaSnapshotSource[]): ContentMediaSnapshot {
  return media.map((item) => ({
    id: item.id,
    kind: item.kind,
    storageKey: item.storageKey,
    originalFilename: item.originalFilename,
    mimeType: item.mimeType,
    sizeBytes: item.sizeBytes,
    width: item.width,
    height: item.height,
    durationSeconds: item.durationSeconds,
    sortOrder: item.sortOrder,
  }));
}

export interface SaveVersionInput {
  contentId: string;
  versionNo: number;
  caption: string | null;
  mediaSnapshot: ContentMediaSnapshot;
  changeSource: ContentChangeSource;
  changedById: string;
}

/**
 * Buat ContentVersion baru lalu pangkas riwayat agar maksimal
 * MAX_CONTENT_VERSIONS versi terakhir tersimpan. Harus dipanggil di dalam transaksi.
 */
export async function saveContentVersion(
  tx: Prisma.TransactionClient,
  input: SaveVersionInput,
): Promise<void> {
  await tx.contentVersion.create({
    data: {
      contentId: input.contentId,
      versionNo: input.versionNo,
      caption: input.caption,
      mediaSnapshot: input.mediaSnapshot as unknown as Prisma.InputJsonValue,
      changeSource: input.changeSource,
      changedById: input.changedById,
    },
  });

  const stale = await tx.contentVersion.findMany({
    where: { contentId: input.contentId },
    orderBy: { versionNo: "desc" },
    skip: MAX_CONTENT_VERSIONS,
    select: { id: true },
  });
  if (stale.length > 0) {
    await tx.contentVersion.deleteMany({
      where: { id: { in: stale.map((version) => version.id) } },
    });
  }
}
