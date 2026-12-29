"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  RotateCw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { CalendarItem, CalendarResult } from "@/server/queries/calendar";
import { CalendarEventDetail } from "./calendar-event-detail";
import { CalendarSkeleton } from "./calendar-skeleton";
import {
  CALENDAR_POLL_INTERVAL_MS,
  CALENDAR_STALE_TIME_MS,
  addDaysKey,
  addMonthsKey,
  calendarEventTypeLabel,
  calendarStatusClass,
  calendarStatusLabel,
  defaultCalendarView,
  eventDateKey,
  eventTimestamp,
  filterItemsByType,
  formatDateKeyHeading,
  formatDayNumber,
  formatEventTime,
  formatDateKeyInTimeZone,
  formatMonthLabel,
  formatWeekLabel,
  getCalendarRange,
  getCalendarRefetchInterval,
  groupItemsByDateKey,
  weekdayLabels,
  type CalendarEventKindFilter,
  type CalendarViewMode,
} from "./calendar-utils";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const CARD_CLASS = "rounded-xl border border-border bg-card p-4 sm:p-5";

const VIEW_OPTIONS: Array<{ value: CalendarViewMode; label: string }> = [
  { value: "month", label: "Bulan" },
  { value: "week", label: "Minggu" },
  { value: "list", label: "Daftar" },
];

const STATUS_FILTER_OPTIONS = [
  { value: "SCHEDULED", label: "Terjadwal" },
  { value: "HELD", label: "Ditahan" },
  { value: "PROCESSING", label: "Diproses" },
  { value: "PUBLISHED", label: "Terbit" },
  { value: "FAILED", label: "Gagal" },
  { value: "CANCELLED", label: "Dibatalkan" },
];

const EVENT_KIND_OPTIONS: Array<{ value: CalendarEventKindFilter; label: string }> = [
  { value: "ALL", label: "Semua jenis event" },
  { value: "PAGE_SCHEDULE", label: "Jadwal Halaman" },
  { value: "PROFILE_REMINDER", label: "Pengingat Profil" },
];

export interface CalendarFilterPage {
  id: string;
  name: string;
}

export interface CalendarViewProps {
  timezone: string;
  pages: CalendarFilterPage[];
  canCreate: boolean;
}

async function fetchCalendarResult(
  params: URLSearchParams,
  signal: AbortSignal,
): Promise<CalendarResult> {
  const response = await fetch(`/api/calendar?${params.toString()}`, {
    signal,
    cache: "no-store",
  });
  const body = (await response.json().catch(() => null)) as
    | (CalendarResult & { error?: { message?: string } })
    | null;
  if (!response.ok) {
    throw new Error(body?.error?.message ?? "Gagal memuat kalender.");
  }
  if (!body || !Array.isArray(body.items)) {
    throw new Error("Respons kalender tidak valid.");
  }
  return body;
}

function PageHeader({ canCreate }: { canCreate: boolean }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Kalender</h1>
        <p className="text-sm text-muted-foreground">
          Jadwal publikasi Halaman dan pengingat konten profil dalam satu tampilan.
        </p>
      </div>
      {canCreate ? (
        <Button asChild>
          <Link href="/content/new">
            <Plus aria-hidden="true" className="size-4" />
            Buat konten
          </Link>
        </Button>
      ) : null}
    </header>
  );
}

function EmptyState({ canCreate }: { canCreate: boolean }) {
  return (
    <div className={`${CARD_CLASS} flex flex-col items-center gap-3 py-12 text-center`}>
      <CalendarDays aria-hidden="true" className="size-8 text-muted-foreground" />
      <div className="space-y-1">
        <p className="text-base font-medium">Belum ada event pada periode ini.</p>
        <p className="text-sm text-muted-foreground">
          Jadwalkan konten Halaman atau pengingat profil untuk melihatnya di kalender.
        </p>
      </div>
      {canCreate ? (
        <Button asChild>
          <Link href="/content/new">Buat konten</Link>
        </Button>
      ) : null}
    </div>
  );
}

