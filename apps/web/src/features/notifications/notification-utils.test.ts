import { describe, expect, it } from "vitest";
import {
  safeNotificationHref,
  toNotificationItemView,
  toNotificationPageView,
  unreadBadgeLabel,
} from "./notification-utils";

describe("utils notifikasi T-28", () => {
  it("safeNotificationHref mengizinkan path internal dan menolak link berbahaya", () => {
    for (const href of [
      "/content/abc",
      "/pages",
      "/approvals",
      "/settings",
      "/notifications?tab=unread",
    ]) {
      expect(safeNotificationHref(href)).toBe(href);
    }
    expect(safeNotificationHref("https://evil.example/phish")).toBeNull();
    expect(safeNotificationHref("//evil.example")).toBeNull();
    expect(safeNotificationHref("javascript:alert(1)")).toBeNull();
    expect(safeNotificationHref("")).toBeNull();
    expect(safeNotificationHref(null)).toBeNull();
    expect(safeNotificationHref(undefined)).toBeNull();
  });

  it("mengubah Date menjadi ISO string untuk dikirim ke client", () => {
    const createdAt = new Date("2026-12-28T03:04:05.000Z");
    const readAt = new Date("2026-12-28T04:00:00.000Z");
    const page = toNotificationPageView({
      items: [
        {
          id: "n-1",
          type: "PUBLISH_FAILED",
          title: "Publikasi gagal",
          body: "Halaman menolak konten.",
          link: "/content/c-1",
          readAt,
          createdAt,
        },
        {
          id: "n-2",
          type: "APPROVAL_REQUESTED",
          title: "Approval baru",
          body: "Konten menunggu persetujuan.",
          link: "/approvals",
          readAt: null,
          createdAt,
        },
      ],
      nextCursor: "n-2",
      unreadCount: 1,
    });

    expect(page.nextCursor).toBe("n-2");
    expect(page.unreadCount).toBe(1);
    expect(page.items[0]).toMatchObject({
      id: "n-1",
      link: "/content/c-1",
      createdAt: createdAt.toISOString(),
      readAt: readAt.toISOString(),
    });
    expect(page.items[1]?.readAt).toBeNull();
    expect(
      toNotificationItemView({
        id: "n-3",
        type: "PROFILE_REMINDER",
        title: "Pengingat",
        body: "Waktunya posting manual.",
        link: null,
        readAt: null,
        createdAt,
      }),
    ).toEqual({
      id: "n-3",
      type: "PROFILE_REMINDER",
      title: "Pengingat",
      body: "Waktunya posting manual.",
      link: null,
      readAt: null,
      createdAt: createdAt.toISOString(),
    });
  });

  it("badge unread dipendekkan di atas 99", () => {
    expect(unreadBadgeLabel(0)).toBe("0");
    expect(unreadBadgeLabel(12)).toBe("12");
    expect(unreadBadgeLabel(99)).toBe("99");
    expect(unreadBadgeLabel(120)).toBe("99+");
  });
});
