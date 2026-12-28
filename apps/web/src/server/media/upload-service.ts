import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { imageSize } from "image-size";
import {
  AppError,
  PREVIEW_URL_TTL_SECONDS,
  PRESIGN_PUT_TTL_SECONDS,
  type AllowedMediaMimeType,
  type PresignUploadInput,
} from "@autoposter/core";
import { getPrisma, type Prisma, type PrismaClient } from "@autoposter/db";
import {
  buildObjectKey,
  getObjectStream,
  headObject,
  presignGet,
  presignPut,
} from "@autoposter/storage";

type DbClient = PrismaClient | Prisma.TransactionClient;

const EXT_BY_MIME: Record<AllowedMediaMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

export interface PresignUploadResult {
  mediaId: string;
  uploadUrl: string;
  storageKey: string;
  expiresInSeconds: number;
}

export interface CompleteUploadResult {
  media: {
    id: string;
    status: "READY";
    urlPreview: string;
  };
}

export function presignRateLimitKey(userId: string): string {
  return `uploads:presign:${userId}`;
}

function extForMime(mimeType: AllowedMediaMimeType): string {
  return EXT_BY_MIME[mimeType];
}

async function readStreamBytes(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > maxBytes) {
      stream.destroy();
      throw new Error("Stream media melebihi ukuran yang didaftarkan.");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function assertContentEditable(
  db: DbClient,
  workspaceId: string,
  contentId: string,
): Promise<void> {
  const content = await db.content.findFirst({
    where: { id: contentId, workspaceId, deletedAt: null },
    select: {
      status: true,
      schedules: {
        where: { status: { in: ["PROCESSING", "PUBLISHED"] } },
        select: { status: true },
      },
    },
  });
  if (!content) throw new AppError("CONTENT_NOT_FOUND");
  if (content.status === "PENDING_APPROVAL") throw new AppError("CONTENT_PENDING_APPROVAL");
  if (
    content.status === "PROCESSING" ||
    content.schedules.some((schedule) => schedule.status === "PROCESSING")
  ) {
    throw new AppError("CONTENT_PROCESSING");
  }
  if (
    content.status === "PUBLISHED" ||
    content.schedules.some((schedule) => schedule.status === "PUBLISHED")
  ) {
    throw new AppError("CONTENT_READ_ONLY");
  }
}

export async function presignUpload(args: {
  workspaceId: string;
  userId: string;
  input: PresignUploadInput;
  db?: DbClient;
}): Promise<PresignUploadResult> {
  const db = args.db ?? getPrisma();
  const { input } = args;

  if (input.contentId) {
    await assertContentEditable(db, args.workspaceId, input.contentId);
  }

  let sortOrder = 0;
  if (input.contentId) {
    const aggregate = await db.contentMedia.aggregate({
      where: { contentId: input.contentId },
      _max: { sortOrder: true },
    });
    sortOrder = (aggregate._max.sortOrder ?? -1) + 1;
  }

  const mediaId = randomUUID();
  const storageKey = buildObjectKey({
    workspaceId: args.workspaceId,
    mediaId,
    ext: extForMime(input.mimeType),
  });
  const uploadUrl = await presignPut({
    key: storageKey,
    contentType: input.mimeType,
    contentLength: input.sizeBytes,
    expiresIn: PRESIGN_PUT_TTL_SECONDS,
  });

  await db.contentMedia.create({
    data: {
      id: mediaId,
      contentId: input.contentId,
      workspaceId: args.workspaceId,
      kind: input.kind,
      storageKey,
      originalFilename: input.filename,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      sortOrder,
      status: "UPLOADING",
    },
  });

  return {
    mediaId,
    uploadUrl,
    storageKey,
    expiresInSeconds: PRESIGN_PUT_TTL_SECONDS,
  };
}

export async function completeUpload(args: {
  workspaceId: string;
  mediaId: string;
  db?: DbClient;
}): Promise<CompleteUploadResult> {
  const db = args.db ?? getPrisma();
  const media = await db.contentMedia.findFirst({
    where: { id: args.mediaId, workspaceId: args.workspaceId },
  });
  if (!media || media.status === "PENDING_DELETE") {
    throw new AppError("MEDIA_NOT_FOUND");
  }

  if (media.status === "READY") {
    const urlPreview = await presignGet({
      key: media.storageKey,
      expiresIn: PREVIEW_URL_TTL_SECONDS,
    });
    return { media: { id: media.id, status: "READY", urlPreview } };
  }

  const head = await headObject(media.storageKey);
  let failureMessage: string | null = null;
  if (!head.exists) {
    failureMessage = "Objek media tidak ditemukan di penyimpanan.";
  } else if (head.contentLength !== media.sizeBytes) {
    failureMessage = "Ukuran objek media tidak cocok dengan ukuran yang didaftarkan.";
  }

  if (failureMessage) {
    await db.contentMedia.updateMany({
      where: { id: media.id, workspaceId: args.workspaceId, status: { not: "READY" } },
      data: { status: "FAILED" },
    });
    throw new AppError("MEDIA_UPLOAD_FAILED", { message: failureMessage });
  }

  let width: number | null = null;
  let height: number | null = null;
  if (media.kind === "IMAGE") {
    try {
      const stream = await getObjectStream(media.storageKey);
      const bytes = await readStreamBytes(stream, media.sizeBytes);
      const dimensions = imageSize(bytes);
      if (
        Number.isInteger(dimensions.width) &&
        dimensions.width > 0 &&
        Number.isInteger(dimensions.height) &&
        dimensions.height > 0
      ) {
        width = dimensions.width;
        height = dimensions.height;
      }
    } catch (error) {
      // Metadata dimensi bersifat pelengkap; media tetap READY bila gagal dibaca.
      console.warn(
        JSON.stringify({
          level: "warn",
          msg: "media_dimension_extract_failed",
          mediaId: media.id,
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
    }
  }

  // ponytail: durasi video belum diekstrak; isi null sampai ada parser video yang dibutuhkan.
  const durationSeconds: number | null = null;

  const updated = await db.contentMedia.update({
    where: { id: media.id },
    data: {
      status: "READY",
      width,
      height,
      durationSeconds,
    },
  });
  const urlPreview = await presignGet({
    key: updated.storageKey,
    expiresIn: PREVIEW_URL_TTL_SECONDS,
  });
  return { media: { id: updated.id, status: "READY", urlPreview } };
}
