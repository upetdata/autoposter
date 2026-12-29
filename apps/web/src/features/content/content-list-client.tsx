"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ContentFilterPage, ContentListItem } from "@/server/queries/content";
import { loadMoreContent } from "./actions";
import {
  CONTENT_KIND_LABELS,
  CONTENT_STATUS_BADGE_VARIANT,
  CONTENT_STATUS_LABELS,
} from "./content-utils";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const CARD_CLASS = "rounded-xl border border-border bg-card p-4 sm:p-5";

export interface ContentListFilters {
  status: string;
  kind: string;
  pageId: string;
}

export function ContentListClient({
  initialItems,
  initialCursor,
  pages,
  filters,
  canCreate,
}: {
  initialItems: ContentListItem[];
  initialCursor: string | null;
  pages: ContentFilterPage[];
  filters: ContentListFilters;
  canCreate: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [cursor, setCursor] = useState(initialCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function applyFilter(name: keyof ContentListFilters, value: string) {
    const params = new URLSearchParams();
    const next = { ...filters, [name]: value };
    if (next.status) params.set("status", next.status);
    if (next.kind) params.set("kind", next.kind);
    if (next.pageId) params.set("pageId", next.pageId);
    const query = params.toString();
    router.push(query ? `/content?${query}` : "/content");
  }

  async function handleLoadMore() {
    if (!cursor || loading) return;
    setLoading(true);
    setError(null);
    try {
      const result = await loadMoreContent({
        status: filters.status || null,
        kind: filters.kind || null,
        pageId: filters.pageId || null,
        cursor,
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setItems((prev) => [...prev, ...result.data.items]);
      setCursor(result.data.nextCursor);
    } catch {
      setError("Terjadi kesalahan jaringan. Coba lagi.");
    } finally {
      setLoading(false);
    }
  }

  const hasFilters = Boolean(filters.status || filters.kind || filters.pageId);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Konten</h1>
          <p className="text-sm text-muted-foreground">
            Kelola draft, persetujuan, dan jadwal konten workspace.
          </p>
        </div>
        {canCreate ? (
          <Button asChild>
            <Link href="/content/new">
              <Plus aria-hidden="true" className="size-4" />
              Buat konten
            </Link>
          </Button>
        ) : null}
      </header>

      <section className={CARD_CLASS} aria-label="Filter konten">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-sm">
            <span className="font-medium">Status</span>
            <select
              className={SELECT_CLASS}
              value={filters.status}
              onChange={(event) => applyFilter("status", event.target.value)}
            >
              <option value="">Semua status</option>
              {Object.entries(CONTENT_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Jenis</span>
            <select
              className={SELECT_CLASS}
              value={filters.kind}
              onChange={(event) => applyFilter("kind", event.target.value)}
            >
              <option value="">Semua jenis</option>
              {Object.entries(CONTENT_KIND_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Halaman</span>
            <select
              className={SELECT_CLASS}
              value={filters.pageId}
              onChange={(event) => applyFilter("pageId", event.target.value)}
            >
              <option value="">Semua Halaman</option>
              {pages.map((page) => (
                <option key={page.id} value={page.id}>
                  {page.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {items.length === 0 ? (
        <div className={`${CARD_CLASS} flex flex-col items-center gap-3 py-12 text-center`}>
          <p className="text-base font-medium">
            {hasFilters ? "Tidak ada konten yang cocok dengan filter." : "Belum ada konten."}
          </p>
          <p className="text-sm text-muted-foreground">
            {hasFilters
              ? "Ubah atau hapus filter untuk melihat konten lain."
              : "Mulai dengan membuat draft konten pertama untuk workspace ini."}
          </p>
          {canCreate && !hasFilters ? (
            <Button asChild>
              <Link href="/content/new">Buat konten</Link>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-border bg-muted/40 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Judul</th>
                <th className="px-4 py-3 font-medium">Jenis</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Pembuat</th>
                <th className="px-4 py-3 font-medium">Jadwal terdekat</th>
                <th className="px-4 py-3 font-medium">Diperbarui</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b border-border last:border-b-0">
                  <td className="px-4 py-3 font-medium">
                    <Link href={`/content/${item.id}`} className="hover:underline">
                      {item.title}
                    </Link>
                  </td>
                  <td className="px-4 py-3">{CONTENT_KIND_LABELS[item.kind]}</td>
                  <td className="px-4 py-3">
                    <Badge variant={CONTENT_STATUS_BADGE_VARIANT[item.status]}>
                      {CONTENT_STATUS_LABELS[item.status]}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">{item.authorName}</td>
                  <td className="px-4 py-3">
                    {item.nextSchedule ? (
                      <span>
                        {item.nextSchedule.scheduledForLabel}
                        <span className="block text-xs text-muted-foreground">
                          {item.nextSchedule.pageName}
                        </span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{item.updatedAtLabel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {error ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}

      {cursor ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => void handleLoadMore()}
            disabled={loading}
          >
            {loading ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
            {loading ? "Memuat..." : "Muat lebih banyak"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
