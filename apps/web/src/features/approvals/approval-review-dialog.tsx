"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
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
import { approveContent, getApprovalReviewDetail, rejectContent } from "@/server/actions/approvals";
import type { ApprovalReviewDetail } from "@/server/queries/approvals";

const TEXTAREA_CLASS =
  "flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60";

export interface ReviewTarget {
  contentId: string;
  title: string;
}

export function ApprovalReviewDialog({
  target,
  onClose,
  currentUserId,
  canApprove,
  canReject,
  onDecided,
}: {
  target: ReviewTarget | null;
  onClose: () => void;
  currentUserId: string;
  canApprove: boolean;
  canReject: boolean;
  onDecided: () => void;
}) {
  const [detail, setDetail] = useState<ApprovalReviewDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const contentId = target?.contentId ?? null;

  useEffect(() => {
    if (!contentId) {
      setDetail(null);
      setLoadError(null);
      setNote("");
      setActionError(null);
      return;
    }
    let cancelled = false;
    setDetail(null);
    setLoadError(null);
    setNote("");
    setActionError(null);
    setLoading(true);
    getApprovalReviewDetail({ contentId })
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setDetail(result.data);
        else setLoadError(result.error.message);
      })
      .catch(() => {
        if (!cancelled) setLoadError("Terjadi kesalahan jaringan. Coba lagi.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [contentId]);

  const isOwnSubmission =
    detail !== null &&
    detail.requestedById !== null &&
    detail.requestedById === currentUserId;
  const noPermission = detail !== null && !canApprove && !canReject;

  async function handleDecision(decision: "APPROVED" | "REJECTED") {
    if (!contentId || busy) return;
    const trimmedNote = note.trim();
    if (decision === "REJECTED" && trimmedNote.length === 0) {
      setActionError("Catatan wajib diisi saat menolak konten.");
      return;
    }
    setActionError(null);
    setBusy(true);
    try {
      const result =
        decision === "APPROVED"
          ? await approveContent({
              contentId,
              ...(trimmedNote.length > 0 ? { note: trimmedNote } : {}),
            })
          : await rejectContent({ contentId, note: trimmedNote });
      if (!result.ok) {
        setActionError(result.error.message);
        return;
      }
      toast.success(
        decision === "APPROVED"
          ? "Konten disetujui."
          : "Konten ditolak dan dikembalikan ke pengaju.",
      );
      onDecided();
    } catch {
      setActionError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  const content = detail?.content ?? null;

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{content?.title ?? target?.title ?? "Tinjau konten"}</DialogTitle>
          <DialogDescription>
            Periksa caption, media, dan versi konten sebelum memberikan keputusan.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            Memuat detail konten...
          </p>
        ) : loadError ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {loadError}
          </p>
        ) : content ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="secondary">Menunggu persetujuan</Badge>
              <span>Diajukan oleh {detail?.submitterName ?? "Tanpa nama"}</span>
              <span aria-hidden="true">·</span>
              <span>Versi {content.version}</span>
              <span aria-hidden="true">·</span>
              <span>Diperbarui {content.updatedAtLabel}</span>
            </div>

            <section className="space-y-1">
              <h3 className="text-sm font-medium">Caption</h3>
              {content.caption?.trim() ? (
                <p className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-muted/30 p-3 text-sm">
                  {content.caption}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Tidak ada caption.</p>
              )}
            </section>

            <section className="space-y-1">
              <h3 className="text-sm font-medium">
                Media ({content.media.length})
              </h3>
              {content.media.length === 0 ? (
                <p className="text-sm text-muted-foreground">Tidak ada media.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {content.media.map((media) => (
                    <div
                      key={media.id}
                      className="overflow-hidden rounded-md border border-border bg-muted/30"
                    >
                      {media.previewUrl ? (
                        media.kind === "IMAGE" ? (
                          <img
                            src={media.previewUrl}
                            alt={media.originalFilename}
                            className="h-32 w-full object-cover"
                          />
                        ) : (
                          <video
                            src={media.previewUrl}
                            controls
                            playsInline
                            className="h-32 w-full object-cover"
                          />
                        )
                      ) : (
                        <div className="flex h-32 items-center justify-center p-2 text-center text-xs text-muted-foreground">
                          Pratinjau tidak tersedia
                        </div>
                      )}
                      <p className="truncate px-2 py-1 text-xs text-muted-foreground">
                        {media.originalFilename}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <div className="space-y-1">
              <label htmlFor="approval-note" className="text-sm font-medium">
                Catatan
              </label>
              <textarea
                id="approval-note"
                rows={3}
                maxLength={2000}
                className={TEXTAREA_CLASS}
                placeholder="Tambahkan catatan untuk pengaju (wajib bila menolak)."
                value={note}
                disabled={busy || isOwnSubmission || noPermission}
                onChange={(event) => setNote(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">Maksimal 2000 karakter.</p>
            </div>

            {isOwnSubmission ? (
              <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                Kamu adalah pengaju konten ini. Reviewer lain yang harus menyetujui atau
                menolaknya.
              </p>
            ) : noPermission ? (
              <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                Peranmu hanya dapat melihat detail konten ini.
              </p>
            ) : null}

            {actionError ? (
              <p
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {actionError}
              </p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void handleDecision("REJECTED")}
            disabled={busy || !content || isOwnSubmission || !canReject}
          >
            {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
            Tolak
          </Button>
          <Button
            type="button"
            onClick={() => void handleDecision("APPROVED")}
            disabled={busy || !content || isOwnSubmission || !canApprove}
          >
            {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
            Setujui
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
