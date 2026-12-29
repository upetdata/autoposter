import { z } from "zod";
import { MAX_BRIEF_LENGTH, MAX_MEDIA_PER_CONTENT } from "../constants";
import { uuidSchema } from "./common";
import { contentToneSchema } from "./enums";

export const aiCaptionsApiInputSchema = z.object({
  contentId: uuidSchema,
  brief: z
    .string()
    .trim()
    .min(1, "Brief wajib diisi.")
    .max(MAX_BRIEF_LENGTH, `Brief maksimal ${MAX_BRIEF_LENGTH} karakter.`),
  tone: contentToneSchema,
  pageId: uuidSchema.nullable().optional().transform((value) => value ?? null),
  mediaIds: z
    .array(uuidSchema)
    .max(MAX_MEDIA_PER_CONTENT, `Maksimal ${MAX_MEDIA_PER_CONTENT} media per konten.`)
    .refine((ids) => new Set(ids).size === ids.length, "Media tidak boleh duplikat.")
    .optional()
    .transform((value) => value ?? []),
});

export type AiCaptionsApiInput = z.infer<typeof aiCaptionsApiInputSchema>;
