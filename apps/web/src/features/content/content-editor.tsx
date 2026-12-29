"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, ExternalLink, Loader2, Save, Trash2, TriangleAlert } from "lucide-react";
import {
  MAX_BRIEF_LENGTH,
  MAX_CAPTION_LENGTH,
  MAX_TITLE_LENGTH,
  type ContentTone,
  type PageScheduleStatus,
} from "@autoposter/core";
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
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { deleteContent, saveContentDraft } from "@/server/actions/content";
import type { ContentDetail } from "@/server/queries/content-detail";
import {
  ApprovalActionSlot,
  ProfileReminderSlot,
  ScheduleActionSlot,
} from "./content-action-slots";
import {
  CONTENT_KIND_LABELS,
  CONTENT_STATUS_BADGE_VARIANT,
  CONTENT_STATUS_LABELS,
  CONTENT_TONE_LABELS,
} from "./content-utils";
import { MediaManager, type MediaManagerItem } from "./media-manager";
import { VersionHistory } from "./version-history";

const CARD_CLASS = "rounded-xl border border-border bg-card p-4 sm:p-5";
const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";
const TEXTAREA_CLASS =
  "flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60";

const SCHEDULE_STATUS_LABELS: Record<PageScheduleStatus, string> = {
  SCHEDULED: "Terjadwal",
  HELD: "Ditahan",
  PROCESSING: "Diproses",
  PUBLISHED: "Terbit",
  FAILED: "Gagal",
  CANCELLED: "Dibatalkan",
};

type EditLockReason = "PENDING_APPROVAL" | "PROCESSING" | "READ_ONLY" | "FORBIDDEN" | null;

function resolveLockReason(args: {
  content: ContentDetail;
  canUpdate: boolean;
}): EditLockReason {
  const { content, canUpdate } = args;
  const scheduleStatuses = content.schedules.map((schedule) => schedule.status);
  if (content.status === "PENDING_APPROVAL") return "PENDING_APPROVAL";
  if (content.status === "PROCESSING" || scheduleStatuses.includes("PROCESSING")) {
    return "PROCESSING";
  }
  if (
    content.status === "PUBLISHED" ||
    content.status === "PARTIALLY_PUBLISHED" ||
    scheduleStatuses.includes("PUBLISHED")
  ) {
    return "READ_ONLY";
  }
  if (!canUpdate) return "FORBIDDEN";
  return null;
}

const LOCK_INFO: Record<Exclude<EditLockReason, null>, string> = {
  PENDING_APPROVAL:
    "Konten sedang menunggu persetujuan. Editor dikunci sampai keputusan approval diterima.",
  PROCESSING: "Konten sedang diproses untuk publikasi. Edit diblokir sementara.",
  READ_ONLY: "Konten sudah diterbitkan dan hanya dapat dibaca.",
  FORBIDDEN: "Peranmu tidak memiliki izin untuk mengubah konten ini.",
};

function scheduleErrorMessage(status: PageScheduleStatus, message: string | null): string | null {
  if (message) return message;
  if (status === "FAILED") {
    return "Publikasi gagal. Periksa kembali koneksi Halaman atau coba lagi nanti.";
  }
  return null;
}

