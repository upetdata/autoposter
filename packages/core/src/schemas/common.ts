import { z } from "zod";
import {
  CALENDAR_MAX_RANGE_DAYS,
  CURSOR_PAGE_SIZE_DEFAULT,
  CURSOR_PAGE_SIZE_MAX,
  DEFAULT_TIMEZONE,
} from "../constants";
import { isValidTimeZone } from "../schedule-policy";

export const uuidSchema = z.uuid("ID harus berupa UUID yang valid");

export const ianaTimezoneSchema = z
  .string()
  .refine((value) => isValidTimeZone(value), "Zona waktu IANA tidak valid")
  .default(DEFAULT_TIMEZONE);

const ISO_DATETIME_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Datetime ISO 8601 yang WAJIB menyertakan offset (`Z` atau `±HH:MM`). */
export const isoDateTimeSchema = z
  .string()
  .regex(ISO_DATETIME_WITH_OFFSET, "Format waktu ISO 8601 dengan offset zona waktu wajib diisi")
  .refine((value) => !Number.isNaN(Date.parse(value)), "Waktu tidak valid");

export const cursorPaginationSchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(CURSOR_PAGE_SIZE_MAX, `Maksimal ${CURSOR_PAGE_SIZE_MAX} item per halaman`)
    .default(CURSOR_PAGE_SIZE_DEFAULT),
});

export const calendarRangeSchema = z
  .object({
    from: isoDateTimeSchema,
    to: isoDateTimeSchema,
  })
  .superRefine((value, ctx) => {
    const from = Date.parse(value.from);
    const to = Date.parse(value.to);
    if (to <= from) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "Waktu selesai harus setelah waktu mulai",
      });
      return;
    }
    const maxMs = CALENDAR_MAX_RANGE_DAYS * 24 * 60 * 60 * 1000;
    if (to - from > maxMs) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: `Rentang kalender maksimal ${CALENDAR_MAX_RANGE_DAYS} hari`,
      });
    }
  });

export const idParamSchema = z.object({ id: uuidSchema });
export const tokenParamSchema = z.object({ token: z.string().min(16).max(256) });

export type CursorPagination = z.infer<typeof cursorPaginationSchema>;
export type CalendarRange = z.infer<typeof calendarRangeSchema>;
