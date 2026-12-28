import { z } from "zod";
import { ALLOWED_MEDIA_MIME_TYPES, MEDIA_LIMITS } from "../constants";
import { uuidSchema } from "./common";
import { mediaKindSchema } from "./enums";

/**
 * Body `POST /api/uploads/presign`.
 * Validasi tipe MIME & ukuran mengikuti batas Meta pada `MEDIA_LIMITS`.
 */
export const presignUploadSchema = z
  .object({
    contentId: uuidSchema.nullable().optional().transform((value) => value ?? null),
    filename: z.string().trim().min(1, "Nama file wajib diisi.").max(255, "Nama file terlalu panjang."),
    mimeType: z.enum(ALLOWED_MEDIA_MIME_TYPES, { message: "Tipe media tidak didukung." }),
    sizeBytes: z
      .number()
      .int("Ukuran file harus berupa bilangan bulat.")
      .positive("Ukuran file harus lebih dari 0."),
    kind: mediaKindSchema,
  })
  .superRefine((value, ctx) => {
    const limits = MEDIA_LIMITS[value.kind];
    if (!(limits.mimeTypes as readonly string[]).includes(value.mimeType)) {
      ctx.addIssue({
        code: "custom",
        path: ["mimeType"],
        message: `Tipe media tidak sesuai untuk ${value.kind}.`,
      });
    }
    if (value.sizeBytes > limits.maxBytes) {
      ctx.addIssue({
        code: "custom",
        path: ["sizeBytes"],
        message: `Ukuran media melebihi batas ${limits.maxBytes} byte untuk ${value.kind}.`,
      });
    }
  });

export type PresignUploadInput = z.infer<typeof presignUploadSchema>;
