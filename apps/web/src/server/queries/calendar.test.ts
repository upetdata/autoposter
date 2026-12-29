import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import type { AuthSessionData } from "@/server/auth/guards";

const authState = vi.hoisted(() => ({
  session: null as AuthSessionData | null,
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
  headers: async () => new Headers(),
}));

import { GET } from "@/app/api/calendar/route";
import { getCalendarItems } from "./calendar";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

function makeSession(user: { id: string; name: string; email: string }): AuthSessionData {
  const now = Date.now();
  return {
    session: {
      id: randomUUID(),
      token: `token-${user.id}`,
      userId: user.id,
      createdAt: new Date(now - 60_000),
      expiresAt: new Date(now + 7 * 24 * 60 * 60 * 1000),
    },
    user: { id: user.id, name: user.name, email: user.email, emailVerified: true },
  };
}

describeDb("query & API calendar T-51 (Postgres nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  beforeEach(() => {
    authState.session = null;
  });

  afterAll(async () => {
    if (createdUserIds.length === 0 && createdWorkspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  async function createWorkspace(
    db: Db,
    label: string,
    options: { timezone?: string; role?: "OWNER" | "ADMIN" | "EDITOR" | "APPROVER" } = {},
  ) {
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: `Owner ${label} ${suffix}`,
        email: `calendar-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    createdUserIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `Calendar ${label}`,
        timezone: options.timezone ?? "Asia/Jakarta",
        members: { create: { userId: owner.id, role: options.role ?? "OWNER" } },
      },
    });
    createdWorkspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  async function createPage(db: Db, workspaceId: string, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const meta = await db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId: `fb-${suffix}`,
        fbUserName: `Meta ${label}`,
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId,
        metaAccountId: meta.id,
        fbPageId: `page-${suffix}`,
        name: `Halaman ${label}`,
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
    return page;
  }

  async function createContent(
    db: Db,
    workspaceId: string,
    authorId: string,
    options: { kind?: "PAGE_POST" | "PROFILE_POST"; title?: string; deleted?: boolean } = {},
  ) {
    return db.content.create({
      data: {
        workspaceId,
        authorId,
        kind: options.kind ?? "PAGE_POST",
        title: options.title ?? "Konten kalender",
        ...(options.deleted ? { deletedAt: new Date() } : {}),
      },
    });
  }

  async function createSchedule(
    db: Db,
    input: {
      workspaceId: string;
      contentId: string;
      pageId: string;
      scheduledFor: Date;
      status?: "SCHEDULED" | "PROCESSING" | "PUBLISHED" | "FAILED";
      uncertain?: boolean;
    },
  ) {
    return db.pageSchedule.create({
      data: {
        workspaceId: input.workspaceId,
        contentId: input.contentId,
        pageId: input.pageId,
        scheduledFor: input.scheduledFor,
        status: input.status ?? "SCHEDULED",
        uncertain: input.uncertain ?? false,
      },
    });
  }

  it("memvalidasi rentang 62 hari dan menafsirkan ISO tanpa offset di zona workspace", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Range");
    const page = await createPage(db, workspace.id, "Range");
    const content = await createContent(db, workspace.id, owner.id, { title: "Konten Range" });
    await createSchedule(db, {
      workspaceId: workspace.id,
      contentId: content.id,
      pageId: page.id,
      scheduledFor: new Date("2026-12-28T10:00:00.000Z"),
    });

    const naive = await getCalendarItems({
      workspaceId: workspace.id,
      timeZone: "Asia/Jakarta",
      from: "2026-12-28T00:00",
      to: "2026-12-28T23:59",
    });
    expect(naive.from).toBe("2026-12-27T17:00:00.000Z");
    expect(naive.to).toBe("2026-12-28T16:59:00.000Z");
    expect(naive.timezone).toBe("Asia/Jakarta");
    expect(naive.items).toHaveLength(1);
    expect(naive.items[0]).toMatchObject({
      type: "PAGE_SCHEDULE",
      contentTitle: "Konten Range",
      pageName: "Halaman Range",
      scheduledFor: "2026-12-28T10:00:00.000Z",
    });

    const exact = await getCalendarItems({
      workspaceId: workspace.id,
      timeZone: "Asia/Jakarta",
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-03-04T00:00:00.000Z",
    });
    expect(exact.items).toHaveLength(0);

    await expect(
      getCalendarItems({
        workspaceId: workspace.id,
        timeZone: "Asia/Jakarta",
        from: "2026-01-01T00:00:00.000Z",
        to: "2026-03-04T00:00:00.001Z",
      }),
    ).rejects.toMatchObject({ code: "CALENDAR_RANGE_TOO_LARGE" });

    await expect(
      getCalendarItems({
        workspaceId: workspace.id,
        timeZone: "Asia/Jakarta",
        from: "2026-02-31T10:00",
        to: "2026-03-02T10:00",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    await expect(
      getCalendarItems({
        workspaceId: workspace.id,
        timeZone: "Asia/Jakarta",
        from: "2026-03-02T10:00:00.000Z",
        to: "2026-03-02T10:00:00.000Z",
      }),
    ).rejects.toMatchObject({ code: "INVALID_TIME_RANGE" });
  });

  it("mengisolasi workspace, menyembunyikan konten soft-deleted, dan menyertakan ProfileReminder", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "IsolasiA");
    const b = await createWorkspace(db, "IsolasiB");
    const pageA = await createPage(db, a.workspace.id, "A");
    const pageB = await createPage(db, b.workspace.id, "B");

    const scheduleContent = await createContent(db, a.workspace.id, a.owner.id, {
      title: "Terjadwal A",
    });
    const schedule = await createSchedule(db, {
      workspaceId: a.workspace.id,
      contentId: scheduleContent.id,
      pageId: pageA.id,
      scheduledFor: new Date("2026-12-28T10:00:00.000Z"),
      status: "PROCESSING",
      uncertain: true,
    });

    const deletedContent = await createContent(db, a.workspace.id, a.owner.id, {
      title: "Terhapus",
      deleted: true,
    });
    await createSchedule(db, {
      workspaceId: a.workspace.id,
      contentId: deletedContent.id,
      pageId: pageA.id,
      scheduledFor: new Date("2026-12-28T10:00:00.000Z"),
    });

    const profileContent = await createContent(db, a.workspace.id, a.owner.id, {
      kind: "PROFILE_POST",
      title: "Pengingat Profil",
      deleted: false,
    });
    const reminder = await db.profileReminder.create({
      data: {
        workspaceId: a.workspace.id,
        contentId: profileContent.id,
        remindAt: new Date("2026-12-28T09:00:00.000Z"),
      },
    });

    const pagePostWithReminder = await createContent(db, a.workspace.id, a.owner.id, {
      kind: "PAGE_POST",
      title: "Bukan Profil",
    });
    await db.profileReminder.create({
      data: {
        workspaceId: a.workspace.id,
        contentId: pagePostWithReminder.id,
        remindAt: new Date("2026-12-28T09:15:00.000Z"),
      },
    });

    const otherContent = await createContent(db, b.workspace.id, b.owner.id, {
      title: "Rahasia B",
    });
    await createSchedule(db, {
      workspaceId: b.workspace.id,
      contentId: otherContent.id,
      pageId: pageB.id,
      scheduledFor: new Date("2026-12-28T10:00:00.000Z"),
    });
    const otherProfile = await createContent(db, b.workspace.id, b.owner.id, {
      kind: "PROFILE_POST",
      title: "Pengingat B",
    });
    await db.profileReminder.create({
      data: {
        workspaceId: b.workspace.id,
        contentId: otherProfile.id,
        remindAt: new Date("2026-12-28T09:00:00.000Z"),
      },
    });

    const result = await getCalendarItems({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
      from: "2026-12-27T17:00:00.000Z",
      to: "2026-12-28T16:59:00.000Z",
    });

    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toEqual({
      type: "PROFILE_REMINDER",
      id: reminder.id,
      contentId: profileContent.id,
      contentTitle: "Pengingat Profil",
      contentStatus: "DRAFT",
      remindAt: "2026-12-28T09:00:00.000Z",
      status: "SCHEDULED",
    });
    expect(result.items[1]).toMatchObject({
      type: "PAGE_SCHEDULE",
      id: schedule.id,
      contentId: scheduleContent.id,
      contentTitle: "Terjadwal A",
      contentStatus: "DRAFT",
      pageId: pageA.id,
      pageName: "Halaman A",
      scheduledFor: "2026-12-28T10:00:00.000Z",
      status: "PROCESSING",
      uncertain: true,
    });
  });

  it("menerapkan filter pageId dan status", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Filter");
    const pageOne = await createPage(db, workspace.id, "Satu");
    const pageTwo = await createPage(db, workspace.id, "Dua");
    const content = await createContent(db, workspace.id, owner.id, { title: "Konten Filter" });
    const failedContent = await createContent(db, workspace.id, owner.id, {
      title: "Konten Filter Gagal",
    });
    const when = new Date("2026-12-28T10:00:00.000Z");

    await createSchedule(db, {
      workspaceId: workspace.id,
      contentId: content.id,
      pageId: pageOne.id,
      scheduledFor: when,
      status: "SCHEDULED",
    });
    const failed = await createSchedule(db, {
      workspaceId: workspace.id,
      contentId: failedContent.id,
      pageId: pageOne.id,
      scheduledFor: when,
      status: "FAILED",
    });
    const contentTwo = await createContent(db, workspace.id, owner.id, { title: "Konten Filter 2" });
    await createSchedule(db, {
      workspaceId: workspace.id,
      contentId: contentTwo.id,
      pageId: pageOne.id,
      scheduledFor: new Date("2026-12-28T11:00:00.000Z"),
      status: "SCHEDULED",
    });
    const pageTwoContent = await createContent(db, workspace.id, owner.id, {
      title: "Konten Halaman Dua",
    });
    await createSchedule(db, {
      workspaceId: workspace.id,
      contentId: pageTwoContent.id,
      pageId: pageTwo.id,
      scheduledFor: when,
      status: "SCHEDULED",
    });
    const profileContent = await createContent(db, workspace.id, owner.id, {
      kind: "PROFILE_POST",
      title: "Pengingat Filter",
    });
    await db.profileReminder.create({
      data: {
        workspaceId: workspace.id,
        contentId: profileContent.id,
        remindAt: when,
      },
    });

    const base = {
      workspaceId: workspace.id,
      timeZone: "Asia/Jakarta",
      from: "2026-12-28T00:00:00.000Z",
      to: "2026-12-28T23:59:00.000Z",
    };

    const all = await getCalendarItems(base);
    expect(all.items).toHaveLength(5);

    const byPage = await getCalendarItems({ ...base, pageId: pageOne.id });
    expect(byPage.items).toHaveLength(3);
    expect(byPage.items.every((item) => item.type === "PAGE_SCHEDULE")).toBe(true);
    expect(byPage.items.every((item) => item.pageId === pageOne.id)).toBe(true);

    const byStatus = await getCalendarItems({ ...base, status: "FAILED" });
    expect(byStatus.items).toHaveLength(1);
    expect(byStatus.items[0]).toMatchObject({
      type: "PAGE_SCHEDULE",
      id: failed.id,
      status: "FAILED",
    });

    const both = await getCalendarItems({
      ...base,
      pageId: pageOne.id,
      status: "SCHEDULED",
    });
    expect(both.items).toHaveLength(2);
    expect(both.items.every((item) => item.status === "SCHEDULED")).toBe(true);

    const pageTwoItems = await getCalendarItems({ ...base, pageId: pageTwo.id });
    expect(pageTwoItems.items).toHaveLength(1);
    expect(pageTwoItems.items[0]?.pageId).toBe(pageTwo.id);
  });

  it("GET /api/calendar mengembalikan data workspace aktif dan menolak input tidak valid", async () => {
    const db = await loadDb();
    const own = await createWorkspace(db, "Route");
    const other = await createWorkspace(db, "RouteOther");
    const page = await createPage(db, own.workspace.id, "Route");
    const content = await createContent(db, own.workspace.id, own.owner.id, {
      title: "Konten Route",
    });
    await createSchedule(db, {
      workspaceId: own.workspace.id,
      contentId: content.id,
      pageId: page.id,
      scheduledFor: new Date("2026-12-28T10:00:00.000Z"),
    });

    const otherPage = await createPage(db, other.workspace.id, "Other");
    const otherContent = await createContent(db, other.workspace.id, other.owner.id, {
      title: "Konten Workspace Lain",
    });
    await createSchedule(db, {
      workspaceId: other.workspace.id,
      contentId: otherContent.id,
      pageId: otherPage.id,
      scheduledFor: new Date("2026-12-28T10:00:00.000Z"),
    });

    function request(query: string, cookieWorkspaceId?: string) {
      const headers = new Headers();
      if (cookieWorkspaceId) {
        headers.set("cookie", `autoposter.workspace=${cookieWorkspaceId}`);
      }
      return new Request(`http://localhost/api/calendar?${query}`, { headers });
    }

    const unauthenticated = await GET(
      request("from=2026-12-28T00:00:00.000Z&to=2026-12-29T00:00:00.000Z"),
    );
    expect(unauthenticated.status).toBe(401);
    expect((await unauthenticated.json()).error.code).toBe("UNAUTHENTICATED");

    authState.session = makeSession(own.owner);
    const ok = await GET(
      request(
        "from=2026-12-28T00:00&to=2026-12-28T23:59",
        own.workspace.id,
      ),
    );
    expect(ok.status).toBe(200);
    const okBody = await ok.json();
    expect(okBody.timezone).toBe("Asia/Jakarta");
    expect(okBody.from).toBe("2026-12-27T17:00:00.000Z");
    expect(okBody.items).toHaveLength(1);
    expect(okBody.items[0].contentTitle).toBe("Konten Route");

    const tooLarge = await GET(
      request(
        "from=2026-01-01T00:00:00.000Z&to=2026-03-05T00:00:00.000Z",
        own.workspace.id,
      ),
    );
    expect(tooLarge.status).toBe(400);
    expect((await tooLarge.json()).error.code).toBe("CALENDAR_RANGE_TOO_LARGE");

    const missingFrom = await GET(request("to=2026-12-29T00:00:00.000Z", own.workspace.id));
    expect(missingFrom.status).toBe(400);
    expect((await missingFrom.json()).error.code).toBe("VALIDATION_ERROR");

    const invalidStatus = await GET(
      request(
        "from=2026-12-28T00:00:00.000Z&to=2026-12-29T00:00:00.000Z&status=NOPE",
        own.workspace.id,
      ),
    );
    expect(invalidStatus.status).toBe(400);
    expect((await invalidStatus.json()).error.code).toBe("VALIDATION_ERROR");

    const nonMember = await GET(
      request(
        "from=2026-12-28T00:00:00.000Z&to=2026-12-29T00:00:00.000Z",
        other.workspace.id,
      ),
    );
    expect(nonMember.status).toBe(403);
    expect((await nonMember.json()).error.code).toBe("FORBIDDEN");
  });
});
