import { z } from "zod";
import {
  MAX_BRIEF_LENGTH,
  MAX_CAPTION_LENGTH,
  MAX_MEDIA_PER_CONTENT,
  contentToneSchema,
} from "@autoposter/core";

const imageUrlSchema = z
  .string()
  .trim()
  .max(8192, "URL gambar terlalu panjang.")
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" || url.protocol === "http:";
    } catch {
      return false;
    }
  }, "URL gambar tidak valid.");

export const generateCaptionsInputSchema = z.object({
  brief: z
    .string()
    .trim()
    .min(1, "Brief wajib diisi.")
    .max(MAX_BRIEF_LENGTH, `Brief maksimal ${MAX_BRIEF_LENGTH} karakter.`),
  tone: contentToneSchema,
  pageName: z.string().trim().max(200).nullable().optional(),
  hashtags: z.array(z.string().trim().min(1).max(64)).max(30).optional(),
  images: z.array(imageUrlSchema).max(MAX_MEDIA_PER_CONTENT).optional(),
});

export const captionVariationSchema = z.object({
  caption: z
    .string()
    .trim()
    .min(1, "Caption tidak boleh kosong.")
    .max(MAX_CAPTION_LENGTH, `Caption maksimal ${MAX_CAPTION_LENGTH} karakter.`),
  hashtags: z.array(z.string().trim().min(1).max(64)).max(30),
});

export const captionVariationsResponseSchema = z.object({
  variations: z.array(captionVariationSchema).length(3, "Harus tepat 3 variasi caption."),
});

export type GenerateCaptionsInput = z.infer<typeof generateCaptionsInputSchema>;
export type CaptionVariation = z.infer<typeof captionVariationSchema>;
export type CaptionVariationsResponse = z.infer<typeof captionVariationsResponseSchema>;

/** JSON Schema ketat untuk structured output Responses API; jumlah tepat 3 divalidasi Zod. */
export const CAPTION_VARIATIONS_JSON_SCHEMA = {
  type: "object",
  properties: {
    variations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          caption: { type: "string" },
          hashtags: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: ["caption", "hashtags"],
        additionalProperties: false,
      },
    },
  },
  required: ["variations"],
  additionalProperties: false,
} as const;
