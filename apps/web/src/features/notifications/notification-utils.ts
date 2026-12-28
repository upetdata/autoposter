import type { NotificationType } from "@autoposter/core";

export interface NotificationItemView {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPageView {
  items: NotificationItemView[];
  nextCursor: string | null;
  unreadCount: number;
}

export interface NotificationItemSource {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export function toNotificationItemView(item: NotificationItemSource): NotificationItemView {
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    body: item.body,
    link: item.link,
    readAt: item.readAt ? item.readAt.toISOString() : null,
    createdAt: item.createdAt.toISOString(),
  };
}

export function toNotificationPageView(page: {
  items: NotificationItemSource[];
  nextCursor: string | null;
  unreadCount: number;
}): NotificationPageView {
  return {
    items: page.items.map(toNotificationItemView),
    nextCursor: page.nextCursor,
    unreadCount: page.unreadCount,
  };
}

/** Hanya izinkan path internal agar link notifikasi tidak bisa dipakai open redirect. */
export function safeNotificationHref(link: string | null | undefined): string | null {
  if (!link) return null;
  if (!link.startsWith("/") || link.startsWith("//")) return null;
  return link;
}

export function formatNotificationDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("id-ID", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return iso;
  }
}

export function unreadBadgeLabel(count: number): string {
  return count > 99 ? "99+" : String(count);
}
