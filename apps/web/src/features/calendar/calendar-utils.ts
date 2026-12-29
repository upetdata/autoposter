import type {
  CalendarItem,
  CalendarItemType,
  CalendarResult,
} from "@/server/queries/calendar";

export const CALENDAR_POLL_INTERVAL_MS = 7_000;
export const CALENDAR_STALE_TIME_MS = 20_000;

export type CalendarViewMode = "month" | "week" | "list";
export type CalendarEventKindFilter = "ALL" | CalendarItemType;

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function parseDateKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
}

function formatUtcDateKey(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** Tanggal (YYYY-MM-DD) suatu instant pada zona waktu tertentu. */
export function formatDateKeyInTimeZone(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function addDaysKey(key: string, days: number): string {
  const date = parseDateKey(key);
  date.setUTCDate(date.getUTCDate() + days);
  return formatUtcDateKey(date);
}

export function addMonthsKey(key: string, months: number): string {
  const date = parseDateKey(key);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  return formatUtcDateKey(date);
}

export function monthAnchorKey(key: string): string {
  return `${key.slice(0, 7)}-01`;
}

/** Awal minggu (Senin) dari tanggal key. */
export function startOfWeekKey(key: string): string {
  const date = parseDateKey(key);
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  return addDaysKey(key, -mondayOffset);
}

/** Seluruh sel grid bulan (Senin–Minggu) untuk anchor bulan berjalan. */
export function buildMonthGrid(anchorKey: string): string[] {
  const firstKey = monthAnchorKey(anchorKey);
  const firstDate = parseDateKey(firstKey);
  const daysInMonth = new Date(
    Date.UTC(firstDate.getUTCFullYear(), firstDate.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const mondayOffset = (firstDate.getUTCDay() + 6) % 7;
  const totalCells = Math.ceil((mondayOffset + daysInMonth) / 7) * 7;
  const gridStart = addDaysKey(firstKey, -mondayOffset);
  return Array.from({ length: totalCells }, (_, index) => addDaysKey(gridStart, index));
}

export interface CalendarRange {
  startKey: string;
  endKey: string;
  days: string[];
  from: string;
  to: string;
}

/**
 * Rentang tampilan dalam format waktu lokal workspace (tanpa offset), agar API
 * menafsirkannya di zona waktu workspace. Rentang selalu <= 42 hari (< 62 hari).
 */
export function getCalendarRange(view: CalendarViewMode, anchorKey: string): CalendarRange {
  let days: string[];
  if (view === "week") {
    const startKey = startOfWeekKey(anchorKey);
    days = Array.from({ length: 7 }, (_, index) => addDaysKey(startKey, index));
  } else {
    days = buildMonthGrid(anchorKey);
  }
  const startKey = days[0] ?? anchorKey;
  const endKey = days[days.length - 1] ?? anchorKey;
  return {
    startKey,
    endKey,
    days,
    from: `${startKey}T00:00:00`,
    to: `${endKey}T23:59:59.999`,
  };
}

export function weekdayLabels(): string[] {
  return ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
}

export function formatMonthLabel(anchorKey: string): string {
  const date = parseDateKey(monthAnchorKey(anchorKey));
  return new Intl.DateTimeFormat("id-ID", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function formatWeekLabel(startKey: string, endKey: string): string {
  const start = parseDateKey(startKey);
  const end = parseDateKey(endKey);
  const formatter = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const yearFormatter = new Intl.DateTimeFormat("id-ID", {
    year: "numeric",
    timeZone: "UTC",
  });
  return `${formatter.format(start)} – ${formatter.format(end)} ${yearFormatter.format(end)}`;
}

export function formatDateKeyHeading(key: string): string {
  const date = parseDateKey(key);
  return new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function formatDayNumber(key: string): string {
  return String(parseDateKey(key).getUTCDate());
}

export function formatEventTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(date);
}

export function formatEventDateTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone,
  }).format(date);
}

export function eventTimestamp(item: CalendarItem): string {
  return item.scheduledFor ?? item.remindAt ?? "";
}

export function eventDateKey(item: CalendarItem, timeZone: string): string {
  return formatDateKeyInTimeZone(eventTimestamp(item), timeZone);
}

export function filterItemsByType(
  items: CalendarItem[],
  type: CalendarEventKindFilter,
): CalendarItem[] {
  if (type === "ALL") return items;
  return items.filter((item) => item.type === type);
}

export function groupItemsByDateKey(
  items: CalendarItem[],
  timeZone: string,
): Array<{ dateKey: string; items: CalendarItem[] }> {
  const groups = new Map<string, CalendarItem[]>();
  for (const item of items) {
    const key = eventDateKey(item, timeZone);
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dateKey, groupItems]) => ({
      dateKey,
      items: [...groupItems].sort((a, b) =>
        eventTimestamp(a).localeCompare(eventTimestamp(b)),
      ),
    }));
}

export function hasProcessingSchedule(data: CalendarResult | undefined): boolean {
  return Boolean(
    data?.items.some(
      (item) => item.type === "PAGE_SCHEDULE" && item.status === "PROCESSING",
    ),
  );
}

/** Polling 7 detik hanya saat ada PageSchedule PROCESSING dan tab terlihat. */
export function getCalendarRefetchInterval(
  data: CalendarResult | undefined,
  visibilityState: "visible" | "hidden",
): number | false {
  if (visibilityState !== "visible") return false;
  return hasProcessingSchedule(data) ? CALENDAR_POLL_INTERVAL_MS : false;
}

export function defaultCalendarView(isMobile: boolean): CalendarViewMode {
  return isMobile ? "list" : "month";
}

export function calendarStatusLabel(item: CalendarItem): string {
  if (item.type === "PROFILE_REMINDER") {
    const labels: Record<string, string> = {
      SCHEDULED: "Pengingat terjadwal",
      REMINDED: "Sudah diingatkan",
      POSTED: "Sudah diposting",
      CANCELLED: "Pengingat dibatalkan",
    };
    return labels[item.status] ?? item.status;
  }
  const labels: Record<string, string> = {
    SCHEDULED: "Terjadwal",
    HELD: "Ditahan",
    PROCESSING: "Diproses",
    PUBLISHED: "Terbit",
    FAILED: "Gagal",
    CANCELLED: "Dibatalkan",
  };
  return labels[item.status] ?? item.status;
}

export function calendarEventTypeLabel(item: CalendarItem): string {
  return item.type === "PAGE_SCHEDULE" ? "Jadwal Halaman" : "Pengingat Profil";
}

export function calendarStatusClass(item: CalendarItem): string {
  if (item.type === "PROFILE_REMINDER") {
    return item.status === "CANCELLED"
      ? "border-slate-300 bg-slate-50 text-slate-600"
      : "border-violet-300 bg-violet-50 text-violet-800";
  }
  switch (item.status) {
    case "SCHEDULED":
      return "border-sky-300 bg-sky-50 text-sky-800";
    case "PROCESSING":
      return "border-amber-300 bg-amber-50 text-amber-800";
    case "HELD":
      return "border-orange-300 bg-orange-50 text-orange-800";
    case "PUBLISHED":
      return "border-emerald-300 bg-emerald-50 text-emerald-800";
    case "FAILED":
      return "border-red-300 bg-red-50 text-red-800";
    case "CANCELLED":
      return "border-slate-300 bg-slate-50 text-slate-600";
    default:
      return "border-border bg-muted text-foreground";
  }
}
