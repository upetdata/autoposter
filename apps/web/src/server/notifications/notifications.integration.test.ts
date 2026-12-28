import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import type { NotificationPreference } from "@autoposter/db";
import type { EmailJob } from "@autoposter/queue";
import type { AuthSessionData } from "@/server/auth/guards";
import {
  listNotificationsForUser,
  markAllNotificationsReadForUser,
  markNotificationReadForUser,
  notify,
} from "./service";

loadRootEnv(process.cwd());

const authState = vi.hoisted(() => ({
  session: null as AuthSessionData | null,
  headers: new Headers(),
}));

vi.mock("@/lib/auth", () => ({
  SESSION_ABSOLUTE_DAYS: 30,
  getAuth: () => ({
    api: {
      getSession: async () => authState.session,
      signOut: async () => undefined,
    },
  }),
}));

vi.mock("next/headers", () => ({
  headers: async () => authState.headers,
}));

const { GET } = await import("@/app/api/notifications/route");
const { markAllNotificationsRead, markNotificationRead } = await import(
  "@/server/actions/notifications"
);

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type PrefInput = Partial<
  Pick<
    NotificationPreference,
    | "emailOnPublishFailed"
    | "emailOnReconnect"
    | "emailOnApproval"
    | "emailOnInvite"
    | "emailOnProfileReminder"
  >
>;

function makeSession(userId: string): AuthSessionData {
  const now = Date.now();
  return {
    session: {
      id: randomUUID(),
      token: `token-${userId}`,
      userId,
      createdAt: new Date(now - 60_000),
      expiresAt: new Date(now + 7 * 24 * 60 * 60 * 1000),
    },
    user: {
      id: userId,
      name: "Tester",
      email: "tester@example.test",
      emailVerified: true,
    },
  };
}

function cookieHeaders(workspaceId: string): Headers {
  return new Headers({ cookie: `autoposter.workspace=${workspaceId}` });
}

