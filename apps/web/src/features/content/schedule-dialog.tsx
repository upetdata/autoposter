"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Info, Loader2, TriangleAlert } from "lucide-react";
import type { FacebookPageStatus } from "@autoposter/core";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DatePicker } from "@/components/ui/date-picker";
import { scheduleContent, updateSchedule } from "@/server/actions/schedule";
import type { ContentDetailSchedule } from "@/server/queries/content-detail";
import { isScheduleTooSoon, localDateTimeToDate, toDateTimeLocalValue } from "./schedule-utils";

export interface SchedulePageOption {
  id: string;
  name: string;
  status: FacebookPageStatus;
}

interface CommonProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  timezone: string;
}

export type ScheduleDialogProps =
  | (CommonProps & {
      mode: "create";
      contentId: string;
      pages: SchedulePageOption[];
      existingSchedules: ContentDetailSchedule[];
    })
  | (CommonProps & {
      mode: "edit";
      schedule: ContentDetailSchedule;
    });

export function ScheduleDialog(props: ScheduleDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.mode === "create" ? (
        <CreateScheduleBody
          contentId={props.contentId}
          pages={props.pages}
          existingSchedules={props.existingSchedules}
          timezone={props.timezone}
          onOpenChange={props.onOpenChange}
        />
      ) : (
        <EditScheduleBody
          schedule={props.schedule}
          timezone={props.timezone}
          onOpenChange={props.onOpenChange}
        />
      )}
    </Dialog>
  );
}

function DateWarning({
  dateValue,
  timezone,
}: {
  dateValue: string;
  timezone: string;
}) {
  if (dateValue === "") return null;
  const parsed = localDateTimeToDate(dateValue, timezone);
  if (!parsed) {
    return <p className="text-xs text-destructive">Waktu jadwal tidak valid.</p>;
  }
  if (isScheduleTooSoon(parsed)) {
    return (
      <p role="alert" className="flex items-start gap-1 text-xs text-amber-800 dark:text-amber-300">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        Jadwal minimal 10 menit dari sekarang.
      </p>
    );
  }
  return null;
}

function SubmitError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {message}
    </p>
  );
}

