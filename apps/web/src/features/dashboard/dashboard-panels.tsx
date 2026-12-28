import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import type { PageScheduleStatus } from "@autoposter/core";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  DashboardConnectionStatus,
  DashboardOnboardingChecklist,
  DashboardPendingApprovals,
  DashboardPublicationSummary,
  DashboardScheduleItem,
  PanelResult,
} from "@/server/queries/dashboard";

const SCHEDULE_STATUS_LABELS: Record<PageScheduleStatus, string> = {
  SCHEDULED: "Terjadwal",
  HELD: "Ditahan",
  PROCESSING: "Diproses",
  PUBLISHED: "Terbit",
  FAILED: "Gagal",
  CANCELLED: "Dibatalkan",
};

function PanelCard({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-medium">{title}</h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function PanelError({ title }: { title: string }) {
  return (
    <PanelCard title={title}>
      <p
        role="alert"
        className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
      >
        Gagal memuat data panel ini. Muat ulang halaman untuk mencoba lagi.
      </p>
    </PanelCard>
  );
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

export function DashboardPanelSkeleton({ title }: { title: string }) {
  return (
    <section
      aria-busy="true"
      aria-label={`Memuat ${title}`}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="space-y-2">
        <h2 className="text-base font-medium">{title}</h2>
        <Skeleton className="h-3.5 w-48" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-3/4" />
      </div>
    </section>
  );
}

export async function UpcomingSchedulesPanel({
  promise,
}: {
  promise: Promise<PanelResult<DashboardScheduleItem[]>>;
}) {
  const result = await promise;
  if (!result.ok) return <PanelError title="Jadwal terdekat" />;
  const items = result.data;
  return (
    <PanelCard
      title="Jadwal terdekat"
      description="5 jadwal publikasi berikutnya di workspace ini."
      action={
        <Link href="/calendar" className="text-sm text-primary hover:underline">
          Kalender
        </Link>
      }
    >
      {items.length === 0 ? (
        <EmptyState>
          Belum ada jadwal mendatang.{" "}
          <Link href="/content" className="text-primary hover:underline">
            Buka Konten
          </Link>{" "}
          untuk menjadwalkan publikasi.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-0.5">
                <Link
                  href={`/content/${item.contentId}`}
                  className="block truncate text-sm font-medium hover:underline"
                >
                  {item.title}
                </Link>
                <p className="truncate text-xs text-muted-foreground">{item.pageName}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-xs text-muted-foreground">{item.scheduledForLabel}</span>
                <Badge
                  variant={
                    item.status === "HELD"
                      ? "destructive"
                      : item.status === "PROCESSING"
                        ? "default"
                        : "secondary"
                  }
                >
                  {SCHEDULE_STATUS_LABELS[item.status]}
                </Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

export async function PublicationSummaryPanel({
  promise,
}: {
  promise: Promise<PanelResult<DashboardPublicationSummary>>;
}) {
  const result = await promise;
  if (!result.ok) return <PanelError title="Ringkasan publikasi" />;
  const { success, failed } = result.data;
  return (
    <PanelCard title="Ringkasan publikasi" description="7 hari terakhir.">
      {success + failed === 0 ? (
        <EmptyState>Belum ada hasil publikasi dalam 7 hari terakhir.</EmptyState>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-border p-3">
            <p className="text-xs text-muted-foreground">Berhasil</p>
            <p className="text-2xl font-semibold text-primary">{success}</p>
          </div>
          <div className="rounded-lg border border-border p-3">
            <p className="text-xs text-muted-foreground">Gagal</p>
            <p className="text-2xl font-semibold text-destructive">{failed}</p>
          </div>
        </div>
      )}
    </PanelCard>
  );
}

export async function ConnectionStatusPanel({
  promise,
}: {
  promise: Promise<PanelResult<DashboardConnectionStatus>>;
}) {
  const result = await promise;
  if (!result.ok) return <PanelError title="Status koneksi" />;
  const { metaAccounts, pages, hasReconnectIssue } = result.data;
  const hasAny =
    metaAccounts.connected +
      metaAccounts.needsReconnect +
      pages.connected +
      pages.needsReconnect >
    0;
  return (
    <PanelCard
      title="Status koneksi"
      description="Akun Meta dan Halaman Facebook."
      action={
        <Link href="/pages" className="text-sm text-primary hover:underline">
          Kelola
        </Link>
      }
    >
      {!hasAny ? (
        <EmptyState>
          Belum ada akun Meta atau Halaman yang terhubung.{" "}
          <Link href="/pages" className="text-primary hover:underline">
            Hubungkan sekarang
          </Link>
          .
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {hasReconnectIssue ? (
            <p
              role="alert"
              className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
            >
              Ada akun Meta atau Halaman yang perlu dihubungkan ulang.{" "}
              <Link href="/pages" className="font-medium underline underline-offset-4">
                Buka Halaman
              </Link>
            </p>
          ) : null}
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-border p-3">
              <dt className="text-xs text-muted-foreground">Akun Meta</dt>
              <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                <span>{metaAccounts.connected} terhubung</span>
                {metaAccounts.needsReconnect > 0 ? (
                  <Badge variant="destructive">
                    {metaAccounts.needsReconnect} perlu reconnect
                  </Badge>
                ) : null}
              </dd>
            </div>
            <div className="rounded-lg border border-border p-3">
              <dt className="text-xs text-muted-foreground">Halaman</dt>
              <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                <span>{pages.connected} terhubung</span>
                {pages.needsReconnect > 0 ? (
                  <Badge variant="destructive">{pages.needsReconnect} perlu reconnect</Badge>
                ) : null}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </PanelCard>
  );
}

export async function PendingApprovalsPanel({
  promise,
}: {
  promise: Promise<PanelResult<DashboardPendingApprovals | null>>;
}) {
  const result = await promise;
  if (!result.ok) return <PanelError title="Approval tertunda" />;
  if (result.data === null) return null;
  const { pending } = result.data;
  return (
    <PanelCard
      title="Approval tertunda"
      description="Konten yang menunggu keputusanmu."
      action={
        <Link href="/approvals" className="text-sm text-primary hover:underline">
          Buka antrean
        </Link>
      }
    >
      {pending === 0 ? (
        <EmptyState>Tidak ada approval tertunda.</EmptyState>
      ) : (
        <div className="flex items-baseline gap-2">
          <p className="text-3xl font-semibold">{pending}</p>
          <p className="text-sm text-muted-foreground">konten menunggu persetujuan</p>
        </div>
      )}
    </PanelCard>
  );
}

export async function OnboardingChecklistPanel({
  promise,
}: {
  promise: Promise<PanelResult<DashboardOnboardingChecklist>>;
}) {
  const result = await promise;
  if (!result.ok) return <PanelError title="Checklist onboarding" />;
  const { steps, completed, total } = result.data;
  return (
    <PanelCard
      title="Checklist onboarding"
      description="Selesaikan langkah berikut untuk mulai memposting otomatis."
    >
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Progres</span>
          <span>
            {completed}/{total} selesai
          </span>
        </div>
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Progres onboarding"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={completed}
        >
          <div
            className="h-full bg-primary transition-all"
            style={{ width: `${total > 0 ? (completed / total) * 100 : 0}%` }}
          />
        </div>
      </div>
      {completed === total ? (
        <p className="text-sm text-muted-foreground">
          Semua langkah onboarding selesai. Workspace siap digunakan.
        </p>
      ) : null}
      <ol className="space-y-3">
        {steps.map((step) => (
          <li key={step.key} className="flex items-start gap-3">
            {step.done ? (
              <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
            ) : (
              <Circle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            )}
            <div className="min-w-0 space-y-0.5">
              {step.done ? (
                <p className="text-sm font-medium">{step.label}</p>
              ) : (
                <Link
                  href={step.href}
                  className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                >
                  {step.label}
                </Link>
              )}
              <p className="text-xs text-muted-foreground">{step.description}</p>
            </div>
            <span className="sr-only">{step.done ? "Selesai" : "Belum selesai"}</span>
          </li>
        ))}
      </ol>
    </PanelCard>
  );
}
