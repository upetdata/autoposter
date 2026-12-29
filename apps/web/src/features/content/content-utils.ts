import { z } from "zod";
import {
  MAX_BRIEF_LENGTH,
  MAX_CAPTION_LENGTH,
  MAX_TITLE_LENGTH,
  MEDIA_LIMITS,
  contentKindSchema,
  contentToneSchema,
  type ContentKind,
  type ContentStatus,
  type ContentTone,
  type MediaKind,
} from "@autoposter/core";

export const CONTENT_STATUS_LABELS: Record<ContentStatus, string> = {
  DRAFT: "Draft",
  PENDING_APPROVAL: "Menunggu persetujuan",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  SCHEDULED: "Terjadwal",
  PROCESSING: "Diproses",
  PUBLISHED: "Terbit",
  PARTIALLY_PUBLISHED: "Terbit sebagian",
  FAILED: "Gagal",
  CANCELLED: "Dibatalkan",
};

export const CONTENT_KIND_LABELS: Record<ContentKind, string> = {
  PAGE_POST: "Postingan Halaman",
  PROFILE_POST: "Postingan Profil",
};

export const CONTENT_TONE_LABELS: Record<ContentTone, string> = {
  CASUAL: "Santai",
  FORMAL: "Formal",
  PROMO: "Promosi",
};

export const CONTENT_STATUS_BADGE_VARIANT: Record<
  ContentStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  DRAFT: "outline",
  PENDING_APPROVAL: "secondary",
  APPROVED: "default",
  REJECTED: "destructive",
  SCHEDULED: "secondary",
  PROCESSING: "secondary",
  PUBLISHED: "default",
  PARTIALLY_PUBLISHED: "destructive",
  FAILED: "destructive",
  CANCELLED: "outline",
};

export const newContentFormSchema = z.object({
  kind: contentKindSchema,
  title: z
    .string()
    .trim()
    .min(1, "Judul wajib diisi.")
    .max(MAX_TITLE_LENGTH, `Judul maksimal ${MAX_TITLE_LENGTH} karakter.`),
  brief: z
    .string()
    .trim()
    .max(MAX_BRIEF_LENGTH, `Brief maksimal ${MAX_BRIEF_LENGTH} karakter.`),
  tone: contentToneSchema,
  caption: z
    .string()
    .trim()
    .max(MAX_CAPTION_LENGTH, `Caption maksimal ${MAX_CAPTION_LENGTH} karakter.`),
});

export type NewContentFormValues = z.infer<typeof newContentFormSchema>;

export const DEFAULT_NEW_CONTENT_VALUES: NewContentFormValues = {
  kind: "PAGE_POST",
  title: "",
  brief: "",
  tone: "CASUAL",
  caption: "",
};

export type ClientMediaValidation =
  | { ok: true; kind: MediaKind }
  | { ok: false; message: string };

export function validateMediaFile(file: {
  name: string;
  type: string;
  size: number;
}): ClientMediaValidation {
  const kind: MediaKind | null = file.type.startsWith("image/")
    ? "IMAGE"
    : file.type.startsWith("video/")
      ? "VIDEO"
      : null;
  if (!kind) return { ok: false, message: "Tipe file tidak didukung." };

  const limits = MEDIA_LIMITS[kind];
  if (!(limits.mimeTypes as readonly string[]).includes(file.type)) {
    return { ok: false, message: "Tipe file tidak didukung." };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, message: "Ukuran file tidak valid." };
  }
  if (file.size > limits.maxBytes) {
    return {
      ok: false,
      message: `Ukuran melebihi batas ${Math.round(limits.maxBytes / (1024 * 1024))} MB.`,
    };
  }
  return { ok: true, kind };
}

export interface AiCaptionVariation {
  caption: string;
  hashtags: string[];
}

export function captionFromAiVariation(variation: AiCaptionVariation): string {
  const caption = variation.caption.trim();
  const hashtags = variation.hashtags
    .map((hashtag) => hashtag.trim())
    .filter(Boolean)
    .map((hashtag) => (hashtag.startsWith("#") ? hashtag : `#${hashtag}`));
  return hashtags.length > 0 ? `${caption}\n\n${hashtags.join(" ")}` : caption;
}

export interface DraftPayload {
  kind: ContentKind;
  title: string;
  brief: string;
  tone: ContentTone;
  caption: string;
  mediaIds: string[];
}

export function buildDraftPayload(
  values: NewContentFormValues,
  mediaIds: string[],
): DraftPayload {
  return {
    kind: values.kind,
    title: values.title.trim(),
    brief: values.brief.trim(),
    tone: values.tone,
    caption: values.caption.trim(),
    mediaIds,
  };
}

export function buildDraftSnapshot(payload: DraftPayload): string {
  return JSON.stringify(payload);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
