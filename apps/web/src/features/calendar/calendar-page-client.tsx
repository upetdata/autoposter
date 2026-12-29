"use client";

import dynamic from "next/dynamic";
import type { CalendarFilterPage } from "./calendar-view";
import { CalendarSkeleton } from "./calendar-skeleton";

const CalendarView = dynamic(
  () => import("./calendar-view").then((module) => module.CalendarView),
  { ssr: false, loading: () => <CalendarSkeleton /> },
);

export function CalendarPageClient({
  timezone,
  pages,
  canCreate,
}: {
  timezone: string;
  pages: CalendarFilterPage[];
  canCreate: boolean;
}) {
  return <CalendarView timezone={timezone} pages={pages} canCreate={canCreate} />;
}
