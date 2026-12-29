import { randomUUID } from "node:crypto";
import { getEnv } from "@autoposter/config";
import {
  AppError,
  localDateInTimeZone,
  MAX_DAILY_AI_GENERATIONS,
  PRESIGN_GET_TTL_SECONDS,
  type ContentTone,
} from "@autoposter/core";
import { getPrisma, type Prisma, type PrismaClient } from "@autoposter/db";
import { presignGet } from "@autoposter/storage";
import {
  generateCaptions as generateCaptionsClient,
  type CaptionAiClient,
  type CaptionVariation,
} from "@autoposter/ai";

type DbClient = PrismaClient | Prisma.TransactionClient;

export interface GenerateCaptionsServiceInput {
  workspaceId: string;
  userId: string;
  workspaceTimezone: string;
  contentId: string;
  brief: string;
  tone: ContentTone;
  pageId: string | null;
  mediaIds: string[];
}

export interface GenerateCaptionsServiceOptions {
  db?: DbClient;
  now?: Date;
  aiClient?: CaptionAiClient;
  aiModel?: string;
}

export interface GenerateCaptionsServiceResult {
  variations: CaptionVariation[];
  usage: {
    used: number;
    limit: number;
    remaining: number;
  };
}

export function aiCaptionsRateLimitKey(userId: string): string {
  return `ai:captions:${userId}`;
}

function toQuotaDate(quotaDateStr: string): Date {
  return new Date(`${quotaDateStr}T00:00:00.000Z`);
}

async function lockWorkspaceQuota(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  quotaDateStr: string,
): Promise<void> {
  const lockKey = `ai_quota_${workspaceId}_${quotaDateStr}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
}

async function resolveImages(
  db: DbClient,
  args: GenerateCaptionsServiceInput,
): Promise<string[]> {
  if (args.mediaIds.length === 0) return [];
  const rows = await db.contentMedia.findMany({
    where: { id: { in: args.mediaIds }, workspaceId: args.workspaceId },
    select: { id: true, kind: true, status: true, contentId: true, storageKey: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const images: string[] = [];
  for (const mediaId of args.mediaIds) {
    const media = byId.get(mediaId);
    if (!media) throw new AppError("MEDIA_NOT_FOUND");
    if (media.status !== "READY") throw new AppError("MEDIA_NOT_READY");
    if (media.contentId !== null && media.contentId !== args.contentId) {
      throw new AppError("CONFLICT", { message: "Media sudah terikat ke konten lain." });
    }
    if (media.kind === "IMAGE") {
      // Video tidak dikirim sebagai input visual; cukup brief.
      images.push(
        await presignGet({ key: media.storageKey, expiresIn: PRESIGN_GET_TTL_SECONDS }),
      );
    }
  }
  return images;
}

/**
 * Validasi kepemilikan, reservasi kuota atomik, panggil LLM, lalu catat hasil.
 * Baris `AiGeneration(SUCCESS)` dibuat sebagai reservasi di dalam advisory lock
 * sebelum LLM dipanggil; bila LLM gagal statusnya diubah menjadi FAILED sehingga
 * kuota tidak terpotong.
 */
export async function generateCaptions(
  args: GenerateCaptionsServiceInput,
  options: GenerateCaptionsServiceOptions = {},
): Promise<GenerateCaptionsServiceResult> {
  const db = options.db ?? getPrisma();
  const now = options.now ?? new Date();
  const quotaDateStr = localDateInTimeZone(now, args.workspaceTimezone);
  const quotaDate = toQuotaDate(quotaDateStr);
  const model = options.aiModel ?? getEnv("web").AI_MODEL;

  const content = await db.content.findFirst({
    where: { id: args.contentId, workspaceId: args.workspaceId, deletedAt: null },
    select: { id: true },
  });
  if (!content) throw new AppError("CONTENT_NOT_FOUND");

  let pageName: string | undefined;
  if (args.pageId) {
    const page = await db.facebookPage.findFirst({
      where: { id: args.pageId, workspaceId: args.workspaceId },
      select: { name: true },
    });
    if (!page) throw new AppError("PAGE_NOT_FOUND");
    pageName = page.name;
  }

  const images = await resolveImages(db, args);

  const reservation = await db.$transaction(async (tx) => {
    await lockWorkspaceQuota(tx, args.workspaceId, quotaDateStr);
    const used = await tx.aiGeneration.count({
      where: { workspaceId: args.workspaceId, quotaDate, status: "SUCCESS" },
    });
    if (used >= MAX_DAILY_AI_GENERATIONS) {
      throw new AppError("AI_QUOTA_EXCEEDED", {
        details: { limit: MAX_DAILY_AI_GENERATIONS, used },
      });
    }
    const generationId = randomUUID();
    await tx.aiGeneration.create({
      data: {
        id: generationId,
        workspaceId: args.workspaceId,
        contentId: args.contentId,
        requestedById: args.userId,
        tone: args.tone,
        model,
        status: "SUCCESS",
        quotaDate,
      },
    });
    return { generationId, used: used + 1 };
  });

  try {
    const result = await generateCaptionsClient(
      {
        brief: args.brief,
        tone: args.tone,
        pageName,
        images: images.length > 0 ? images : undefined,
      },
      { client: options.aiClient, model },
    );
    await db.aiGeneration.update({
      where: { id: reservation.generationId },
      data: {
        model: result.model,
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
      },
    });
    return {
      variations: result.variations,
      usage: {
        used: reservation.used,
        limit: MAX_DAILY_AI_GENERATIONS,
        remaining: Math.max(0, MAX_DAILY_AI_GENERATIONS - reservation.used),
      },
    };
  } catch (error) {
    try {
      await db.aiGeneration.update({
        where: { id: reservation.generationId },
        data: { status: "FAILED", promptTokens: null, completionTokens: null },
      });
    } catch (updateError) {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "ai_generation_mark_failed_error",
          generationId: reservation.generationId,
          error: updateError instanceof Error ? updateError.message : String(updateError),
        }),
      );
    }
    throw error;
  }
}
