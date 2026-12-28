import { z } from "zod";
import {
  MAX_BRIEF_LENGTH,
  MAX_CAPTION_LENGTH,
  MAX_MEDIA_PER_CONTENT,
  MAX_TITLE_LENGTH,
} from "../constants";
import { uuidSchema } from "./common";
import { contentKindSchema, contentToneSchema } from "./enums";

const uniqueMediaIdsSchema = z
  .array(uuidSchema)
  .max(MAX_MEDIA_PER_CONTENT, `Maksimal ${MAX_MEDIA_PER_CONTENT} media per konten.`)
  .refine((ids) => new Set(ids).size === ids.length, "Media tidak boleh duplikat.");

export const captionSourceSchema = z.enum(["USER", "AI"]);

export const saveContentDraftSchema = z.object({
  contentId: uuidSchema.nullable().optional(),
  kind: contentKindSchema,
  title: z
    .string()
    .trim()
    .min(1, "Judul wajib diisi.")
    .max(MAX_TITLE_LENGTH, `Judul maksimal ${MAX_TITLE_LENGTH} karakter.`),
  brief: z
    .string()
    .trim()
    .max(MAX_BRIEF_LENGTH, `Brief maksimal ${MAX_BRIEF_LENGTH} karakter.`)
    .nullable()
    .optional(),
  caption: z
    .string()
    .trim()
    .max(MAX_CAPTION_LENGTH, `Caption maksimal ${MAX_CAPTION_LENGTH} karakter.`)
    .nullable()
    .optional(),
  tone: contentToneSchema,
  mediaIds: uniqueMediaIdsSchema,
  captionSource: captionSourceSchema.optional(),
  confirmCancelSchedules: z.boolean().optional(),
});

export const saveMediaOrderSchema = z.object({
  contentId: uuidSchema,
  mediaIds: uniqueMediaIdsSchema,
});

export const deleteContentSchema = z.object({
  contentId: uuidSchema,
});

export type CaptionSource = z.infer<typeof captionSourceSchema>;
export type DeleteContentInput = z.input<typeof deleteContentSchema>;
export type SaveContentDraftInput = z.input<typeof saveContentDraftSchema>;
export type SaveMediaOrderInput = z.input<typeof saveMediaOrderSchema>;
