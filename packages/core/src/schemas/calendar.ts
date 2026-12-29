import { z } from "zod";
import { CALENDAR_MAX_RANGE_DAYS } from "../constants";
import { AppError } from "../errors";
import { isValidTimeZone } from "../schedule-policy";
import { uuidSchema } from "./common";
import { pageScheduleStatusSchema } from "./enums";

const ISO_CALENDAR_DATETIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/;
const ISO_DATETIME_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const NAIVE_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;

export const calendarQuerySchema = z.object({
  from: z
    .string()
    .regex(ISO_CALENDAR_DATETIME, "Format waktu ISO 8601 tidak valid."),
  to: z.string().regex(ISO_CALENDAR_DATETIME, "Format waktu ISO 8601 tidak valid."),
  pageId: uuidSchema.optional(),
  status: pageScheduleStatusSchema.optional(),
});

export type CalendarQuery = z.infer<typeof calendarQuerySchema>;

function zoneParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const map: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  return {
    year: Number(map.year ?? "1970"),
    month: Number(map.month ?? "01"),
    day: Number(map.day ?? "01"),
    hour: Number(map.hour ?? "00"),
    minute: Number(map.minute ?? "00"),
    second: Number(map.second ?? "00"),
  };
}

/**
 * Tafsirkan waktu ISO 8601. Bila tanpa offset, waktu dianggap waktu lokal
 * pada zona waktu workspace lalu dikonversi ke UTC.
 */
export function parseCalendarDateTime(value: string, timeZone: string): Date | null {
  if (!isValidTimeZone(timeZone)) return null;
  if (!ISO_CALENDAR_DATETIME.test(value)) return null;

  if (ISO_DATETIME_WITH_OFFSET.test(value)) {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : new Date(ms);
  }

  const match = NAIVE_DATETIME.exec(value);
  if (!match) return null;
  const [, rawYear, rawMonth, rawDay, rawHour, rawMinute, rawSecond, rawMs] = match;
  const year = Number(rawYear);
  const month = Number(rawMonth);
  const day = Number(rawDay);
  const hour = Number(rawHour);
  const minute = Number(rawMinute);
  const second = rawSecond === undefined ? 0 : Number(rawSecond);
  const ms = rawMs === undefined ? 0 : Number(rawMs.padEnd(3, "0"));
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const check = new Date(wallAsUtc);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    return null;
  }

  let result = new Date(wallAsUtc);
  for (let i = 0; i < 2; i += 1) {
    const parts = zoneParts(result, timeZone);
    const zoneAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const wholeSecondMs = Math.floor(result.getTime() / 1000) * 1000;
    const offset = zoneAsUtc - wholeSecondMs;
    result = new Date(wallAsUtc - offset);
  }
  return result;
}

export function resolveCalendarRange(
  input: { from: string; to: string },
  timeZone: string,
): { from: Date; to: Date } {
  const from = parseCalendarDateTime(input.from, timeZone);
  const to = parseCalendarDateTime(input.to, timeZone);
  if (!from || !to) {
    throw new AppError("VALIDATION_ERROR", {
      message: "Format waktu ISO 8601 tidak valid.",
    });
  }
  if (to.getTime() <= from.getTime()) {
    throw new AppError("INVALID_TIME_RANGE");
  }
  if (to.getTime() - from.getTime() > CALENDAR_MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
    throw new AppError("CALENDAR_RANGE_TOO_LARGE");
  }
  return { from, to };
}
