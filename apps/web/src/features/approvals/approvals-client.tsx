"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  CONTENT_STATUS_BADGE_VARIANT,
  CONTENT_STATUS_LABELS,
} from "@/features/content/content-utils";
import { loadApprovalHistoryPage } from "@/server/actions/approvals";
import type {
  ApprovalHistoryResult,
  ApprovalQueueItem,
  OwnSubmissionItem,
} from "@/server/queries/approvals";
import { ApprovalReviewDialog, type ReviewTarget } from "./approval-review-dialog";

const CARD_CLASS = "rounded-xl border border-border bg-card p-4 sm:p-5";

export interface ApprovalsClientProps {
  mode: "reviewer" | "submitter";
  currentUserId: string;
  canApprove: boolean;
  canReject: boolean;
  initialPending: ApprovalQueueItem[];
  initialHistory: ApprovalHistoryResult;
  initialSubmissions: OwnSubmissionItem[];
}

export function ApprovalsClient({
  mode,
  currentUserId,
  canApprove,
  canReject,
  initialPending,
  initialHistory,
  initialSubmissions,
}: ApprovalsClientProps) {
  const router = useRouter();
  const [pending, setPending] = useState(initialPending);
  const [history, setHistory] = useState(initialHistory.items);
  const [historyCursor, setHistoryCursor] = useState(initialHistory.nextCursor);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [reviewTarget, setReviewTarget] = useState<ReviewTarget | null>(null);

  function handleDecided() {
    const decidedId = reviewTarget?.contentId;
    setReviewTarget(null);
    if (decidedId) {
      setPending((prev) => prev.filter((item) => item.contentId !== decidedId));
    }
    router.refresh();
  }

  async function handleLoadMoreHistory() {
    if (!historyCursor || loadingHistory) return;
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const result = await loadApprovalHistoryPage({ cursor: historyCursor });
      if (!result.ok) {
        setHistoryError(result.error.message);
        return;
      }
      setHistory((prev) => [...prev, ...result.data.items]);
      setHistoryCursor(result.data.nextCursor);
    } catch {
      setHistoryError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setLoadingHistory(false);
    }
  }

  if (mode === "submitter") {
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Pengajuan saya</h1>
          <p className="text-sm text-muted-foreground">
            Daftar konten yang kamu ajukan untuk persetujuan beserta statusnya. Keputusan
            hanya dapat dilakukan oleh reviewer.
          </p>
        </header>

        {initialSubmissions.length === 0 ? (
          <div className={`${CARD_CLASS} flex flex-col items-center gap-2 py-12 text-center`}>
            <p className="text-base font-medium">Belum ada pengajuan.</p>
            <p className="text-sm text-muted-foreground">
              Konten yang kamu ajukan untuk persetujuan akan tampil di sini.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {initialSubmissions.map((item) => (
              <li key={item.contentId} className={CARD_CLASS}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <Link
                      href={`/content/${item.contentId}`}
                      className="text-base font-medium hover:underline"
                    >
                      {item.title}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      Diajukan {item.submittedAtLabel}
                    </p>
                  </div>
                  <Badge variant={CONTENT_STATUS_BADGE_VARIANT[item.status]}>
                    {CONTENT_STATUS_LABELS[item.status]}
                  </Badge>
                </div>
                <div className="mt-3 text-sm">
                  {item.decision === "REJECTED" ? (
                    <div className="space-y-1">
                      <p className="text-destructive">
                        Ditolak{item.reviewerName ? ` oleh ${item.reviewerName}` : ""}
                        {item.decidedAtLabel ? ` · ${item.decidedAtLabel}` : ""}
                      </p>
                      {item.note ? (
                        <p className="whitespace-pre-wrap rounded-md border border-border bg-muted/30 px-3 py-2 text-muted-foreground">
                          Catatan reviewer: {item.note}
                        </p>
                      ) : null}
                    </div>
                  ) : item.decision === "APPROVED" ? (
                    <p className="text-muted-foreground">
                      Disetujui{item.reviewerName ? ` oleh ${item.reviewerName}` : ""}
                      {item.decidedAtLabel ? ` · ${item.decidedAtLabel}` : ""}
                    </p>
                  ) : (
                    <p className="text-muted-foreground">
                      Menunggu keputusan reviewer.
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Persetujuan</h1>
        <p className="text-sm text-muted-foreground">
          Tinjau konten yang menunggu persetujuan dan lihat riwayat keputusan.
        </p>
      </header>

      <Tabs defaultValue="pending" className="space-y-4">
        <TabsList>
          <TabsTrigger value="pending">Menunggu persetujuan ({pending.length})</TabsTrigger>
          <TabsTrigger value="history">Riwayat</TabsTrigger>
        </TabsList>

        <TabsContent value="pending" className="space-y-3">
          {pending.length === 0 ? (
            <div className={`${CARD_CLASS} flex flex-col items-center gap-2 py-12 text-center`}>
              <p className="text-base font-medium">Tidak ada konten yang menunggu persetujuan.</p>
              <p className="text-sm text-muted-foreground">
                Konten yang diajukan editor akan muncul di antrean ini.
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {pending.map((item) => (
                <li key={item.contentId} className={CARD_CLASS}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <Link
                        href={`/content/${item.contentId}`}
                        className="text-base font-medium hover:underline"
                      >
                        {item.title}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        Diajukan oleh {item.submitterName} · {item.submittedAtLabel}
                      </p>
                    </div>
                    <Badge variant="secondary">
                      {item.mediaCount > 0 ? `${item.mediaCount} media` : "Tanpa media"}
                    </Badge>
                  </div>
                  <p className="mt-3 text-sm text-muted-foreground">{item.captionSummary}</p>
                  <div className="mt-4 flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        setReviewTarget({ contentId: item.contentId, title: item.title })
                      }
                    >
                      Tinjau
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="history" className="space-y-3">
          {history.length === 0 ? (
            <div className={`${CARD_CLASS} flex flex-col items-center gap-2 py-12 text-center`}>
              <p className="text-base font-medium">Belum ada riwayat keputusan.</p>
              <p className="text-sm text-muted-foreground">
                Keputusan setujui atau tolak pada pengajuan akan tercatat di sini.
              </p>
            </div>
          ) : (
            <>
              <ul className="space-y-3">
                {history.map((item) => (
                  <li key={item.id} className={CARD_CLASS}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <Link
                          href={`/content/${item.contentId}`}
                          className="text-base font-medium hover:underline"
                        >
                          {item.contentTitle}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          oleh {item.reviewerName} · {item.decidedAtLabel}
                        </p>
                      </div>
                      <Badge variant={item.decision === "APPROVED" ? "default" : "destructive"}>
                        {item.decision === "APPROVED" ? "Disetujui" : "Ditolak"}
                      </Badge>
                    </div>
                    {item.note ? (
                      <p className="mt-3 whitespace-pre-wrap rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
                        {item.note}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
              {historyError ? (
                <p role="alert" className="text-sm text-destructive">
                  {historyError}
                </p>
              ) : null}
              {historyCursor ? (
                <div className="flex justify-center">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleLoadMoreHistory()}
                    disabled={loadingHistory}
                  >
                    {loadingHistory ? (
                      <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                    ) : null}
                    Muat lebih banyak
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </TabsContent>
      </Tabs>

      <ApprovalReviewDialog
        target={reviewTarget}
        onClose={() => setReviewTarget(null)}
        currentUserId={currentUserId}
        canApprove={canApprove}
        canReject={canReject}
        onDecided={handleDecided}
      />
    </div>
  );
}
