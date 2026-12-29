import { z } from "zod";
import { uuidSchema } from "./common";

const APPROVAL_NOTE_MAX_LENGTH = 2000;

export const submitContentForApprovalSchema = z.object({
  contentId: uuidSchema,
});

export const approveContentSchema = z.object({
  contentId: uuidSchema,
  note: z
    .string()
    .trim()
    .max(APPROVAL_NOTE_MAX_LENGTH, `Catatan maksimal ${APPROVAL_NOTE_MAX_LENGTH} karakter.`)
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null)),
});

export const rejectContentSchema = z.object({
  contentId: uuidSchema,
  note: z
    .string()
    .trim()
    .min(1, "Catatan penolakan wajib diisi.")
    .max(APPROVAL_NOTE_MAX_LENGTH, `Catatan maksimal ${APPROVAL_NOTE_MAX_LENGTH} karakter.`),
});

export type SubmitContentForApprovalInput = z.infer<typeof submitContentForApprovalSchema>;
export type ApproveContentInput = z.input<typeof approveContentSchema>;
export type RejectContentInput = z.input<typeof rejectContentSchema>;
