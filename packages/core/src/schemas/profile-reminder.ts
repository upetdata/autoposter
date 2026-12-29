import { z } from "zod";
import { isoDateTimeSchema, uuidSchema } from "./common";
import { reminderChannelSchema } from "./enums";

export const scheduleProfileReminderSchema = z.object({
  contentId: uuidSchema,
  remindAt: isoDateTimeSchema,
  channel: reminderChannelSchema,
});

export const markProfilePostedSchema = z.object({
  contentId: uuidSchema,
});

export const cancelProfileReminderSchema = z.object({
  contentId: uuidSchema,
});

export type ScheduleProfileReminderInput = z.input<typeof scheduleProfileReminderSchema>;
export type MarkProfilePostedInput = z.input<typeof markProfilePostedSchema>;
export type CancelProfileReminderInput = z.input<typeof cancelProfileReminderSchema>;
