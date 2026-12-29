import { describe, expect, it } from "vitest";
import type { CalendarItem, CalendarResult } from "@/server/queries/calendar";
import {
  CALENDAR_POLL_INTERVAL_MS,
  addDaysKey,
  addMonthsKey,
  buildMonthGrid,
  defaultCalendarView,
  filterItemsByType,
  formatDateKeyInTimeZone,
  getCalendarRange,
  getCalendarRefetchInterval,
  groupItemsByDateKey,
  startOfWeekKey,
} from "./calendar-utils";

function scheduleItem(overrides: Partial<CalendarItem> = {}): CalendarItem {
  return {
    type: "PAGE_SCHEDULE",
    id: "schedule-1",
    contentId: "content-1",
    contentTitle: "Konten",
    contentStatus: "SCHEDULED",
    pageId: "page-1",
    pageName: "Halaman",
    scheduledFor: "2026-12-28T10:00:00.000Z",
    status: "SCHEDULED",
    uncertain: false,
    ...overrides,
  };
}

function calendarResult(items: CalendarItem[]): CalendarResult {
  return {
    timezone: "Asia/Jakarta",
    from: "2026-12-27T17:00:00.000Z",
    to: "2026-12-28T16:59:59.999Z",
    items,
  };
}

describe("calendar-utils T-52", () => {
  it("menempatkan event 23:30 UTC pada tanggal yang benar di Asia/Jakarta", () => {
    expect(formatDateKeyInTimeZone("2026-12-28T23:30:00.000Z", "Asia/Jakarta")).toBe(
      "2026-12-29",
    );
    expect(formatDateKeyInTimeZone("2026-12-28T23:30:00.000Z", "UTC")).toBe("2026-12-28");

    const item = scheduleItem({ scheduledFor: "2026-12-28T23:30:00.000Z" });
    const groups = groupItemsByDateKey([item], "Asia/Jakarta");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.dateKey).toBe("2026-12-29");
    expect(groups[0]?.items[0]?.id).toBe("schedule-1");
  });

  it("membentuk grid bulan dan rentang tampilan maksimal 42 hari", () => {
    const grid = buildMonthGrid("2026-12-01");
    expect(grid[0]).toBe("2026-11-30");
    expect(grid[grid.length - 1]).toBe("2027-01-03");
    expect(grid).toHaveLength(35);

    const monthRange = getCalendarRange("month", "2026-12-15");
    expect(monthRange.startKey).toBe("2026-11-30");
    expect(monthRange.endKey).toBe("2027-01-03");
    expect(monthRange.from).toBe("2026-11-30T00:00:00");
    expect(monthRange.to).toBe("2027-01-03T23:59:59.999");
    expect(monthRange.days.length).toBeLessThanOrEqual(42);

    const weekRange = getCalendarRange("week", "2026-12-31");
    expect(weekRange.startKey).toBe("2026-12-28");
    expect(weekRange.endKey).toBe("2027-01-03");
    expect(weekRange.days).toHaveLength(7);

    expect(startOfWeekKey("2026-12-28")).toBe("2026-12-28");
    expect(addDaysKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(addMonthsKey("2026-12-15", 1)).toBe("2027-01-01");
    expect(addMonthsKey("2026-12-15", -1)).toBe("2026-11-01");
  });

  it("memfilter jenis event dan menghitung polling hanya untuk PROCESSING", () => {
    const schedule = scheduleItem();
    const reminder: CalendarItem = {
      type: "PROFILE_REMINDER",
      id: "reminder-1",
      contentId: "content-2",
      contentTitle: "Profil",
      contentStatus: "SCHEDULED",
      remindAt: "2026-12-28T09:00:00.000Z",
      status: "SCHEDULED",
    };
    const items = [schedule, reminder];
    expect(filterItemsByType(items, "ALL")).toHaveLength(2);
    expect(filterItemsByType(items, "PAGE_SCHEDULE")).toEqual([schedule]);
    expect(filterItemsByType(items, "PROFILE_REMINDER")).toEqual([reminder]);

    expect(getCalendarRefetchInterval(calendarResult(items), "visible")).toBe(false);
    expect(
      getCalendarRefetchInterval(
        calendarResult([scheduleItem({ status: "PROCESSING" })]),
        "hidden",
      ),
    ).toBe(false);
    expect(
      getCalendarRefetchInterval(
        calendarResult([scheduleItem({ status: "PROCESSING" })]),
        "visible",
      ),
    ).toBe(CALENDAR_POLL_INTERVAL_MS);

    expect(defaultCalendarView(true)).toBe("list");
    expect(defaultCalendarView(false)).toBe("month");
  });
});
