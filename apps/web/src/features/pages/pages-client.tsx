"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  MAX_ACTIVE_META_ACCOUNTS,
  MAX_ACTIVE_PAGES,
  META_CREATE_CONTENT_TASK,
  type FacebookPageStatus,
  type MetaAccountStatus,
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
import { disconnectMetaAccount, disconnectPage } from "@/server/actions/meta-disconnect";
import { selectFacebookPages, syncFacebookPages } from "@/server/actions/meta";
import { cn } from "@/lib/utils";
import { reloadFacebookPageCandidates } from "./actions";
import {
  FACEBOOK_PAGE_STATUS_LABELS,
  META_ACCOUNT_STATUS_LABELS,
  getConnectAvailability,
  getPageQuotaSummary,
  type FacebookPageView,
  type MetaAccountView,
  type PageCandidateView,
  type PagePickerData,
  type PagesBanner,
  type PagesOverview,
} from "./pages-utils";

const ALERT_CLASS =
  "rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive";
const SUCCESS_CLASS =
  "rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300";
const INFO_CLASS = "rounded-md border border-border bg-muted px-3 py-2 text-sm";
const CARD_CLASS = "rounded-xl border border-border bg-card p-4 sm:p-5";

function badgeVariant(status: MetaAccountStatus | FacebookPageStatus) {
  switch (status) {
    case "CONNECTED":
      return "default" as const;
    case "NEEDS_RECONNECT":
      return "destructive" as const;
    case "DISABLED":
      return "secondary" as const;
    case "REVOKED":
      return "outline" as const;
  }
}

function statusLabel(status: MetaAccountStatus | FacebookPageStatus): string {
  if (status === "REVOKED") return META_ACCOUNT_STATUS_LABELS[status];
  return FACEBOOK_PAGE_STATUS_LABELS[status as FacebookPageStatus];
}

function PageAvatar({
  pictureUrl,
  name,
  className,
}: {
  pictureUrl: string | null;
  name: string;
  className?: string;
}) {
  if (pictureUrl) {
    return (
      <img
        src={pictureUrl}
        alt=""
        width={40}
        height={40}
        loading="lazy"
        className={cn("size-10 shrink-0 rounded-full border border-border object-cover", className)}
      />
    );
  }
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-sm font-medium text-muted-foreground",
        className,
      )}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </div>
  );
}

function BannerAlert({ banner }: { banner: PagesBanner | null }) {
  if (!banner) return null;
  return (
    <p
      role={banner.tone === "error" ? "alert" : "status"}
      className={
        banner.tone === "error"
          ? ALERT_CLASS
          : banner.tone === "success"
            ? SUCCESS_CLASS
            : INFO_CLASS
      }
    >
      {banner.message}
    </p>
  );
}

interface DisconnectTarget {
  kind: "page" | "account";
  name: string;
  activeScheduleCount: number;
  pageId?: string;
  metaAccountId?: string;
  pageCount?: number;
}

