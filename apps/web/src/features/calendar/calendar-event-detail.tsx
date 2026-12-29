"use client";

import Link from "next/link";
import { ExternalLink, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { CalendarItem } from "@/server/queries/calendar";
import {
  calendarEventTypeLabel,
  calendarStatusClass,
  calendarStatusLabel,
  eventTimestamp,
  formatEventDateTime,
} from "./calendar-utils";

export function CalendarEventDetail({
  item,
  timezone,
  onClose,
}: {
  item: CalendarItem | null;
  timezone: string;
  onClose: () => void;
}) {
  if (!item) return null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item.contentTitle}</DialogTitle>
          <DialogDescription>
            {calendarEventTypeLabel(item)}
            {item.pageName ? ` · ${item.pageName}` : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
            <span className="text-muted-foreground">Status</span>
            <Badge variant="outline" className={calendarStatusClass(item)}>
              {calendarStatusLabel(item)}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
            <span className="text-muted-foreground">Waktu</span>
            <span className="text-right font-medium">
              {formatEventDateTime(eventTimestamp(item), timezone)}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">Zona waktu: {timezone}</p>
          {item.uncertain ? (
            <p className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              Status publikasi belum pasti. Periksa Halaman Facebook sebelum mencoba ulang.
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Tutup
          </Button>
          <Button asChild>
            <Link href={`/content/${item.contentId}`}>
              Lihat detail konten
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
