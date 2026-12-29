import { z } from "zod";
import { MAX_PAGES_PER_SCHEDULE } from "../constants";
import { ianaTimezoneSchema, isoDateTimeSchema, uuidSchema } from "./common";

export const scheduleContentSchema = z.object({
  contentId: uuidSchema,
  pageIds: z
    .array(uuidSchema)
    .min(1, "Pilih minimal 1 Halaman.")
    .max(
      MAX_PAGES_PER_SCHEDULE,
      `Satu konten maksimal dijadwalkan ke ${MAX_PAGES_PER_SCHEDULE} Halaman.`,
    )
    .refine((ids) => new Set(ids).size === ids.length, "Halaman tidak boleh duplikat."),
  scheduledFor: isoDateTimeSchema,
  timezone: ianaTimezoneSchema.optional(),
});

export const updateScheduleSchema = z.object({
  scheduleId: uuidSchema,
  scheduledFor: isoDateTimeSchema,
});

export const cancelScheduleSchema = z.object({
  scheduleId: uuidSchema,
});

export const retryScheduleSchema = z.object({
  scheduleId: uuidSchema,
  confirmUncertain: z.boolean().optional(),
});

export type ScheduleContentInput = z.input<typeof scheduleContentSchema>;
export type UpdateScheduleInput = z.input<typeof updateScheduleSchema>;
export type CancelScheduleInput = z.input<typeof cancelScheduleSchema>;
export type RetryScheduleInput = z.input<typeof retryScheduleSchema>;