function CreateScheduleBody({
  contentId,
  pages,
  existingSchedules,
  timezone,
  onOpenChange,
}: {
  contentId: string;
  pages: SchedulePageOption[];
  existingSchedules: ContentDetailSchedule[];
  timezone: string;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [dateValue, setDateValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const parsedDate = dateValue === "" ? null : localDateTimeToDate(dateValue, timezone);
  const tooSoon = parsedDate ? isScheduleTooSoon(parsedDate) : false;

  const reusablePages = pages.filter((page) => {
    if (!selected.includes(page.id)) return false;
    const schedule = existingSchedules.find((item) => item.pageId === page.id);
    return schedule?.status === "CANCELLED" || schedule?.status === "FAILED";
  });

  function togglePage(pageId: string) {
    setSelected((prev) => {
      if (prev.includes(pageId)) return prev.filter((id) => id !== pageId);
      if (prev.length >= 5) return prev;
      return [...prev, pageId];
    });
  }

  async function handleSubmit() {
    if (selected.length === 0) {
      setError("Pilih minimal 1 Halaman.");
      return;
    }
    if (!parsedDate) {
      setError("Waktu jadwal wajib diisi.");
      return;
    }
    if (isScheduleTooSoon(parsedDate)) {
      setError("Jadwal minimal 10 menit dari sekarang.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const result = await scheduleContent({
        contentId,
        pageIds: selected,
        scheduledFor: parsedDate.toISOString(),
        timezone,
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      toast.success("Jadwal publikasi dibuat.");
      onOpenChange(false);
      router.refresh();
    } catch {
      setError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Jadwalkan konten</DialogTitle>
        <DialogDescription>
          Pilih Halaman tujuan dan waktu publikasi. Maksimal 5 Halaman per jadwal.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Halaman Facebook</legend>
          {pages.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Belum ada Halaman Facebook yang terhubung ke workspace ini.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {pages.map((page) => {
                const checked = selected.includes(page.id);
                const unavailableReason =
                  page.status === "NEEDS_RECONNECT"
                    ? "Perlu reconnect"
                    : page.status === "DISABLED"
                      ? "Nonaktif"
                      : null;
                const disabled =
                  unavailableReason !== null || (!checked && selected.length >= 5);
                const inputId = `schedule-page-${page.id}`;
                return (
                  <li key={page.id}>
                    <label
                      htmlFor={inputId}
                      className={`flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm ${
                        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                      }`}
                    >
                      <input
                        id={inputId}
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => togglePage(page.id)}
                      />
                      <span className="flex-1">{page.name}</span>
                      {unavailableReason ? (
                        <span className="text-xs text-muted-foreground">{unavailableReason}</span>
                      ) : !checked && selected.length >= 5 ? (
                        <span className="text-xs text-muted-foreground">Maks. 5</span>
                      ) : null}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          {selected.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              {selected.length} dari 5 Halaman dipilih.
            </p>
          ) : null}
          {reusablePages.length > 0 ? (
            <p className="flex items-start gap-1 rounded-md border border-border bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
              <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              Jadwal sebelumnya berstatus dibatalkan/gagal akan diaktifkan kembali untuk:{" "}
              {reusablePages.map((page) => page.name).join(", ")}.
            </p>
          ) : null}
        </fieldset>

        <div className="space-y-1.5">
          <label htmlFor="schedule-datetime" className="text-sm font-medium">
            Waktu publikasi
          </label>
          <DatePicker
            id="schedule-datetime"
            value={dateValue}
            onChange={(event) => setDateValue(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Zona waktu workspace: {timezone}. Waktu yang dipilih ditafsirkan dalam zona ini.
          </p>
          <DateWarning dateValue={dateValue} timezone={timezone} />
        </div>

        <SubmitError message={error} />
      </div>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => onOpenChange(false)}
          disabled={submitting}
        >
          Batal
        </Button>
        <Button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={submitting || selected.length === 0 || !parsedDate || tooSoon}
        >
          {submitting ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
          Jadwalkan
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function EditScheduleBody({
  schedule,
  timezone,
  onOpenChange,
}: {
  schedule: ContentDetailSchedule;
  timezone: string;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [dateValue, setDateValue] = useState(toDateTimeLocalValue(schedule.scheduledFor, timezone));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const parsedDate = dateValue === "" ? null : localDateTimeToDate(dateValue, timezone);
  const tooSoon = parsedDate ? isScheduleTooSoon(parsedDate) : false;

  async function handleSubmit() {
    if (!parsedDate) {
      setError("Waktu jadwal wajib diisi.");
      return;
    }
    if (isScheduleTooSoon(parsedDate)) {
      setError("Jadwal minimal 10 menit dari sekarang.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const result = await updateSchedule({
        scheduleId: schedule.id,
        scheduledFor: parsedDate.toISOString(),
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      toast.success("Jadwal diperbarui.");
      onOpenChange(false);
      router.refresh();
    } catch {
      setError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Ubah waktu jadwal</DialogTitle>
        <DialogDescription>Jadwal untuk Halaman {schedule.pageName}.</DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5">
        <label htmlFor="edit-schedule-datetime" className="text-sm font-medium">
          Waktu publikasi
        </label>
        <DatePicker
          id="edit-schedule-datetime"
          value={dateValue}
          onChange={(event) => setDateValue(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Zona waktu workspace: {timezone}. Waktu yang dipilih ditafsirkan dalam zona ini.
        </p>
        <DateWarning dateValue={dateValue} timezone={timezone} />
      </div>
      <SubmitError message={error} />
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => onOpenChange(false)}
          disabled={submitting}
        >
          Batal
        </Button>
        <Button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={submitting || !parsedDate || tooSoon}
        >
          {submitting ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
          Simpan waktu
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