function MonthView({
  days,
  anchorKey,
  todayKey,
  byDate,
  timezone,
  onSelect,
}: {
  days: string[];
  anchorKey: string;
  todayKey: string;
  byDate: Map<string, CalendarItem[]>;
  timezone: string;
  onSelect: (item: CalendarItem) => void;
}) {
  const anchorMonth = anchorKey.slice(0, 7);
  return (
    <div className={cn(CARD_CLASS, "overflow-hidden p-0")}>
      <div className="overflow-x-auto">
        <div className="min-w-[720px]">
          <div className="grid grid-cols-7 bg-muted/50 text-center text-xs font-medium text-muted-foreground">
            {weekdayLabels().map((label) => (
              <div key={label} className="border-b border-border px-2 py-2">
                {label}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-px bg-border">
            {days.map((day) => {
              const inMonth = day.slice(0, 7) === anchorMonth;
              const isToday = day === todayKey;
              const dayItems = byDate.get(day) ?? [];
              return (
                <div
                  key={day}
                  className={cn(
                    "min-h-28 bg-card p-2 align-top",
                    !inMonth && "bg-muted/30",
                  )}
                >
                  <div className="mb-1.5">
                    <span
                      className={cn(
                        "inline-flex size-6 items-center justify-center rounded-full text-xs font-medium",
                        isToday
                          ? "bg-primary text-primary-foreground"
                          : inMonth
                            ? "text-foreground"
                            : "text-muted-foreground",
                      )}
                    >
                      {formatDayNumber(day)}
                    </span>
                  </div>
                  {dayItems.length > 0 ? (
                    <ul className="max-h-24 space-y-1 overflow-y-auto pr-0.5">
                      {dayItems.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => onSelect(item)}
                            title={`${item.contentTitle} · ${calendarStatusLabel(item)}`}
                            className={cn(
                              "w-full rounded border px-1.5 py-1 text-left text-[11px] leading-tight transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              calendarStatusClass(item),
                            )}
                          >
                            <span className="font-medium">
                              {formatEventTime(eventTimestamp(item), timezone)}
                            </span>{" "}
                            <span className="break-words">{item.contentTitle}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function WeekView({
  days,
  todayKey,
  byDate,
  timezone,
  onSelect,
}: {
  days: string[];
  todayKey: string;
  byDate: Map<string, CalendarItem[]>;
  timezone: string;
  onSelect: (item: CalendarItem) => void;
}) {
  const labels = weekdayLabels();
  return (
    <div className="grid gap-3 md:grid-cols-7">
      {days.map((day, index) => {
        const isToday = day === todayKey;
        const dayItems = byDate.get(day) ?? [];
        return (
          <section
            key={day}
            className={cn(
              "flex min-w-0 flex-col rounded-xl border border-border bg-card",
              isToday && "border-primary/50",
            )}
            aria-label={`${labels[index] ?? ""} ${day}`}
          >
            <header
              className={cn(
                "flex items-center justify-between gap-1 border-b border-border px-2.5 py-2 text-xs",
                isToday ? "bg-primary/10 text-primary" : "text-muted-foreground",
              )}
            >
              <span className="font-medium">{labels[index] ?? day}</span>
              <span
                className={cn(
                  "inline-flex size-6 items-center justify-center rounded-full font-medium",
                  isToday && "bg-primary text-primary-foreground",
                )}
              >
                {formatDayNumber(day)}
              </span>
            </header>
            <div className="flex-1 p-2">
              {dayItems.length === 0 ? (
                <p className="py-2 text-center text-[11px] text-muted-foreground">
                  Tidak ada event
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {dayItems.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => onSelect(item)}
                        className={cn(
                          "w-full rounded-md border px-2 py-1.5 text-left text-xs transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          calendarStatusClass(item),
                        )}
                      >
                        <span className="block font-medium">
                          {formatEventTime(eventTimestamp(item), timezone)}
                        </span>
                        <span className="mt-0.5 block break-words">
                          {item.contentTitle}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] opacity-80">
                          {item.pageName ?? calendarEventTypeLabel(item)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ListView({
  groups,
  timezone,
  onSelect,
}: {
  groups: Array<{ dateKey: string; items: CalendarItem[] }>;
  timezone: string;
  onSelect: (item: CalendarItem) => void;
}) {
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section
          key={group.dateKey}
          className={cn(CARD_CLASS, "p-0")}
          aria-label={formatDateKeyHeading(group.dateKey)}
        >
          <h3 className="border-b border-border px-4 py-2.5 text-sm font-semibold">
            {formatDateKeyHeading(group.dateKey)}
          </h3>
          <ul className="divide-y divide-border">
            {group.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onSelect(item)}
                  className="flex w-full flex-col gap-2 px-4 py-3 text-left transition hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="truncate text-sm font-medium">{item.contentTitle}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {calendarEventTypeLabel(item)}
                      {item.pageName ? ` · ${item.pageName}` : ""}
                    </p>
                    {item.uncertain ? (
                      <p className="text-xs text-amber-700 dark:text-amber-300">
                        Status publikasi belum pasti
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {formatEventTime(eventTimestamp(item), timezone)}
                    </span>
                    <Badge variant="outline" className={calendarStatusClass(item)}>
                      {calendarStatusLabel(item)}
                    </Badge>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function CalendarView({ timezone, pages, canCreate }: CalendarViewProps) {
  const todayKey = useMemo(
    () => formatDateKeyInTimeZone(new Date().toISOString(), timezone),
    [timezone],
  );
  const [view, setView] = useState<CalendarViewMode>(() =>
    defaultCalendarView(
      typeof window !== "undefined" &&
        window.matchMedia("(max-width: 767px)").matches,
    ),
  );
  const [anchorKey, setAnchorKey] = useState(todayKey);
  const [pageId, setPageId] = useState("");
  const [status, setStatus] = useState("");
  const [eventKind, setEventKind] = useState<CalendarEventKindFilter>("ALL");
  const [selected, setSelected] = useState<CalendarItem | null>(null);

  const range = useMemo(() => getCalendarRange(view, anchorKey), [view, anchorKey]);

  const params = useMemo(() => {
    const search = new URLSearchParams({ from: range.from, to: range.to });
    if (pageId) search.set("pageId", pageId);
    if (status) search.set("status", status);
    return search;
  }, [range.from, range.to, pageId, status]);

  const query = useQuery({
    queryKey: ["calendar", range.from, range.to, pageId, status],
    queryFn: ({ signal }) => fetchCalendarResult(params, signal),
    staleTime: CALENDAR_STALE_TIME_MS,
    refetchInterval: (queryState) =>
      getCalendarRefetchInterval(
        queryState.state.data,
        typeof document !== "undefined" && document.visibilityState === "visible"
          ? "visible"
          : "hidden",
      ),
    refetchIntervalInBackground: false,
  });

  const items = useMemo(
    () => filterItemsByType(query.data?.items ?? [], eventKind),
    [query.data?.items, eventKind],
  );

  const byDate = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const item of items) {
      const key = eventDateKey(item, timezone);
      if (!key) continue;
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return map;
  }, [items, timezone]);

  const groups = useMemo(() => groupItemsByDateKey(items, timezone), [items, timezone]);

  function goPrevious() {
    setAnchorKey((current) =>
      view === "week" ? addDaysKey(current, -7) : addMonthsKey(current, -1),
    );
  }

  function goNext() {
    setAnchorKey((current) =>
      view === "week" ? addDaysKey(current, 7) : addMonthsKey(current, 1),
    );
  }

  function resetFilters() {
    setPageId("");
    setStatus("");
    setEventKind("ALL");
  }

  const periodLabel =
    view === "week"
      ? formatWeekLabel(range.startKey, range.endKey)
      : formatMonthLabel(anchorKey);
  const hasFilters = Boolean(pageId || status || eventKind !== "ALL");

  if (query.isPending) {
    return <CalendarSkeleton />;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader canCreate={canCreate} />

      {query.isError ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-4 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between"
        >
          <p>
            {query.error instanceof Error
              ? query.error.message
              : "Gagal memuat kalender."}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
            <RotateCw aria-hidden="true" className="size-3.5" />
            Coba lagi
          </Button>
        </div>
      ) : (
        <>
          <section className={cn(CARD_CLASS, "space-y-4")} aria-label="Navigasi dan filter kalender">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                className="flex flex-wrap items-center gap-1"
                role="group"
                aria-label="Tampilan kalender"
              >
                {VIEW_OPTIONS.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    size="sm"
                    variant={view === option.value ? "default" : "outline"}
                    aria-pressed={view === option.value}
                    onClick={() => setView(option.value)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={goPrevious}
                  aria-label="Sebelumnya"
                >
                  <ChevronLeft aria-hidden="true" className="size-4" />
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setAnchorKey(todayKey)}>
                  Hari ini
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={goNext}
                  aria-label="Berikutnya"
                >
                  <ChevronRight aria-hidden="true" className="size-4" />
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div className="space-y-0.5">
                <h2 className="text-lg font-semibold">{periodLabel}</h2>
                <p className="text-xs text-muted-foreground">Zona waktu: {timezone}</p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="grid flex-1 gap-3 sm:grid-cols-3">
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-muted-foreground">Halaman</span>
                    <select
                      className={SELECT_CLASS}
                      value={pageId}
                      onChange={(event) => setPageId(event.target.value)}
                    >
                      <option value="">Semua Halaman</option>
                      {pages.map((page) => (
                        <option key={page.id} value={page.id}>
                          {page.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-muted-foreground">Status</span>
                    <select
                      className={SELECT_CLASS}
                      value={status}
                      onChange={(event) => setStatus(event.target.value)}
                    >
                      <option value="">Semua status</option>
                      {STATUS_FILTER_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-muted-foreground">Jenis event</span>
                    <select
                      className={SELECT_CLASS}
                      value={eventKind}
                      onChange={(event) =>
                        setEventKind(event.target.value as CalendarEventKindFilter)
                      }
                    >
                      {EVENT_KIND_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {hasFilters ? (
                  <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
                    Reset filter
                  </Button>
                ) : null}
              </div>
            </div>
          </section>

          {view === "month" ? (
            <MonthView
              days={range.days}
              anchorKey={anchorKey}
              todayKey={todayKey}
              byDate={byDate}
              timezone={timezone}
              onSelect={setSelected}
            />
          ) : view === "week" ? (
            <WeekView
              days={range.days}
              todayKey={todayKey}
              byDate={byDate}
              timezone={timezone}
              onSelect={setSelected}
            />
          ) : items.length === 0 ? (
            <EmptyState canCreate={canCreate} />
          ) : (
            <ListView groups={groups} timezone={timezone} onSelect={setSelected} />
          )}

          {view !== "list" && items.length === 0 ? <EmptyState canCreate={canCreate} /> : null}

          <p className="text-xs text-muted-foreground">
            Kalender memperbarui data otomatis setiap {CALENDAR_POLL_INTERVAL_MS / 1000} detik
            hanya saat ada publikasi berstatus Diproses dan tab sedang aktif.
          </p>
        </>
      )}

      <CalendarEventDetail
        item={selected}
        timezone={timezone}
        onClose={() => setSelected(null)}
      />
    </div>
  );
}
