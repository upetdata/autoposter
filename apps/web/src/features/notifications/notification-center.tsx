"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { CheckCheck, Inbox } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { markAllNotificationsRead, markNotificationRead } from "@/server/actions/notifications";
import {
  formatNotificationDate,
  safeNotificationHref,
  type NotificationItemView,
  type NotificationPageView,
} from "./notification-utils";

const NOTIFICATIONS_QUERY_KEY = ["notifications"] as const;
export const NOTIFICATIONS_PAGE_SIZE = 20;

type NotificationTab = "all" | "unread";

async function fetchNotificationsPage(input: {
  unreadOnly: boolean;
  cursor: string | undefined;
}): Promise<NotificationPageView> {
  const params = new URLSearchParams();
  if (input.unreadOnly) params.set("unreadOnly", "true");
  if (input.cursor) params.set("cursor", input.cursor);
  params.set("limit", String(NOTIFICATIONS_PAGE_SIZE));
  const response = await fetch(`/api/notifications?${params.toString()}`, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error("Gagal memuat notifikasi.");
  return (await response.json()) as NotificationPageView;
}

export function NotificationCenter({ initialAll }: { initialAll: NotificationPageView }) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<NotificationTab>("all");

  const query = useInfiniteQuery({
    queryKey: [...NOTIFICATIONS_QUERY_KEY, "list", tab],
    queryFn: ({ pageParam }) =>
      fetchNotificationsPage({
        unreadOnly: tab === "unread",
        cursor: pageParam,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    initialData:
      tab === "all"
        ? { pages: [initialAll], pageParams: [undefined] }
        : undefined,
    staleTime: 10_000,
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_QUERY_KEY });

  const markOne = useMutation({
    mutationFn: async (notificationId: string) => {
      const result = await markNotificationRead({ notificationId });
      if (!result.ok) throw new Error(result.error.message);
      return result.data;
    },
    onSuccess: invalidate,
    onError: () => toast.error("Gagal menandai notifikasi sebagai dibaca."),
  });

  const markAll = useMutation({
    mutationFn: async () => {
      const result = await markAllNotificationsRead();
      if (!result.ok) throw new Error(result.error.message);
      return result.data;
    },
    onSuccess: async () => {
      toast.success("Semua notifikasi ditandai dibaca.");
      await invalidate();
    },
    onError: () => toast.error("Gagal menandai semua notifikasi."),
  });

  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const unreadCount = query.data?.pages.at(-1)?.unreadCount ?? initialAll.unreadCount;
  const busy = markAll.isPending || markOne.isPending;

  function renderItem(item: NotificationItemView) {
    const href = safeNotificationHref(item.link);
    const unread = item.readAt === null;
    const content = (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium">{item.title}</p>
          {unread ? <Badge variant="secondary">Belum dibaca</Badge> : null}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{item.body}</p>
        <p className="mt-1 text-xs text-muted-foreground" suppressHydrationWarning>
          {formatNotificationDate(item.createdAt)}
        </p>
      </>
    );

    return (
      <li
        key={item.id}
        className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-4"
      >
        <div className="min-w-0 flex-1">
          {href ? (
            <Link
              href={href}
              className="block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                if (unread) markOne.mutate(item.id);
              }}
            >
              {content}
            </Link>
          ) : (
            <div>{content}</div>
          )}
        </div>
        {unread ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => markOne.mutate(item.id)}
            aria-label={`Tandai "${item.title}" sebagai dibaca`}
          >
            Tandai dibaca
          </Button>
        ) : null}
      </li>
    );
  }

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as NotificationTab)}
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList>
          <TabsTrigger value="all">Semua</TabsTrigger>
          <TabsTrigger value="unread">
            Belum dibaca{unreadCount > 0 ? ` (${unreadCount})` : ""}
          </TabsTrigger>
        </TabsList>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={unreadCount === 0 || busy}
          onClick={() => markAll.mutate()}
        >
          <CheckCheck aria-hidden="true" className="size-4" />
          Tandai semua dibaca
        </Button>
      </div>

      <TabsContent value={tab} className="mt-0">
          {query.isPending ? (
            <div className="space-y-3" aria-busy="true" aria-label="Memuat notifikasi">
              {[0, 1, 2].map((index) => (
                <div key={index} className="space-y-2 rounded-xl border border-border p-4">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3.5 w-2/3" />
                  <Skeleton className="h-3 w-24" />
                </div>
              ))}
            </div>
          ) : query.isError && items.length === 0 ? (
            <div
              role="alert"
              className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
            >
              Gagal memuat notifikasi.{" "}
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 font-medium underline"
                onClick={() => void query.refetch()}
              >
                Coba lagi
              </Button>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-12 text-center">
              <Inbox aria-hidden="true" className="size-8 text-muted-foreground" />
              <p className="text-sm font-medium">
                {tab === "unread"
                  ? "Tidak ada notifikasi belum dibaca."
                  : "Belum ada notifikasi."}
              </p>
              <p className="text-sm text-muted-foreground">
                Notifikasi publikasi, approval, dan pengingat akan tampil di sini.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <ul className="space-y-3">{items.map(renderItem)}</ul>
              {query.hasNextPage ? (
                <div className="flex justify-center">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={query.isFetchingNextPage}
                    onClick={() => void query.fetchNextPage()}
                  >
                    {query.isFetchingNextPage ? "Memuat..." : "Muat lebih banyak"}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </TabsContent>
    </Tabs>
  );
}