describeDb("notifikasi T-22 (Postgres nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  async function loadDb() {
    const { getPrisma } = await import("@autoposter/db");
    return getPrisma();
  }

  afterAll(async () => {
    if (createdUserIds.length === 0 && createdWorkspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  beforeEach(() => {
    authState.session = null;
    authState.headers = new Headers();
  });

  async function createUser(
    db: Awaited<ReturnType<typeof loadDb>>,
    label: string,
    pref?: PrefInput,
  ) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `notif-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
        notificationPreference: { create: pref ?? {} },
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function setupWorkspace(label: string) {
    const db = await loadDb();
    const owner = await createUser(db, `${label}owner`);
    const admin = await createUser(db, `${label}admin`);
    const author = await createUser(db, `${label}author`);
    const approver = await createUser(db, `${label}approver`);
    const workspace = await db.workspace.create({
      data: {
        name: `Workspace ${label}`,
        members: {
          create: [
            { userId: owner.id, role: "OWNER" },
            { userId: admin.id, role: "ADMIN" },
            { userId: author.id, role: "EDITOR" },
            { userId: approver.id, role: "APPROVER" },
          ],
        },
      },
    });
    createdWorkspaceIds.push(workspace.id);
    const content = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: author.id,
        kind: "PAGE_POST",
        title: `Promo ${label}`,
        caption: "Diskon 20% hari ini",
        status: "APPROVED",
      },
    });
    return { owner, admin, author, approver, workspace, content };
  }

  function collector() {
    const jobs: EmailJob[] = [];
    return {
      jobs,
      enqueueEmail: async (job: EmailJob) => {
        jobs.push(job);
        return `job-${jobs.length}`;
      },
    };
  }

  const EMAIL_KEY_PATTERN = /^[a-z][a-z0-9-]*\/[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+)*$/;

  it("PUBLISH_FAILED: pembuat konten + Owner/Admin in-app, email hanya bila preferensi aktif", async () => {
    const db = await loadDb();
    const { owner, admin, author, approver, workspace, content } = await setupWorkspace("PF");
    await db.notificationPreference.update({
      where: { userId: admin.id },
      data: { emailOnPublishFailed: false },
    });
    const { jobs, enqueueEmail } = collector();

    const result = await notify(
      {
        workspaceId: workspace.id,
        type: "PUBLISH_FAILED",
        contentId: content.id,
        pageName: "Kopi Nusantara",
        errorMessage: "Token Halaman tidak valid",
      },
      { db, enqueueEmail, appUrl: "https://app.example.test" },
    );

    expect(result).toEqual({ notificationsCreated: 3, emailsEnqueued: 2 });
    const rows = await db.notification.findMany({ where: { workspaceId: workspace.id } });
    expect(rows.map((r) => r.userId).sort()).toEqual([owner.id, admin.id, author.id].sort());
    expect(rows.some((r) => r.userId === approver.id)).toBe(false);

    expect(jobs.map((j) => j.to).sort()).toEqual([owner.email, author.email].sort());
    for (const job of jobs) {
      expect(job.idempotencyKey).toMatch(EMAIL_KEY_PATTERN);
      expect(job.idempotencyKey?.startsWith(`publish-failed/${content.id}/`)).toBe(true);
      expect(job.html).toContain("<!doctype html>");
      expect(job.text).toContain("Token Halaman tidak valid");
      expect(job.subject).toContain("Publikasi gagal");
    }
    expect(JSON.stringify(jobs)).toContain(`https://app.example.test/content/${content.id}`);
  });

  it("PUBLISH_SUCCESS: hanya pembuat konten, in-app saja tanpa email", async () => {
    const db = await loadDb();
    const { author, workspace, content } = await setupWorkspace("PS");
    const { jobs, enqueueEmail } = collector();

    const result = await notify(
      {
        workspaceId: workspace.id,
        type: "PUBLISH_SUCCESS",
        contentId: content.id,
        pageName: "Kopi Nusantara",
      },
      { db, enqueueEmail },
    );

    expect(result).toEqual({ notificationsCreated: 1, emailsEnqueued: 0 });
    expect(jobs).toHaveLength(0);
    const rows = await db.notification.findMany({ where: { workspaceId: workspace.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: author.id,
      type: "PUBLISH_SUCCESS",
      readAt: null,
    });
  });

  it("NEEDS_RECONNECT: Owner/Admin saja dan menghormati emailOnReconnect", async () => {
    const db = await loadDb();
    const { owner, admin, author, approver, workspace } = await setupWorkspace("NR");
    await db.notificationPreference.update({
      where: { userId: owner.id },
      data: { emailOnReconnect: false },
    });
    const { jobs, enqueueEmail } = collector();
    const entityId = randomUUID();

    const result = await notify(
      {
        workspaceId: workspace.id,
        type: "NEEDS_RECONNECT",
        entityId,
        pageName: "Kopi Nusantara",
      },
      { db, enqueueEmail },
    );

    expect(result).toEqual({ notificationsCreated: 2, emailsEnqueued: 1 });
    const rows = await db.notification.findMany({ where: { workspaceId: workspace.id } });
    expect(rows.map((r) => r.userId).sort()).toEqual([owner.id, admin.id].sort());
    expect(rows.some((r) => [author.id, approver.id].includes(r.userId))).toBe(false);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.to).toBe(admin.email);
    expect(jobs[0]?.idempotencyKey?.startsWith(`needs-reconnect/${entityId}/`)).toBe(true);
    expect(jobs[0]?.idempotencyKey).toMatch(EMAIL_KEY_PATTERN);
  });

  it("APPROVAL_REQUESTED: reviewer eligible selain pengaju; emailOnApproval dihormati", async () => {
    const db = await loadDb();
    const { owner, admin, author, approver, workspace, content } = await setupWorkspace("AR");
    await db.notificationPreference.update({
      where: { userId: approver.id },
      data: { emailOnApproval: false },
    });
    const { jobs, enqueueEmail } = collector();

    const result = await notify(
      {
        workspaceId: workspace.id,
        type: "APPROVAL_REQUESTED",
        contentId: content.id,
        submittedById: author.id,
        submitterName: author.name,
      },
      { db, enqueueEmail },
    );

    expect(result).toEqual({ notificationsCreated: 3, emailsEnqueued: 2 });
    const rows = await db.notification.findMany({ where: { workspaceId: workspace.id } });
    expect(rows.map((r) => r.userId).sort()).toEqual([owner.id, admin.id, approver.id].sort());
    expect(rows.some((r) => r.userId === author.id)).toBe(false); // pengaju tidak menerima
    expect(jobs.map((j) => j.to).sort()).toEqual([owner.email, admin.email].sort());
    for (const job of jobs) {
      expect(job.idempotencyKey).toMatch(EMAIL_KEY_PATTERN);
      expect(job.idempotencyKey?.startsWith(`approval-requested/${content.id}/`)).toBe(true);
    }
  });

  it("APPROVAL_DECIDED: hanya pengaju; email mengikuti emailOnApproval", async () => {
    const db = await loadDb();
    const { author, workspace, content } = await setupWorkspace("AD");
    const first = collector();
    const approvalId = randomUUID();

    const firstResult = await notify(
      {
        workspaceId: workspace.id,
        type: "APPROVAL_DECIDED",
        contentId: content.id,
        submittedById: author.id,
        decision: "REJECTED",
        reviewerName: "Owner",
        note: "Perbaiki caption",
        approvalId,
      },
      { db, enqueueEmail: first.enqueueEmail },
    );

    expect(firstResult).toEqual({ notificationsCreated: 1, emailsEnqueued: 1 });
    const rows = await db.notification.findMany({ where: { workspaceId: workspace.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: author.id, type: "APPROVAL_DECIDED" });
    expect(first.jobs).toHaveLength(1);
    expect(first.jobs[0]?.to).toBe(author.email);
    expect(first.jobs[0]?.idempotencyKey).toBe(`approval-decided/${approvalId}/${author.id}`);
    expect(first.jobs[0]?.text).toContain("ditolak");

    await db.notificationPreference.update({
      where: { userId: author.id },
      data: { emailOnApproval: false },
    });
    const second = collector();
    const secondResult = await notify(
      {
        workspaceId: workspace.id,
        type: "APPROVAL_DECIDED",
        contentId: content.id,
        submittedById: author.id,
        decision: "APPROVED",
        approvalId: randomUUID(),
      },
      { db, enqueueEmail: second.enqueueEmail },
    );
    expect(secondResult).toEqual({ notificationsCreated: 1, emailsEnqueued: 0 });
    expect(second.jobs).toHaveLength(0);
  });

  it("PROFILE_REMINDER: mengikuti channel dan preferensi emailOnProfileReminder", async () => {
    const db = await loadDb();
    const { author, workspace, content } = await setupWorkspace("PR");

    const inApp = collector();
    const inAppResult = await notify(
      {
        workspaceId: workspace.id,
        type: "PROFILE_REMINDER",
        reminderId: randomUUID(),
        contentId: content.id,
        channel: "IN_APP",
        phase: "FIRST",
      },
      { db, enqueueEmail: inApp.enqueueEmail },
    );
    expect(inAppResult).toEqual({ notificationsCreated: 1, emailsEnqueued: 0 });
    expect(inApp.jobs).toHaveLength(0);

    const emailOnly = collector();
    const reminderId = randomUUID();
    const emailResult = await notify(
      {
        workspaceId: workspace.id,
        type: "PROFILE_REMINDER",
        reminderId,
        contentId: content.id,
        channel: "EMAIL",
        phase: "FIRST",
      },
      { db, enqueueEmail: emailOnly.enqueueEmail },
    );
    expect(emailResult).toEqual({ notificationsCreated: 0, emailsEnqueued: 1 });
    expect(emailOnly.jobs).toHaveLength(1);
    expect(emailOnly.jobs[0]?.to).toBe(author.email);
    expect(emailOnly.jobs[0]?.idempotencyKey).toBe(
      `profile-reminder/${reminderId}/first-${author.id}`,
    );
    expect(emailOnly.jobs[0]?.idempotencyKey).toMatch(EMAIL_KEY_PATTERN);

    const both = collector();
    const bothResult = await notify(
      {
        workspaceId: workspace.id,
        type: "PROFILE_REMINDER",
        reminderId: randomUUID(),
        contentId: content.id,
        channel: "BOTH",
        phase: "SECOND",
      },
      { db, enqueueEmail: both.enqueueEmail },
    );
    expect(bothResult).toEqual({ notificationsCreated: 1, emailsEnqueued: 1 });

    await db.notificationPreference.update({
      where: { userId: author.id },
      data: { emailOnProfileReminder: false },
    });
    const disabled = collector();
    const disabledResult = await notify(
      {
        workspaceId: workspace.id,
        type: "PROFILE_REMINDER",
        reminderId: randomUUID(),
        contentId: content.id,
        channel: "EMAIL",
        phase: "FIRST",
      },
      { db, enqueueEmail: disabled.enqueueEmail },
    );
    expect(disabledResult).toEqual({ notificationsCreated: 0, emailsEnqueued: 0 });
    expect(disabled.jobs).toHaveLength(0);
  });

  it("WORKSPACE_INVITE: email langsung tanpa baris Notification; prefs & kegagalan enqueue ditangani", async () => {
    const db = await loadDb();
    const { admin, workspace } = await setupWorkspace("WI");
    const { jobs, enqueueEmail } = collector();
    const invitationId = randomUUID();
    const inviteeEmail = `invitee-${randomUUID().slice(0, 8)}@example.test`;

    const result = await notify(
      {
        workspaceId: workspace.id,
        type: "WORKSPACE_INVITE",
        invitationId,
        email: inviteeEmail,
        role: "EDITOR",
        inviteUrl: "https://app.example.test/invite?token=abc",
        inviterName: "Owner",
        expiresAt: new Date("2027-01-04T10:00:00.000Z"),
      },
      { db, enqueueEmail },
    );

    expect(result).toEqual({ notificationsCreated: 0, emailsEnqueued: 1 });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      to: inviteeEmail,
      idempotencyKey: `workspace-invite/${invitationId}`,
    });
    expect(jobs[0]?.html).toContain("<!doctype html>");
    expect(jobs[0]?.text).toContain("https://app.example.test/invite?token=abc");
    const rows = await db.notification.findMany({ where: { workspaceId: workspace.id } });
    expect(rows).toHaveLength(0);

    // Akun yang sudah ada dengan emailOnInvite=false tidak dikirimi email.
    await db.notificationPreference.update({
      where: { userId: admin.id },
      data: { emailOnInvite: false },
    });
    const skipped = collector();
    const skippedResult = await notify(
      {
        workspaceId: workspace.id,
        type: "WORKSPACE_INVITE",
        invitationId: randomUUID(),
        email: admin.email,
        role: "EDITOR",
        inviteUrl: "https://app.example.test/invite?token=xyz",
      },
      { db, enqueueEmail: skipped.enqueueEmail },
    );
    expect(skippedResult).toEqual({ notificationsCreated: 0, emailsEnqueued: 0 });
    expect(skipped.jobs).toHaveLength(0);

    // Kegagalan enqueue tidak menggagalkan alur bisnis (notifikasi tetap tersimpan).
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const failing = await notify(
        {
          workspaceId: workspace.id,
          type: "NEEDS_RECONNECT",
          entityId: randomUUID(),
          pageName: "Kopi",
        },
        {
          db,
          enqueueEmail: async () => {
            throw new Error("redis down");
          },
        },
      );
      expect(failing.notificationsCreated).toBe(2);
      expect(failing.emailsEnqueued).toBe(0);
    } finally {
      errorSpy.mockRestore();
    }
  });

  describe("query, API & aksi notifikasi (isolasi + idempotensi)", () => {
    async function seedNotifications() {
      const db = await loadDb();
      const wsA = await setupWorkspace("QA");
      const wsB = await setupWorkspace("QB");
      const prefix = randomUUID().slice(0, 8);
      const base = Date.parse("2026-12-28T10:00:00.000Z");

      const create = (data: {
        workspaceId: string;
        userId: string;
        title: string;
        createdAt: Date;
        readAt?: Date | null;
        link?: string | null;
      }) =>
        db.notification.create({
          data: {
            workspaceId: data.workspaceId,
            userId: data.userId,
            type: "PUBLISH_SUCCESS",
            title: data.title,
            body: `Body ${data.title}`,
            link: data.link ?? "/content/x",
            readAt: data.readAt ?? null,
            createdAt: data.createdAt,
          },
        });

      const author1 = await create({
        workspaceId: wsA.workspace.id,
        userId: wsA.author.id,
        title: `A1 ${prefix}`,
        createdAt: new Date(base),
        readAt: new Date(base + 60_000),
      });
      const author2 = await create({
        workspaceId: wsA.workspace.id,
        userId: wsA.author.id,
        title: `A2 ${prefix}`,
        createdAt: new Date(base + 60_000),
      });
      const author3 = await create({
        workspaceId: wsA.workspace.id,
        userId: wsA.author.id,
        title: `A3 ${prefix}`,
        createdAt: new Date(base + 120_000),
      });
      const ownerA = await create({
        workspaceId: wsA.workspace.id,
        userId: wsA.owner.id,
        title: `OA ${prefix}`,
        createdAt: new Date(base + 180_000),
      });
      const authorOtherWorkspace = await create({
        workspaceId: wsB.workspace.id,
        userId: wsA.author.id,
        title: `AX ${prefix}`,
        createdAt: new Date(base + 240_000),
      });
      return {
        db,
        wsA,
        wsB,
        author1,
        author2,
        author3,
        ownerA,
        authorOtherWorkspace,
      };
    }

    it("listNotificationsForUser: cursor pagination, unreadOnly, unreadCount, isolasi user & workspace", async () => {
      const { wsA, author1, author2, author3, ownerA, authorOtherWorkspace } =
        await seedNotifications();

      const firstPage = await listNotificationsForUser({
        workspaceId: wsA.workspace.id,
        userId: wsA.author.id,
        limit: 2,
      });
      expect(firstPage.items.map((n) => n.id)).toEqual([author3.id, author2.id]);
      expect(firstPage.nextCursor).toBe(author2.id);
      expect(firstPage.unreadCount).toBe(2);
      expect(firstPage.items.some((n) => n.id === ownerA.id)).toBe(false);
      expect(firstPage.items.some((n) => n.id === authorOtherWorkspace.id)).toBe(false);

      const secondPage = await listNotificationsForUser({
        workspaceId: wsA.workspace.id,
        userId: wsA.author.id,
        limit: 2,
        cursor: firstPage.nextCursor ?? undefined,
      });
      expect(secondPage.items.map((n) => n.id)).toEqual([author1.id]);
      expect(secondPage.nextCursor).toBeNull();
      expect(secondPage.unreadCount).toBe(2);

      const unread = await listNotificationsForUser({
        workspaceId: wsA.workspace.id,
        userId: wsA.author.id,
        unreadOnly: true,
      });
      expect(unread.items.map((n) => n.id)).toEqual([author3.id, author2.id]);
      expect(unread.unreadCount).toBe(2);

      const defaultLimit = await listNotificationsForUser({
        workspaceId: wsA.workspace.id,
        userId: wsA.author.id,
      });
      expect(defaultLimit.items).toHaveLength(3);

      await expect(
        listNotificationsForUser({
          workspaceId: wsA.workspace.id,
          userId: wsA.author.id,
          cursor: "bukan-uuid",
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      await expect(
        listNotificationsForUser({
          workspaceId: wsA.workspace.id,
          userId: wsA.author.id,
          cursor: ownerA.id,
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      await expect(
        listNotificationsForUser({
          workspaceId: wsA.workspace.id,
          userId: wsA.author.id,
          limit: 51,
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    });

    it("GET /api/notifications: hanya user login di workspace aktif; 401/403/400 benar", async () => {
      const { db, wsA, wsB, author1, author2, author3, ownerA, authorOtherWorkspace } =
        await seedNotifications();

      authState.session = makeSession(wsA.author.id);
      authState.headers = cookieHeaders(wsA.workspace.id);

      const response = await GET(
        new Request("http://localhost:3000/api/notifications?limit=2", {
          headers: { cookie: `autoposter.workspace=${wsA.workspace.id}` },
        }),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = (await response.json()) as {
        items: Array<{ id: string; title: string }>;
        nextCursor: string | null;
        unreadCount: number;
      };
      expect(body.items.map((item) => item.id)).toEqual([author3.id, author2.id]);
      expect(body.nextCursor).toBe(author2.id);
      expect(body.unreadCount).toBe(2);
      expect(JSON.stringify(body)).not.toContain(ownerA.title);
      expect(JSON.stringify(body)).not.toContain(authorOtherWorkspace.title);

      // Query kosong (unreadOnly=&cursor=) memakai default; unreadOnly=true memfilter.
      const emptyParams = await GET(
        new Request("http://localhost:3000/api/notifications?unreadOnly=&cursor=", {
          headers: { cookie: `autoposter.workspace=${wsA.workspace.id}` },
        }),
      );
      expect(emptyParams.status).toBe(200);
      const emptyBody = (await emptyParams.json()) as { items: Array<{ id: string }> };
      expect(emptyBody.items).toHaveLength(3);

      const unreadResponse = await GET(
        new Request("http://localhost:3000/api/notifications?unreadOnly=true", {
          headers: { cookie: `autoposter.workspace=${wsA.workspace.id}` },
        }),
      );
      const unreadBody = (await unreadResponse.json()) as {
        items: Array<{ id: string }>;
        unreadCount: number;
      };
      expect(unreadBody.items.map((item) => item.id)).toEqual([author3.id, author2.id]);
      expect(unreadBody.unreadCount).toBe(2);

      // User lain (Owner) hanya melihat notifikasinya sendiri.
      authState.session = makeSession(wsA.owner.id);
      authState.headers = cookieHeaders(wsA.workspace.id);
      const ownerResponse = await GET(
        new Request("http://localhost:3000/api/notifications", {
          headers: { cookie: `autoposter.workspace=${wsA.workspace.id}` },
        }),
      );
      const ownerBody = (await ownerResponse.json()) as { items: Array<{ id: string }> };
      expect(ownerBody.items.map((item) => item.id)).toEqual([ownerA.id]);

      // User bukan anggota workspace aktif ditolak 403.
      authState.session = makeSession(wsA.author.id);
      authState.headers = cookieHeaders(wsB.workspace.id);
      const forbidden = await GET(
        new Request("http://localhost:3000/api/notifications", {
          headers: { cookie: `autoposter.workspace=${wsB.workspace.id}` },
        }),
      );
      expect(forbidden.status).toBe(403);
      const forbiddenBody = (await forbidden.json()) as { error: { code: string } };
      expect(forbiddenBody.error.code).toBe("FORBIDDEN");

      // Parameter tidak valid -> 400.
      const badQuery = await GET(
        new Request("http://localhost:3000/api/notifications?unreadOnly=maybe", {
          headers: { cookie: `autoposter.workspace=${wsA.workspace.id}` },
        }),
      );
      expect(badQuery.status).toBe(400);
      const badLimit = await GET(
        new Request("http://localhost:3000/api/notifications?limit=51", {
          headers: { cookie: `autoposter.workspace=${wsA.workspace.id}` },
        }),
      );
      expect(badLimit.status).toBe(400);

      // Tanpa sesi -> 401.
      authState.session = null;
      const unauth = await GET(
        new Request("http://localhost:3000/api/notifications", {
          headers: { cookie: `autoposter.workspace=${wsA.workspace.id}` },
        }),
      );
      expect(unauth.status).toBe(401);

      // Notifikasi workspace lain milik user yang sama tidak ikut terbaca.
      const wsBList = await listNotificationsForUser({
        workspaceId: wsB.workspace.id,
        userId: wsA.author.id,
      });
      expect(wsBList.items.map((n) => n.id)).toEqual([authorOtherWorkspace.id]);
      expect(wsBList.items.some((n) => n.id === author1.id)).toBe(false);

      const dbAuthor = await db.notification.findUnique({ where: { id: author1.id } });
      expect(dbAuthor?.userId).toBe(wsA.author.id);
    });

    it("markNotificationRead: hanya pemilik, idempoten, dan tidak menyentuh user/workspace lain", async () => {
      const { db, wsA, wsB, author2, ownerA, authorOtherWorkspace } = await seedNotifications();

      authState.session = makeSession(wsA.author.id);
      authState.headers = cookieHeaders(wsA.workspace.id);

      const first = await markNotificationRead({ notificationId: author2.id });
      expect(first.ok).toBe(true);
      if (!first.ok) throw new Error("expect ok");
      expect(first.data.alreadyRead).toBe(false);
      const firstReadAt = first.data.readAt;
      expect(
        (await db.notification.findUnique({ where: { id: author2.id } }))?.readAt,
      ).not.toBeNull();

      const second = await markNotificationRead({ notificationId: author2.id });
      expect(second.ok).toBe(true);
      if (!second.ok) throw new Error("expect ok");
      expect(second.data.alreadyRead).toBe(true);
      expect(second.data.readAt).toEqual(firstReadAt);

      // Notifikasi user lain di workspace yang sama ditolak tanpa mengubah apa pun.
      const otherUser = await markNotificationRead({ notificationId: ownerA.id });
      expect(otherUser).toMatchObject({ ok: false, error: { code: "NOTIFICATION_NOT_FOUND" } });
      expect((await db.notification.findUnique({ where: { id: ownerA.id } }))?.readAt).toBeNull();

      // Notifikasi milik user yang sama tetapi di workspace lain ditolak.
      const otherWorkspace = await markNotificationRead({
        notificationId: authorOtherWorkspace.id,
      });
      expect(otherWorkspace).toMatchObject({
        ok: false,
        error: { code: "NOTIFICATION_NOT_FOUND" },
      });
      expect(
        (await db.notification.findUnique({ where: { id: authorOtherWorkspace.id } }))?.readAt,
      ).toBeNull();

      const invalid = await markNotificationRead({ notificationId: "bukan-uuid" });
      expect(invalid).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });

      // Service level juga menolak lintas user/workspace.
      await expect(
        markNotificationReadForUser({
          workspaceId: wsA.workspace.id,
          userId: wsA.author.id,
          notificationId: ownerA.id,
        }),
      ).rejects.toMatchObject({ code: "NOTIFICATION_NOT_FOUND" });
      await expect(
        markNotificationReadForUser({
          workspaceId: wsB.workspace.id,
          userId: wsA.author.id,
          notificationId: author2.id,
        }),
      ).rejects.toMatchObject({ code: "NOTIFICATION_NOT_FOUND" });
    });

    it("markAllNotificationsRead & markAllNotificationsReadForUser: idempoten dan terisolasi", async () => {
      const { db, wsA, author1, author3, ownerA, authorOtherWorkspace } =
        await seedNotifications();

      authState.session = makeSession(wsA.author.id);
      authState.headers = cookieHeaders(wsA.workspace.id);

      const first = await markAllNotificationsRead();
      expect(first).toEqual({ ok: true, data: { updated: 2 } }); // author1 sudah dibaca, author2/3 belum
      const second = await markAllNotificationsRead();
      expect(second).toEqual({ ok: true, data: { updated: 0 } });

      expect((await db.notification.findUnique({ where: { id: author1.id } }))?.readAt).not.toBeNull();
      expect((await db.notification.findUnique({ where: { id: author3.id } }))?.readAt).not.toBeNull();
      expect((await db.notification.findUnique({ where: { id: ownerA.id } }))?.readAt).toBeNull();
      expect(
        (await db.notification.findUnique({ where: { id: authorOtherWorkspace.id } }))?.readAt,
      ).toBeNull();

      const direct = await markAllNotificationsReadForUser({
        workspaceId: wsA.workspace.id,
        userId: wsA.owner.id,
      });
      expect(direct.updated).toBe(1);

      // Tanpa sesi -> UNAUTHENTICATED.
      authState.session = null;
      const unauth = await markAllNotificationsRead();
      expect(unauth).toMatchObject({ ok: false, error: { code: "UNAUTHENTICATED" } });
    });
  });
});
