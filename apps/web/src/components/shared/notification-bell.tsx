"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  formatNotificationDate,
  safeNotificationHref,
  unreadBadgeLabel,
  type NotificationItemView,
  type NotificationPageView,
} from "@/features/notifications/notification-utils";
import { markAllNotificationsRead, markNotificationRead } from "@/server/actions/notifications";

const NOTIFICATIONS_QUERY_KEY = ["notifications"] as const;

async function fetchUnreadNotifications(): Promise<NotificationPageView> {
  const response = await fetch("/api/notifications?unreadOnly=true&limit=5", {
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error("Gagal memuat notifikasi.");
  return (await response.json()) as NotificationPageView;
}

export function NotificationBell() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: [...NOTIFICATIONS_QUERY_KEY, "bell"],
    queryFn: fetchUnreadNotifications,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
    retry: false,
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

  const unreadCount = query.data?.unreadCount ?? 0;
  const items = query.data?.items ?? [];
  const busy = markAll.isPending || markOne.isPending;

  function openItem(item: NotificationItemView) {
    if (!item.readAt) markOne.mutate(item.id);
    const href = safeNotificationHref(item.link);
    if (href) router.push(href);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={
            unreadCount > 0
              ? `Notifikasi, ${unreadCount} belum dibaca`
              : "Notifikasi, tidak ada yang belum dibaca"
          }
        >
          <Bell aria-hidden="true" className="size-5" />
          {unreadCount > 0 ? (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-destructive-foreground"
            >
              {unreadBadgeLabel(unreadCount)}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <div className="flex items-center justify-between gap-2 px-2 py-1.5">
          <DropdownMenuLabel className="p-0 text-sm font-semibold">
            Notifikasi
          </DropdownMenuLabel>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs"
            disabled={unreadCount === 0 || busy}
            onClick={() => markAll.mutate()}
          >
            Tandai semua dibaca
          </Button>
        </div>
        <DropdownMenuSeparator />
        {query.isPending ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">Memuat notifikasi...</p>
        ) : query.isError ? (
          <div className="space-y-2 px-2 py-3">
            <p role="alert" className="text-sm text-destructive">
              Gagal memuat notifikasi.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
            >
              Coba lagi
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">
            Tidak ada notifikasi belum dibaca.
          </p>
        ) : (
          items.map((item) => (
            <DropdownMenuItem
              key={item.id}
              className="flex flex-col items-start gap-0.5 py-2"
              onSelect={(event) => {
                event.preventDefault();
                openItem(item);
              }}
            >
              <span className="w-full truncate text-sm font-medium">{item.title}</span>
              <span className="line-clamp-2 w-full text-xs text-muted-foreground">
                {item.body}
              </span>
              <span className="text-[11px] text-muted-foreground" suppressHydrationWarning>
                {formatNotificationDate(item.createdAt)}
              </span>
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/notifications" className="justify-center text-sm font-medium">
            Lihat semua notifikasi
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