export function ContentEditor({
  content,
  canUpdate,
  canDelete,
  canSubmitApproval,
  canSchedule,
  canManageReminder,
}: {
  content: ContentDetail;
  canUpdate: boolean;
  canDelete: boolean;
  canSubmitApproval: boolean;
  canSchedule: boolean;
  canManageReminder: boolean;
}) {
  const router = useRouter();
  const lockReason = resolveLockReason({ content, canUpdate });
  const editable = lockReason === null;

  const [title, setTitle] = useState(content.title);
  const [brief, setBrief] = useState(content.brief ?? "");
  const [caption, setCaption] = useState(content.caption ?? "");
  const [tone, setTone] = useState<ContentTone>(content.tone);
  const [mediaItems, setMediaItems] = useState<MediaManagerItem[]>(
    content.media.map((item) => ({ ...item })),
  );
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [captionSource] = useState<"USER" | "AI">("USER");
  const [confirmScheduleOpen, setConfirmScheduleOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const activeScheduleCount = content.schedules.filter(
    (schedule) => schedule.status === "SCHEDULED" || schedule.status === "HELD",
  ).length;

  function buildPayload() {
    return {
      contentId: content.id,
      kind: content.kind,
      title: title.trim(),
      brief: brief.trim() || null,
      caption: caption.trim() || null,
      tone,
      mediaIds: mediaItems.map((item) => item.id),
      captionSource,
    };
  }

  async function submitSave(confirmCancelSchedules = false) {
    if (uploading) {
      toast.error("Tunggu upload media selesai sebelum menyimpan.");
      return;
    }
    if (!title.trim()) {
      setFormError("Judul wajib diisi.");
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      const result = await saveContentDraft({
        ...buildPayload(),
        ...(confirmCancelSchedules ? { confirmCancelSchedules: true } : {}),
      });
      if (!result.ok) {
        if (result.error.code === "SCHEDULES_WILL_BE_CANCELLED") {
          setConfirmScheduleOpen(true);
          return;
        }
        setConfirmScheduleOpen(false);
        setFormError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      setConfirmScheduleOpen(false);
      toast.success("Draft tersimpan.");
      router.refresh();
    } catch {
      setConfirmScheduleOpen(false);
      setFormError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      const result = await deleteContent({ contentId: content.id });
      if (!result.ok) {
        toast.error(result.error.message);
        return;
      }
      toast.success("Konten dihapus.");
      setDeleteOpen(false);
      router.push("/content");
    } catch {
      toast.error("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setDeleting(false);
    }
  }

  const previewCaption = caption.trim();
  const firstMedia = mediaItems[0] ?? null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="space-y-3">
        <Link
          href="/content"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Kembali ke daftar konten
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-semibold tracking-tight">
                {title.trim() || "(Tanpa judul)"}
              </h1>
              <Badge variant={CONTENT_STATUS_BADGE_VARIANT[content.status]}>
                {CONTENT_STATUS_LABELS[content.status]}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              {CONTENT_KIND_LABELS[content.kind]} · Pembuat {content.authorName} · Diperbarui{" "}
              {content.updatedAtLabel} · Versi {content.version}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ApprovalActionSlot
              contentId={content.id}
              content={content}
              canSubmit={canSubmitApproval}
            />
            {content.kind === "PAGE_POST" ? (
              <ScheduleActionSlot
                contentId={content.id}
                content={content}
                canSchedule={canSchedule}
              />
            ) : null}
            {content.kind === "PROFILE_POST" ? (
              <ProfileReminderSlot
                contentId={content.id}
                content={content}
                canManage={canManageReminder}
              />
            ) : null}
            {editable ? (
              <Button
                type="button"
                onClick={() => void submitSave(false)}
                disabled={saving || uploading}
                aria-busy={saving}
              >
                {saving ? (
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                ) : (
                  <Save aria-hidden="true" className="size-4" />
                )}
                {saving ? "Menyimpan..." : "Simpan"}
              </Button>
            ) : null}
            {canDelete ? (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setDeleteOpen(true)}
                disabled={content.status === "PROCESSING"}
              >
                <Trash2 aria-hidden="true" className="size-4" />
                Hapus
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      {lockReason ? (
        <p
          role="status"
          className={cn(
            "rounded-md border px-3 py-2 text-sm",
            lockReason === "READ_ONLY"
              ? "border-border bg-muted text-muted-foreground"
              : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
          )}
        >
          {LOCK_INFO[lockReason]}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <section className={CARD_CLASS} aria-labelledby="content-editor-heading">
            <h2 id="content-editor-heading" className="mb-4 text-base font-semibold">
              Editor konten
            </h2>
            <div className="space-y-4">
              <div className="space-y-1">
                <label htmlFor="content-title" className="text-sm font-medium">
                  Judul
                </label>
                <Input
                  id="content-title"
                  value={title}
                  maxLength={MAX_TITLE_LENGTH}
                  disabled={!editable}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="content-tone" className="text-sm font-medium">
                  Gaya bahasa
                </label>
                <select
                  id="content-tone"
                  className={SELECT_CLASS}
                  value={tone}
                  disabled={!editable}
                  onChange={(event) => setTone(event.target.value as ContentTone)}
                >
                  {Object.entries(CONTENT_TONE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="content-brief" className="text-sm font-medium">
                  Brief
                </label>
                <textarea
                  id="content-brief"
                  rows={4}
                  maxLength={MAX_BRIEF_LENGTH}
                  className={TEXTAREA_CLASS}
                  value={brief}
                  disabled={!editable}
                  onChange={(event) => setBrief(event.target.value)}
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="content-caption" className="text-sm font-medium">
                    Caption
                  </label>
                  <span
                    className={cn(
                      "text-xs text-muted-foreground",
                      caption.length > MAX_CAPTION_LENGTH && "text-destructive",
                    )}
                  >
                    {caption.length}/{MAX_CAPTION_LENGTH}
                  </span>
                </div>
                <textarea
                  id="content-caption"
                  rows={8}
                  maxLength={MAX_CAPTION_LENGTH}
                  className={TEXTAREA_CLASS}
                  value={caption}
                  disabled={!editable}
                  onChange={(event) => setCaption(event.target.value)}
                />
              </div>

              {formError ? (
                <p
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                >
                  {formError}
                </p>
              ) : null}
            </div>
          </section>

          <section className={CARD_CLASS} aria-labelledby="content-media-heading">
            <h2 id="content-media-heading" className="mb-4 text-base font-semibold">
              Media
            </h2>
            <MediaManager
              contentId={content.id}
              items={mediaItems}
              onChange={setMediaItems}
              editable={editable}
              onUploadingChange={setUploading}
            />
          </section>

          {content.kind === "PAGE_POST" ? (
            <section className={CARD_CLASS} aria-labelledby="content-publish-heading">
              <h2 id="content-publish-heading" className="mb-3 text-base font-semibold">
                Status publikasi per Halaman
              </h2>
              {content.schedules.length === 0 ? (
                <p className="text-sm text-muted-foreground">Belum ada jadwal publikasi.</p>
              ) : (
                <ul className="space-y-3">
                  {content.schedules.map((schedule) => {
                    const errorMessage = scheduleErrorMessage(schedule.status, schedule.errorMessage);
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
                        <p className="mt-1 text-xs text-muted-foreground">
                          {schedule.scheduledForLabel}
                        </p>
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
                            Status publikasi belum pasti. Periksa Halaman sebelum mencoba ulang.
                          </p>
                        ) : null}
                        {errorMessage ? (
                          <p className="mt-2 text-xs text-destructive">{errorMessage}</p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ) : null}
        </div>

        <aside className="space-y-6">
          <section className={CARD_CLASS} aria-labelledby="content-preview-heading">
            <h2 id="content-preview-heading" className="mb-3 text-base font-semibold">
              Pratinjau
            </h2>
            <article className="overflow-hidden rounded-lg border border-border bg-background">
              <div className="flex items-center gap-2 px-3 py-2">
                <div className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                  {(content.authorName.slice(0, 1) || "A").toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{content.title || "Judul konten"}</p>
                  <p className="text-xs text-muted-foreground">
                    {content.kind === "PAGE_POST" ? "Postingan Halaman" : "Postingan Profil"}
                  </p>
                </div>
              </div>
              {previewCaption ? (
                <p className="whitespace-pre-wrap px-3 pb-3 text-sm">
                  {previewCaption}
                </p>
              ) : (
                <p className="px-3 pb-3 text-sm text-muted-foreground">Caption masih kosong.</p>
              )}
              {firstMedia ? (
                <div className="flex aspect-video items-center justify-center overflow-hidden bg-muted">
                  {firstMedia.previewUrl ? (
                    firstMedia.kind === "IMAGE" ? (
                      <img
                        src={firstMedia.previewUrl}
                        alt={firstMedia.originalFilename}
                        className="size-full object-cover"
                      />
                    ) : (
                      <video
                        src={firstMedia.previewUrl}
                        controls
                        playsInline
                        className="size-full object-cover"
                      />
                    )
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {firstMedia.originalFilename}
                    </span>
                  )}
                </div>
              ) : null}
              {mediaItems.length > 1 ? (
                <p className="px-3 py-2 text-xs text-muted-foreground">
                  +{mediaItems.length - 1} media lainnya
                </p>
              ) : null}
            </article>
          </section>

          <VersionHistory versions={content.versions} />
        </aside>
      </div>

      <Dialog open={confirmScheduleOpen} onOpenChange={setConfirmScheduleOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Perubahan akan membatalkan jadwal yang ada</DialogTitle>
            <DialogDescription>
              {activeScheduleCount > 0
                ? `Ada ${activeScheduleCount} jadwal aktif untuk konten ini. Menyimpan perubahan akan membatalkan jadwal tersebut.`
                : "Jadwal aktif untuk konten ini akan dibatalkan jika kamu melanjutkan menyimpan perubahan."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmScheduleOpen(false)}
              disabled={saving}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void submitSave(true)}
              disabled={saving}
            >
              {saving ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
              Ya, batalkan jadwal & simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hapus konten?</DialogTitle>
            <DialogDescription>
              Konten akan dipindahkan ke sampah dan semua jadwal aktifnya dibatalkan. Tindakan
              ini tidak dapat dibatalkan dari UI.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteOpen(false)}
              disabled={deleting}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleDelete()}
              disabled={deleting}
            >
              {deleting ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
              Hapus konten
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
