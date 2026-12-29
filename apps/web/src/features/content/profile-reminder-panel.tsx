"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BellRing, CheckCircle2, Info, Loader2, XCircle } from "lucide-react";
import {
  PROFILE_REMINDER_MIN_LEAD_MINUTES,
  evaluateProfileReminderTime,
  type ProfileReminderStatus,
  type ReminderChannel,
} from "@autoposter/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import type { ContentDetailReminder } from "@/server/queries/content-detail";
import {
  cancelProfileReminder,
  markProfilePosted,
  scheduleProfileReminder,
} from "@/server/actions/profile-reminder";
import { localDateTimeToDate, toDateTimeLocalValue } from "./schedule-utils";

const CARD_CLASS = "rounded-xl border border-border bg-card p-4 sm:p-5";
const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

const STATUS_LABELS: Record<ProfileReminderStatus, string> = {
  SCHEDULED: "Terjadwal",
  REMINDED: "Sudah diingatkan",
  POSTED: "Sudah diposting",
  CANCELLED: "Dibatalkan",
};

const CHANNEL_LABELS: Record<ReminderChannel, string> = {
  IN_APP: "Notifikasi in-app",
  EMAIL: "Email",
  BOTH: "In-app + email",
};

export function ProfileReminderPanel({
  contentId,
  reminder,
  canManage,
  timezone,
}: {
  contentId: string;
  reminder: ContentDetailReminder | null;
  canManage: boolean;
  timezone: string;
}) {
  const router = useRouter();
  const [dateValue, setDateValue] = useState(() =>
    reminder ? toDateTimeLocalValue(reminder.remindAt, timezone) : "",
  );
  const [channel, setChannel] = useState<ReminderChannel>(reminder?.channel ?? "IN_APP");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"schedule" | "posted" | "cancel" | null>(null);

  async function handleSchedule() {
    const parsedDate = localDateTimeToDate(dateValue, timezone);
    if (!parsedDate) {
      setError("Tanggal dan jam pengingat wajib diisi.");
      return;
    }
    if (!evaluateProfileReminderTime(parsedDate).ok) {
      setError(`Pengingat minimal ${PROFILE_REMINDER_MIN_LEAD_MINUTES} menit dari sekarang.`);
      return;
    }
    setError(null);
    setPending("schedule");
    try {
      const result = await scheduleProfileReminder({
        contentId,
        remindAt: parsedDate.toISOString(),
        channel,
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      toast.success("Pengingat profil dijadwalkan.");
      router.refresh();
    } catch {
      setError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setPending(null);
    }
  }

  async function handlePosted() {
    setError(null);
    setPending("posted");
    try {
      const result = await markProfilePosted({ contentId });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      toast.success("Konten ditandai sudah diposting.");
      router.refresh();
    } catch {
      setError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setPending(null);
    }
  }

  async function handleCancel() {
    setError(null);
    setPending("cancel");
    try {
      const result = await cancelProfileReminder({ contentId });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      toast.success("Pengingat dibatalkan.");
      router.refresh();
    } catch {
      setError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setPending(null);
    }
  }

  const active = reminder !== null && reminder.status !== "CANCELLED" && reminder.status !== "POSTED";

  return (
    <section className={CARD_CLASS} aria-labelledby="profile-reminder-heading">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="profile-reminder-heading"
          className="flex items-center gap-2 text-base font-semibold"
        >
          <BellRing aria-hidden="true" className="size-4" />
          Pengingat posting profil pribadi
        </h2>
        <Badge variant={reminder ? (reminder.status === "CANCELLED" ? "outline" : "secondary") : "outline"}>
          {reminder ? STATUS_LABELS[reminder.status] : "Belum dijadwalkan"}
        </Badge>
      </div>

      <p className="mb-4 flex items-start gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        Tidak ada auto-post ke profil pribadi. Pengingat hanya membantu kamu mengingat waktu
        posting manual; kamu tetap menyalin caption dan mengunggah sendiri ke Facebook.
      </p>

      <dl className="mb-4 grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Pengingat pertama</dt>
          <dd className="font-medium">{reminder ? reminder.remindAtLabel : "-"}</dd>
          {reminder?.firstSentAtLabel ? (
            <dd className="text-xs text-muted-foreground">
              Terkirim {reminder.firstSentAtLabel}
            </dd>
          ) : null}
        </div>
        <div>
          <dt className="text-muted-foreground">Pengingat kedua (+15 menit)</dt>
          <dd className="font-medium">{reminder ? reminder.secondRemindAtLabel : "-"}</dd>
          {reminder?.secondSentAtLabel ? (
            <dd className="text-xs text-muted-foreground">
              Terkirim {reminder.secondSentAtLabel}
            </dd>
          ) : null}
        </div>
      </dl>
      {reminder?.postedAtLabel ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Ditandai sudah diposting pada {reminder.postedAtLabel}.
        </p>
      ) : null}

      {canManage ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
            <div className="space-y-1">
              <label htmlFor="profile-reminder-at" className="text-sm font-medium">
                Tanggal &amp; jam pengingat
              </label>
              <DatePicker
                id="profile-reminder-at"
                value={dateValue}
                onChange={(event) => setDateValue(event.target.value)}
                disabled={pending !== null}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="profile-reminder-channel" className="text-sm font-medium">
                Channel
              </label>
              <select
                id="profile-reminder-channel"
                className={SELECT_CLASS}
                value={channel}
                disabled={pending !== null}
                onChange={(event) => setChannel(event.target.value as ReminderChannel)}
              >
                {Object.entries(CHANNEL_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => void handleSchedule()}
              disabled={pending !== null}
              aria-busy={pending === "schedule"}
            >
              {pending === "schedule" ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <BellRing aria-hidden="true" className="size-4" />
              )}
              {reminder ? "Simpan pengingat" : "Buat pengingat"}
            </Button>
            {active ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void handlePosted()}
                  disabled={pending !== null}
                  aria-busy={pending === "posted"}
                >
                  {pending === "posted" ? (
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  ) : (
                    <CheckCircle2 aria-hidden="true" className="size-4" />
                  )}
                  Tandai sudah diposting
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleCancel()}
                  disabled={pending !== null}
                  aria-busy={pending === "cancel"}
                >
                  {pending === "cancel" ? (
                    <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                  ) : (
                    <XCircle aria-hidden="true" className="size-4" />
                  )}
                  Batalkan pengingat
                </Button>
              </>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Peranmu hanya dapat melihat pengingat. Aksi pengingat tersedia untuk Editor, Admin, dan
          Owner.
        </p>
      )}
    </section>
  );
}
