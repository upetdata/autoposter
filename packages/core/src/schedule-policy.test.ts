import { describe, expect, it } from "vitest";
import {
  CALENDAR_MAX_RANGE_DAYS,
  CURSOR_PAGE_SIZE_DEFAULT,
  CURSOR_PAGE_SIZE_MAX,
  DEFAULT_TIMEZONE,
  MAX_ACTIVE_META_ACCOUNTS,
  MAX_ACTIVE_PAGES,
  MAX_DAILY_AI_GENERATIONS,
  MAX_PAGES_PER_SCHEDULE,
  MAX_WORKSPACE_SEATS,
  RETRY_BACKOFF_MINUTES,
} from "./constants";
import {
  assertProfileReminderTime,
  assertScheduleTime,
  computeRetryDelayMs,
  evaluateScheduleTime,
  hasAiQuota,
  hasMetaAccountQuota,
  hasPageQuota,
  hasValidPageSelectionCount,
  hasWorkspaceSeat,
  isProcessingStale,
  isWithinReconnectTolerance,
  localDateInTimeZone,
  localHourInTimeZone,
  remainingAiQuota,
} from "./schedule-policy";
import {
  calendarRangeSchema,
  contentKindSchema,
  contentToneSchema,
  cursorPaginationSchema,
  ianaTimezoneSchema,
  isoDateTimeSchema,
  uuidSchema,
  workspaceRoleSchema,
} from "./schemas";

const MINUTE = 60_000;
const now = new Date("2026-12-28T10:00:00.000Z");

describe("validasi waktu jadwal", () => {
  it("menolak now+9 menit dan menerima now+10 menit", () => {
    expect(evaluateScheduleTime(new Date(now.getTime() + 9 * MINUTE), now).ok).toBe(false);
    expect(evaluateScheduleTime(new Date(now.getTime() + 10 * MINUTE), now).ok).toBe(true);
    expect(() => assertScheduleTime(new Date(now.getTime() + 9 * MINUTE), now)).toThrow(
      /Jadwal minimal 10 menit/,
    );
    expect(() => assertScheduleTime(new Date(now.getTime() + 10 * MINUTE), now)).not.toThrow();
  });

  it("validasi pengingat profil minimal 1 menit", () => {
    expect(() => assertProfileReminderTime(new Date(now.getTime() + 59_000), now)).toThrow(
      /Pengingat minimal 1 menit/,
    );
    expect(() => assertProfileReminderTime(new Date(now.getTime() + MINUTE), now)).not.toThrow();
  });
});

describe("toleransi reconnect & processing stale", () => {
  it("dalam 60 menit masih toleransi, lebih dari itu tidak", () => {
    const scheduled = new Date(now.getTime() - 30 * MINUTE);
    expect(isWithinReconnectTolerance(scheduled, now)).toBe(true);
    expect(isWithinReconnectTolerance(new Date(now.getTime() - 60 * MINUTE), now)).toBe(true);
    expect(isWithinReconnectTolerance(new Date(now.getTime() - 61 * MINUTE), now)).toBe(false);
  });

  it("PROCESSING > 5 menit dianggap macet", () => {
    expect(isProcessingStale(new Date(now.getTime() - 4 * MINUTE), now)).toBe(false);
    expect(isProcessingStale(new Date(now.getTime() - 6 * MINUTE), now)).toBe(true);
  });
});

describe("retry policy", () => {
  it("backoff 1, 5, 15 menit lalu null setelah 3 retry", () => {
    expect(RETRY_BACKOFF_MINUTES).toEqual([1, 5, 15]);
    expect(computeRetryDelayMs(1)).toBe(1 * MINUTE);
    expect(computeRetryDelayMs(2)).toBe(5 * MINUTE);
    expect(computeRetryDelayMs(3)).toBe(15 * MINUTE);
    expect(computeRetryDelayMs(4)).toBeNull();
  });

  it("Retry-After Meta dihormati bila lebih besar", () => {
    expect(computeRetryDelayMs(1, 180)).toBe(180_000);
    expect(computeRetryDelayMs(2, 30)).toBe(5 * MINUTE);
    expect(computeRetryDelayMs(1, null)).toBe(1 * MINUTE);
  });
});

