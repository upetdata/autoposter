"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CalendarClock,
  ExternalLink,
  Loader2,
  RotateCcw,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import type { PageScheduleStatus } from "@autoposter/core";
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
import { cancelSchedule, retrySchedule } from "@/server/actions/schedule";
import type { ContentDetailSchedule } from "@/server/queries/content-detail";
import { ScheduleDialog } from "./schedule-dialog";

const CARD_CLASS = "rounded-xl border border-border bg-card p-4 sm:p-5";

const SCHEDULE_STATUS_LABELS: Record<PageScheduleStatus, string> = {
  SCHEDULED: "Terjadwal",
  HELD: "Ditahan",
  PROCESSING: "Diproses",
  PUBLISHED: "Terbit",
  FAILED: "Gagal",
  CANCELLED: "Dibatalkan",
};

function scheduleErrorMessage(schedule: ContentDetailSchedule): string | null {
  if (schedule.status !== "FAILED" && !schedule.errorMessage && !schedule.errorCode) return null;
  if (schedule.errorMessage) return schedule.errorMessage;
  if (schedule.status === "FAILED") {
    return "Publikasi gagal. Periksa kembali koneksi Halaman atau coba lagi nanti.";
  }
  return "Terjadi kesalahan saat memproses publikasi.";
}

function RetryScheduleDialog({
  schedule,
  onClose,
}: {
  schedule: ContentDetailSchedule;
  onClose: () => void;
}) {
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const needsConfirm = schedule.uncertain;

  async function handleRetry() {
    setError(null);
    setSubmitting(true);
    try {
      const result = await retrySchedule({
        scheduleId: schedule.id,
        ...(needsConfirm ? { confirmUncertain: true } : {}),
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      toast.success("Publikasi dijadwalkan ulang.");
      onClose();
      router.refresh();
    } catch {
      setError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Coba lagi publikasi?</DialogTitle>
          <DialogDescription>
            Publikasi untuk Halaman {schedule.pageName} akan dijadwalkan ulang segera.
          </DialogDescription>
        </DialogHeader>
        {needsConfirm ? (
          <div className="space-y-2">
            <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              Periksa Halaman Facebook dulu — konten mungkin sudah terbit.
            </p>
            <label htmlFor="confirm-uncertain-retry" className="flex items-center gap-2 text-sm">
              <input
                id="confirm-uncertain-retry"
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              Saya sudah memeriksa Halaman dan tetap ingin mencoba lagi.
            </label>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Batal
          </Button>
          <Button
            type="button"
            onClick={() => void handleRetry()}
            disabled={submitting || (needsConfirm && !confirmed)}
          >
            {submitting ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
            Coba lagi
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelScheduleDialog({
  schedule,
  onClose,
}: {
  schedule: ContentDetailSchedule;
  onClose: () => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleCancel() {
    setError(null);
    setSubmitting(true);
    try {
      const result = await cancelSchedule({ scheduleId: schedule.id });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      toast.success("Jadwal dibatalkan.");
      onClose();
      router.refresh();
    } catch {
      setError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Batalkan jadwal?</DialogTitle>
          <DialogDescription>
            Jadwal publikasi untuk Halaman {schedule.pageName} pada {schedule.scheduledForLabel}{" "}
            akan dibatalkan.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Kembali
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void handleCancel()}
            disabled={submitting}
          >
            {submitting ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
            Batalkan jadwal
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ScheduleList({
  schedules,
  canSchedule,
  timezone,
}: {
  schedules: ContentDetailSchedule[];
  canSchedule: boolean;
  timezone: string;
}) {
  const [editSchedule, setEditSchedule] = useState<ContentDetailSchedule | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ContentDetailSchedule | null>(null);
  const [retryTarget, setRetryTarget] = useState<ContentDetailSchedule | null>(null);

  return (
    <section className={CARD_CLASS} aria-labelledby="content-publish-heading">
      <h2 id="content-publish-heading" className="mb-3 text-base font-semibold">
        Status publikasi per Halaman
      </h2>
      {schedules.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada jadwal publikasi.</p>
      ) : (
        <ul className="space-y-3">
          {schedules.map((schedule) => {
            const errorMessage = scheduleErrorMessage(schedule);
            const editableTime = schedule.status === "SCHEDULED" || schedule.status === "FAILED";
            const cancellable =
              schedule.status === "SCHEDULED" ||
              schedule.status === "HELD" ||
              schedule.status === "FAILED";
            const cancelDisabled =
              schedule.status === "PROCESSING" || schedule.status === "PUBLISHED";
            return (
              <li
                key={schedule.id}
                className="rounded-lg border border-border bg-background p-3 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{schedule.pageName}</span>
                  <Badge
                    variant={
                      schedule.status === "PUBLISHED"
                        ? "default"
                        : schedule.status === "FAILED"
                          ? "destructive"
                          : "secondary"
                    }
                  >
                    {SCHEDULE_STATUS_LABELS[schedule.status]}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{schedule.scheduledForLabel}</p>

                {schedule.status === "HELD" ? (
                  <p className="mt-2 flex items-start gap-1 text-xs text-amber-800 dark:text-amber-300">
                    <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                    Halaman perlu reconnect sebelum publikasi dapat dilanjutkan.
                  </p>
                ) : null}

                {schedule.status === "PUBLISHED" && schedule.permalinkUrl ? (
                  <a
                    href={schedule.permalinkUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    Lihat postingan
                    <ExternalLink aria-hidden="true" className="size-3" />
                  </a>
                ) : null}

                {schedule.uncertain ? (
                  <p className="mt-2 flex items-start gap-1 text-xs text-amber-800 dark:text-amber-300">
                    <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                    Periksa Halaman Facebook dulu — konten mungkin sudah terbit.
                  </p>
                ) : null}

                {errorMessage ? (
                  <p className="mt-2 text-xs text-destructive">
                    {errorMessage}
                    {schedule.errorCode ? (
                      <span className="ml-1 font-mono text-[11px] opacity-80">
                        ({schedule.errorCode})
                      </span>
                    ) : null}
                  </p>
                ) : null}

                {canSchedule && schedule.status !== "CANCELLED" ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {editableTime ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setEditSchedule(schedule)}
                      >
                        <CalendarClock aria-hidden="true" className="size-3.5" />
                        Ubah waktu
                      </Button>
                    ) : null}
                    {cancellable ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setCancelTarget(schedule)}
                      >
                        <XCircle aria-hidden="true" className="size-3.5" />
                        Batalkan
                      </Button>
                    ) : cancelDisabled ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled
                        title={
                          schedule.status === "PROCESSING"
                            ? "Tidak dapat dibatalkan saat sedang diproses."
                            : "Tidak dapat dibatalkan karena sudah terbit."
                        }
                      >
                        <XCircle aria-hidden="true" className="size-3.5" />
                        Batalkan
                      </Button>
                    ) : null}
                    {schedule.status === "FAILED" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setRetryTarget(schedule)}
                      >
                        <RotateCcw aria-hidden="true" className="size-3.5" />
                        Coba lagi
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {editSchedule ? (
        <ScheduleDialog
          mode="edit"
          open
          onOpenChange={(open) => !open && setEditSchedule(null)}
          schedule={editSchedule}
          timezone={timezone}
        />
      ) : null}
      {cancelTarget ? (
        <CancelScheduleDialog schedule={cancelTarget} onClose={() => setCancelTarget(null)} />
      ) : null}
      {retryTarget ? (
        <RetryScheduleDialog schedule={retryTarget} onClose={() => setRetryTarget(null)} />
      ) : null}
    </section>
  );
}