function DisconnectDialog({
  target,
  onClose,
}: {
  target: DisconnectTarget;
  onClose: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    if (busy) return;
    setOpen(false);
    onClose();
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const result =
        target.kind === "page"
          ? await disconnectPage({ pageId: target.pageId as string })
          : await disconnectMetaAccount({ metaAccountId: target.metaAccountId as string });
      if (!result.ok) {
        setError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      toast.success(
        target.kind === "page"
          ? `Halaman ${target.name} diputuskan.`
          : `Akun Meta ${target.name} diputuskan.`,
      );
      setOpen(false);
      onClose();
      router.refresh();
    } catch {
      const message = "Terjadi kesalahan jaringan. Coba lagi.";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  const title = target.kind === "page" ? "Putuskan Halaman?" : "Putuskan akun Meta?";
  const description =
    target.kind === "page"
      ? `Halaman "${target.name}" akan diputuskan. Semua jadwal yang belum terbit di Halaman ini akan dibatalkan dan token Halaman dihapus. Publikasi yang sudah selesai tidak berubah.`
      : `Akun Meta "${target.name}" beserta ${target.pageCount ?? 0} Halaman akan diputuskan. Semua jadwal yang belum terbit pada Halaman tersebut akan dibatalkan dan seluruh token akun serta Halaman dihapus. Publikasi yang sudah selesai tidak berubah.`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <p className={INFO_CLASS}>
          {target.activeScheduleCount > 0
            ? `${target.activeScheduleCount} jadwal aktif akan dibatalkan.`
            : target.kind === "page"
              ? "Tidak ada jadwal aktif pada Halaman ini."
              : "Tidak ada jadwal aktif pada Halaman akun ini."}
        </p>
        {error ? (
          <p role="alert" className={ALERT_CLASS}>
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={busy}>
            Batal
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={confirm}
            disabled={busy}
            aria-busy={busy}
          >
            {busy
              ? "Memproses..."
              : target.kind === "page"
                ? "Putuskan Halaman"
                : "Putuskan akun"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PagePickerDialog({
  picker,
  onClose,
}: {
  picker: PagePickerData;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [expired, setExpired] = useState(picker.expired);
  const [candidates, setCandidates] = useState<PageCandidateView[]>(picker.candidates);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<"save" | "reload" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const quota = getPageQuotaSummary({
    activePageCount: picker.activePageCount,
    activeFbPageIds: picker.activeFbPageIds,
    selectedFbPageIds: selected,
  });

  function close() {
    if (busy) return;
    setOpen(false);
    onClose();
  }

  function isEligible(candidate: PageCandidateView): boolean {
    return (
      candidate.canCreateContent && candidate.tasks.includes(META_CREATE_CONTENT_TASK)
    );
  }

  function isCandidateDisabled(candidate: PageCandidateView): boolean {
    if (busy || !isEligible(candidate)) return true;
    const alreadyActive = picker.activeFbPageIds.includes(candidate.fbPageId);
    if (alreadyActive || selected.includes(candidate.fbPageId)) return false;
    return quota.remaining <= 0;
  }

  async function reload() {
    setBusy("reload");
    setError(null);
    try {
      const result = await reloadFacebookPageCandidates({
        metaAccountId: picker.metaAccountId,
      });
      if (!result.ok) {
        setError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      setCandidates(result.data);
      setExpired(false);
      setSelected([]);
      toast.success("Daftar Halaman dimuat ulang.");
    } catch {
      const message = "Terjadi kesalahan jaringan. Coba lagi.";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (selected.length === 0 || quota.exceeded) return;
    setBusy("save");
    setError(null);
    try {
      const result = await selectFacebookPages({
        metaAccountId: picker.metaAccountId,
        fbPageIds: selected,
      });
      if (!result.ok) {
        setError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      toast.success(`${result.data.pages.length} Halaman berhasil disimpan.`);
      setSelected([]);
      setOpen(false);
      onClose();
    } catch {
      const message = "Terjadi kesalahan jaringan. Coba lagi.";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Pilih Halaman Facebook</DialogTitle>
          <DialogDescription>
            Akun Meta {picker.fbUserName}. Pilih Halaman yang memiliki izin CREATE_CONTENT.
            Maksimal {MAX_ACTIVE_PAGES} Halaman aktif per workspace.
          </DialogDescription>
        </DialogHeader>

        {expired ? (
          <div className="space-y-3">
            <p role="status" className={INFO_CLASS}>
              Kandidat Halaman sudah kedaluwarsa (berlaku 10 menit setelah koneksi Meta). Muat
              ulang daftar Halaman untuk melanjutkan.
            </p>
            {error ? (
              <p role="alert" className={ALERT_CLASS}>
                {error}
              </p>
            ) : null}
            <Button
              type="button"
              onClick={reload}
              disabled={busy !== null}
              aria-busy={busy === "reload"}
            >
              {busy === "reload" ? "Memuat ulang..." : "Muat ulang daftar Halaman"}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground" role="status">
                Halaman aktif: {picker.activePageCount}/{MAX_ACTIVE_PAGES} · sisa kuota:{" "}
                <strong className="text-foreground">{quota.remaining}</strong>
              </p>
              <p className="text-xs text-muted-foreground">
                {selected.length} dipilih
              </p>
            </div>
            {quota.exceeded ? (
              <p role="alert" className={ALERT_CLASS}>
                Pilihan melebihi kuota {MAX_ACTIVE_PAGES} Halaman aktif. Kurangi pilihan sebelum
                menyimpan.
              </p>
            ) : null}
            {candidates.length === 0 ? (
              <p role="status" className={INFO_CLASS}>
                Akun Meta ini tidak mengelola Halaman Facebook yang dapat dipilih.
              </p>
            ) : (
              <ul className="max-h-80 space-y-2 overflow-y-auto pr-1">
                {candidates.map((candidate) => {
                  const eligible = isEligible(candidate);
                  const alreadyActive = picker.activeFbPageIds.includes(candidate.fbPageId);
                  const disabled = isCandidateDisabled(candidate);
                  return (
                    <li key={candidate.fbPageId}>
                      <label
                        className={cn(
                          "flex items-start gap-3 rounded-lg border border-border p-3 text-sm",
                          eligible ? "cursor-pointer" : "cursor-not-allowed opacity-70",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={selected.includes(candidate.fbPageId)}
                          onChange={(event) => {
                            setError(null);
                            setSelected((current) =>
                              event.target.checked
                                ? [...new Set([...current, candidate.fbPageId])]
                                : current.filter((id) => id !== candidate.fbPageId),
                            );
                          }}
                          disabled={disabled}
                          className="mt-1 size-4 rounded border border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
                        />
                        <PageAvatar
                          pictureUrl={candidate.pictureUrl}
                          name={candidate.name}
                          className="size-9"
                        />
                        <span className="min-w-0 flex-1 space-y-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{candidate.name}</span>
                            {alreadyActive ? (
                              <Badge variant="secondary">Sudah terhubung</Badge>
                            ) : null}
                          </span>
                          <span className="block break-words text-xs text-muted-foreground">
                            Izin:{" "}
                            {candidate.tasks.length > 0 ? candidate.tasks.join(", ") : "tidak ada"}
                          </span>
                          {!eligible ? (
                            <span className="block text-xs text-destructive">
                              Tidak memiliki izin CREATE_CONTENT sehingga tidak dapat dipilih.
                            </span>
                          ) : null}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {error ? (
              <p role="alert" className={ALERT_CLASS}>
                {error}
              </p>
            ) : null}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={busy !== null}>
            {expired ? "Tutup" : "Batal"}
          </Button>
          {!expired ? (
            <Button
              type="button"
              onClick={save}
              disabled={busy !== null || selected.length === 0 || quota.exceeded}
              aria-busy={busy === "save"}
            >
              {busy === "save" ? "Menyimpan..." : `Simpan Halaman (${selected.length})`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PageCard({
  page,
  canManage,
  emailVerified,
  workspaceId,
  onDisconnect,
}: {
  page: FacebookPageView;
  canManage: boolean;
  emailVerified: boolean;
  workspaceId: string;
  onDisconnect: (target: DisconnectTarget) => void;
}) {
  const oauthHref = `/api/meta/oauth/start?workspaceId=${encodeURIComponent(workspaceId)}`;
  const active = page.status === "CONNECTED" || page.status === "NEEDS_RECONNECT";
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <PageAvatar pictureUrl={page.pictureUrl} name={page.name} />
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate font-medium">{page.name}</p>
            <Badge variant={badgeVariant(page.status)}>{statusLabel(page.status)}</Badge>
          </div>
          <p className="break-words text-xs text-muted-foreground">
            Izin: {page.tasks.length > 0 ? page.tasks.join(", ") : "tidak ada"}
          </p>
          <p className="text-xs text-muted-foreground">
            {page.lastSyncedAtLabel
              ? `Terakhir disinkronkan ${page.lastSyncedAtLabel}`
              : "Belum pernah disinkronkan"}
            {" · "}
            {page.activeScheduleCount} jadwal aktif
          </p>
        </div>
      </div>
      {canManage ? (
        <div className="flex shrink-0 flex-wrap gap-2">
          {page.status === "NEEDS_RECONNECT" ? (
            emailVerified ? (
              <Button asChild size="sm" variant="outline">
                <a href={oauthHref}>Hubungkan ulang</a>
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled>
                Hubungkan ulang
              </Button>
            )
          ) : null}
          {active ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                onDisconnect({
                  kind: "page",
                  name: page.name,
                  pageId: page.id,
                  activeScheduleCount: page.activeScheduleCount,
                })
              }
            >
              Putuskan
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function AccountCard({
  account,
  canManage,
  emailVerified,
  workspaceId,
  onDisconnect,
}: {
  account: MetaAccountView;
  canManage: boolean;
  emailVerified: boolean;
  workspaceId: string;
  onDisconnect: (target: DisconnectTarget) => void;
}) {
  const oauthHref = `/api/meta/oauth/start?workspaceId=${encodeURIComponent(workspaceId)}`;
  const activeScheduleCount = account.pages.reduce(
    (total, page) => total + page.activeScheduleCount,
    0,
  );
  const disconnected = account.status === "REVOKED";

  return (
    <article className={cn(CARD_CLASS, "space-y-4")}>
      <header className="flex flex-col gap-3 border-b border-border pb-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-base font-medium">{account.fbUserName}</h3>
            <Badge variant={badgeVariant(account.status)}>{statusLabel(account.status)}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">ID Meta: {account.fbUserId}</p>
          <p className="text-xs text-muted-foreground">
            {account.pages.length} Halaman terhubung · {activeScheduleCount} jadwal aktif
          </p>
        </div>
        {canManage ? (
          <div className="flex shrink-0 flex-wrap gap-2">
            {account.status === "NEEDS_RECONNECT" ? (
              emailVerified ? (
                <Button asChild size="sm" variant="outline">
                  <a href={oauthHref}>Hubungkan ulang</a>
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled>
                  Hubungkan ulang
                </Button>
              )
            ) : null}
            {!disconnected ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  onDisconnect({
                    kind: "account",
                    name: account.fbUserName,
                    metaAccountId: account.id,
                    pageCount: account.pages.length,
                    activeScheduleCount,
                  })
                }
              >
                Putuskan akun
              </Button>
            ) : null}
          </div>
        ) : null}
      </header>

      {account.pages.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
          Belum ada Halaman dipilih untuk akun ini. Klik &quot;Hubungkan Facebook&quot; lalu pilih
          Halaman yang ingin dikelola.
        </p>
      ) : (
        <ul className="space-y-3">
          {account.pages.map((page) => (
            <PageCard
              key={page.id}
              page={page}
              canManage={canManage}
              emailVerified={emailVerified}
              workspaceId={workspaceId}
              onDisconnect={onDisconnect}
            />
          ))}
        </ul>
      )}
    </article>
  );
}

export interface PagesClientProps {
  overview: PagesOverview;
  canManage: boolean;
  emailVerified: boolean;
  workspaceId: string;
  picker: PagePickerData | null;
  banner: PagesBanner | null;
}

export function PagesClient({
  overview,
  canManage,
  emailVerified,
  workspaceId,
  picker,
  banner,
}: PagesClientProps) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<DisconnectTarget | null>(null);

  const connectAvailability = getConnectAvailability({
    canManage,
    emailVerified,
    activeMetaAccountCount: overview.activeMetaAccountCount,
    activePageCount: overview.activePageCount,
  });
  const oauthHref = `/api/meta/oauth/start?workspaceId=${encodeURIComponent(workspaceId)}`;

  async function sync() {
    setSyncing(true);
    setSyncError(null);
    try {
      const result = await syncFacebookPages();
      if (!result.ok) {
        setSyncError(result.error.message);
        toast.error(result.error.message);
        return;
      }
      const summary = result.data;
      toast.success(
        `Sinkronisasi selesai: ${summary.pagesUpdated} Halaman diperbarui, ${summary.pagesNeedsReconnect} perlu dihubungkan ulang.`,
      );
      router.refresh();
    } catch {
      const message = "Terjadi kesalahan jaringan. Coba lagi.";
      setSyncError(message);
      toast.error(message);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Halaman Facebook</h1>
          <p className="text-sm text-muted-foreground">
            Kelola akun Meta dan Halaman Facebook workspace {overview.accounts.length > 0 ? "" : "ini"}.
            Publikasi resmi hanya dilakukan ke Halaman Facebook.
          </p>
        </div>
        {canManage ? (
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={sync}
              disabled={syncing}
              aria-busy={syncing}
            >
              {syncing ? "Menyinkronkan..." : "Sinkronkan"}
            </Button>
            {connectAvailability.allowed ? (
              <Button asChild>
                <a href={oauthHref}>Hubungkan Facebook</a>
              </Button>
            ) : (
              <Button type="button" disabled aria-describedby="connect-disabled-reason">
                Hubungkan Facebook
              </Button>
            )}
          </div>
        ) : null}
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className={cn(CARD_CLASS, "space-y-1")}>
          <p className="text-xs text-muted-foreground">Akun Meta aktif</p>
          <p className="text-lg font-semibold">
            {overview.activeMetaAccountCount}
            <span className="text-sm font-normal text-muted-foreground">
              /{MAX_ACTIVE_META_ACCOUNTS}
            </span>
          </p>
        </div>
        <div className={cn(CARD_CLASS, "space-y-1")}>
          <p className="text-xs text-muted-foreground">Halaman aktif</p>
          <p className="text-lg font-semibold">
            {overview.activePageCount}
            <span className="text-sm font-normal text-muted-foreground">
              /{MAX_ACTIVE_PAGES}
            </span>
          </p>
        </div>
      </div>

      {canManage && connectAvailability.reason ? (
        <p id="connect-disabled-reason" role="status" className={INFO_CLASS}>
          {connectAvailability.reason}
        </p>
      ) : null}
      {!canManage ? (
        <p role="note" className={INFO_CLASS}>
          Kamu dapat melihat daftar akun Meta dan Halaman. Hanya Owner atau Admin yang dapat
          menghubungkan Facebook, menyinkronkan, atau memutuskan koneksi.
        </p>
      ) : null}
      <BannerAlert banner={banner} />
      {syncError ? (
        <p role="alert" className={ALERT_CLASS}>
          {syncError}
        </p>
      ) : null}

      {overview.accounts.length === 0 ? (
        <section aria-labelledby="pages-empty-heading" className={cn(CARD_CLASS, "space-y-4")}>
          <div className="space-y-1">
            <h2 id="pages-empty-heading" className="text-lg font-medium">
              Belum ada akun Meta terhubung
            </h2>
            <p className="text-sm text-muted-foreground">
              Hubungkan akun Facebook kamu untuk mulai mengelola Halaman.
            </p>
          </div>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
            <li>
              Klik <strong className="text-foreground">Hubungkan Facebook</strong> (Owner/Admin
              dengan email terverifikasi).
            </li>
            <li>Setujui izin akses Halaman Facebook di dialog Meta.</li>
            <li>
              Pilih Halaman yang memiliki izin CREATE_CONTENT. Maksimal {MAX_ACTIVE_PAGES} Halaman
              aktif per workspace.
            </li>
          </ol>
        </section>
      ) : (
        <section aria-labelledby="meta-accounts-heading" className="space-y-4">
          <div className="space-y-1">
            <h2 id="meta-accounts-heading" className="text-lg font-medium">
              Akun Meta ({overview.accounts.length})
            </h2>
            <p className="text-sm text-muted-foreground">
              Status koneksi dan Halaman terhubung dari setiap akun Meta.
            </p>
          </div>
          <div className="space-y-4">
            {overview.accounts.map((account) => (
              <AccountCard
                key={account.id}
                account={account}
                canManage={canManage}
                emailVerified={emailVerified}
                workspaceId={workspaceId}
                onDisconnect={setDisconnectTarget}
              />
            ))}
          </div>
        </section>
      )}

      {picker ? (
        <PagePickerDialog picker={picker} onClose={() => router.replace("/pages")} />
      ) : null}
      {disconnectTarget ? (
        <DisconnectDialog
          target={disconnectTarget}
          onClose={() => setDisconnectTarget(null)}
        />
      ) : null}
    </div>
  );
}