describe("kuota", () => {
  it("kuota AI 30/hari", () => {
    expect(MAX_DAILY_AI_GENERATIONS).toBe(30);
    expect(remainingAiQuota(29)).toBe(1);
    expect(hasAiQuota(29)).toBe(true);
    expect(hasAiQuota(30)).toBe(false);
    expect(remainingAiQuota(40)).toBe(0);
  });

  it("kursi workspace menghitung anggota + undangan pending", () => {
    expect(MAX_WORKSPACE_SEATS).toBe(5);
    expect(hasWorkspaceSeat(3, 1)).toBe(true);
    expect(hasWorkspaceSeat(3, 2)).toBe(false);
  });

  it("kuota akun Meta, Halaman & Halaman per jadwal", () => {
    expect(MAX_ACTIVE_META_ACCOUNTS).toBe(3);
    expect(hasMetaAccountQuota(2)).toBe(true);
    expect(hasMetaAccountQuota(3)).toBe(false);
    expect(MAX_ACTIVE_PAGES).toBe(5);
    expect(hasPageQuota(3, 2)).toBe(true);
    expect(hasPageQuota(4, 2)).toBe(false);
    expect(MAX_PAGES_PER_SCHEDULE).toBe(5);
    expect(hasValidPageSelectionCount(0)).toBe(false);
    expect(hasValidPageSelectionCount(1)).toBe(true);
    expect(hasValidPageSelectionCount(5)).toBe(true);
    expect(hasValidPageSelectionCount(6)).toBe(false);
  });
});

describe("zona waktu lokal", () => {
  it("localDateInTimeZone mengikuti zona waktu workspace di batas hari", () => {
    const instant = new Date("2026-12-28T18:30:00.000Z"); // 01:30 WIB tanggal 29
    expect(localDateInTimeZone(instant, "Asia/Jakarta")).toBe("2026-12-29");
    expect(localDateInTimeZone(instant, "UTC")).toBe("2026-12-28");
    expect(localDateInTimeZone(instant, "America/Los_Angeles")).toBe("2026-12-28");
  });

  it("localHourInTimeZone mengembalikan jam lokal 0-23", () => {
    const instant = new Date("2026-12-28T01:00:00.000Z"); // 08:00 WIB
    expect(localHourInTimeZone(instant, "Asia/Jakarta")).toBe(8);
    expect(localHourInTimeZone(instant, "UTC")).toBe(1);
  });
});

describe("Zod schema bersama", () => {
  it("uuidSchema & enum dasar", () => {
    expect(uuidSchema.safeParse("550e8400-e29b-41d4-a716-446655440000").success).toBe(true);
    expect(uuidSchema.safeParse("bukan-uuid").success).toBe(false);
    expect(contentKindSchema.options).toEqual(["PAGE_POST", "PROFILE_POST"]);
    expect(contentToneSchema.options).toEqual(["CASUAL", "FORMAL", "PROMO"]);
    expect(workspaceRoleSchema.options).toEqual(["OWNER", "ADMIN", "EDITOR", "APPROVER"]);
  });

  it("timezone valid diterima, tidak valid ditolak, default Asia/Jakarta", () => {
    expect(ianaTimezoneSchema.parse(undefined)).toBe(DEFAULT_TIMEZONE);
    expect(ianaTimezoneSchema.safeParse("Asia/Jakarta").success).toBe(true);
    expect(ianaTimezoneSchema.safeParse("Mars/Olympus").success).toBe(false);
  });

  it("isoDateTime wajib offset", () => {
    expect(isoDateTimeSchema.safeParse("2026-12-28T10:00:00Z").success).toBe(true);
    expect(isoDateTimeSchema.safeParse("2026-12-28T17:00:00+07:00").success).toBe(true);
    expect(isoDateTimeSchema.safeParse("2026-12-28T10:00:00").success).toBe(false);
    expect(isoDateTimeSchema.safeParse("bukan-tanggal").success).toBe(false);
  });

  it("cursor pagination default 20 maks 50", () => {
    expect(CURSOR_PAGE_SIZE_DEFAULT).toBe(20);
    expect(CURSOR_PAGE_SIZE_MAX).toBe(50);
    expect(cursorPaginationSchema.parse({})).toEqual({ limit: 20 });
    expect(cursorPaginationSchema.safeParse({ limit: "51" }).success).toBe(false);
    expect(cursorPaginationSchema.parse({ limit: "50", cursor: "abc" })).toEqual({
      limit: 50,
      cursor: "abc",
    });
  });

  it("rentang kalender 62 hari diterima, 63 hari ditolak", () => {
    const from = new Date("2026-12-01T00:00:00.000Z");
    const to62 = new Date(from.getTime() + CALENDAR_MAX_RANGE_DAYS * 24 * 60 * MINUTE);
    const to63 = new Date(from.getTime() + (CALENDAR_MAX_RANGE_DAYS + 1) * 24 * 60 * MINUTE);
    expect(
      calendarRangeSchema.safeParse({ from: from.toISOString(), to: to62.toISOString() }).success,
    ).toBe(true);
    expect(
      calendarRangeSchema.safeParse({ from: from.toISOString(), to: to63.toISOString() }).success,
    ).toBe(false);
    expect(
      calendarRangeSchema.safeParse({ from: from.toISOString(), to: from.toISOString() }).success,
    ).toBe(false);
  });
});
