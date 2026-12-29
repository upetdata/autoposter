import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { listContentFilterPages, listContentForWorkspace } from "./content";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeDb("query /content T-44 (Postgres nyata)", () => {
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  afterAll(async () => {
    if (userIds.length === 0 && workspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function createWorkspace(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: `Author ${label}`,
        email: `content-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `Content ${label} ${suffix}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  async function createPage(db: Db, workspaceId: string, name: string) {
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId: `fb-${suffix}`,
        fbUserName: `Meta ${name}`,
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
      },
    });
    return db.facebookPage.create({
      data: {
        workspaceId,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name,
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
  }

  async function createContent(
    db: Db,
    args: {
      workspaceId: string;
      authorId: string;
      title: string;
      kind?: "PAGE_POST" | "PROFILE_POST";
      status?: "DRAFT" | "PENDING_APPROVAL" | "PUBLISHED";
      updatedAt: Date;
      deletedAt?: Date | null;
    },
  ) {
    const content = await db.content.create({
      data: {
        workspaceId: args.workspaceId,
        authorId: args.authorId,
        kind: args.kind ?? "PAGE_POST",
        title: args.title,
        status: args.status ?? "DRAFT",
        deletedAt: args.deletedAt ?? null,
      },
    });
    await db.content.update({
      where: { id: content.id },
      data: { updatedAt: args.updatedAt },
    });
    return content;
  }

  it("daftar hanya workspace sendiri, tanpa soft-deleted, urut updatedAt desc, ada jadwal terdekat & nama pembuat", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "ListA");
    const b = await createWorkspace(db, "ListB");
    const pageA = await createPage(db, a.workspace.id, "Halaman A");
    const pageB = await createPage(db, b.workspace.id, "Halaman B");

    const older = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: a.owner.id,
      title: "Lama",
      updatedAt: new Date("2026-12-28T01:00:00.000Z"),
    });
    const newer = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: a.owner.id,
      title: "Baru",
      kind: "PROFILE_POST",
      status: "PENDING_APPROVAL",
      updatedAt: new Date("2026-12-28T03:00:00.000Z"),
    });
    await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: a.owner.id,
      title: "Terhapus",
      updatedAt: new Date("2026-12-28T04:00:00.000Z"),
      deletedAt: new Date("2026-12-28T05:00:00.000Z"),
    });
    await createContent(db, {
      workspaceId: b.workspace.id,
      authorId: b.owner.id,
      title: "Punya B",
      updatedAt: new Date("2026-12-28T06:00:00.000Z"),
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: a.workspace.id,
        contentId: older.id,
        pageId: pageA.id,
        scheduledFor: new Date("2027-01-02T03:00:00.000Z"),
        status: "SCHEDULED",
      },
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: b.workspace.id,
        contentId: newer.id,
        pageId: pageB.id,
        scheduledFor: new Date("2027-01-01T03:00:00.000Z"),
        status: "SCHEDULED",
      },
    });

    const result = await listContentForWorkspace({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
    });
    expect(result.items.map((item) => item.title)).toEqual(["Baru", "Lama"]);
    expect(result.nextCursor).toBeNull();
    expect(result.items[0]).toMatchObject({
      id: newer.id,
      kind: "PROFILE_POST",
      status: "PENDING_APPROVAL",
      authorName: a.owner.name,
      nextSchedule: null,
    });
    expect(result.items[1]).toMatchObject({
      id: older.id,
      kind: "PAGE_POST",
      status: "DRAFT",
      authorName: a.owner.name,
      nextSchedule: { pageName: "Halaman A" },
    });
    expect(result.items[1]!.nextSchedule!.scheduledForLabel).toContain("2027");
    expect(result.items[1]!.updatedAt).toBe("2026-12-28T01:00:00.000Z");

    const pages = await listContentFilterPages(a.workspace.id);
    expect(pages).toEqual([{ id: pageA.id, name: "Halaman A" }]);
  });

  it("filter status, jenis, dan Halaman bekerja tanpa membocorkan data workspace lain", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "FilterA");
    const b = await createWorkspace(db, "FilterB");
    const pageA = await createPage(db, a.workspace.id, "Halaman Filter A");
    const pageB = await createPage(db, b.workspace.id, "Halaman Filter B");
    const now = new Date("2026-12-28T10:00:00.000Z");

    const draftPage = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: a.owner.id,
      title: "Draft Page",
      kind: "PAGE_POST",
      status: "DRAFT",
      updatedAt: now,
    });
    const publishedProfile = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: a.owner.id,
      title: "Published Profile",
      kind: "PROFILE_POST",
      status: "PUBLISHED",
      updatedAt: new Date(now.getTime() - 60_000),
    });
    const bContent = await createContent(db, {
      workspaceId: b.workspace.id,
      authorId: b.owner.id,
      title: "Konten B",
      status: "DRAFT",
      updatedAt: now,
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: a.workspace.id,
        contentId: draftPage.id,
        pageId: pageA.id,
        scheduledFor: new Date("2027-01-01T03:00:00.000Z"),
        status: "HELD",
      },
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: b.workspace.id,
        contentId: bContent.id,
        pageId: pageB.id,
        scheduledFor: new Date("2027-01-01T03:00:00.000Z"),
        status: "SCHEDULED",
      },
    });

    const published = await listContentForWorkspace({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
      status: "PUBLISHED",
    });
    expect(published.items.map((item) => item.id)).toEqual([publishedProfile.id]);

    const profile = await listContentForWorkspace({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
      kind: "PROFILE_POST",
    });
    expect(profile.items.map((item) => item.id)).toEqual([publishedProfile.id]);

    const byOwnPage = await listContentForWorkspace({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
      pageId: pageA.id,
    });
    expect(byOwnPage.items.map((item) => item.id)).toEqual([draftPage.id]);

    const byForeignPage = await listContentForWorkspace({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
      pageId: pageB.id,
    });
    expect(byForeignPage.items).toEqual([]);

    const invalidFilters = await listContentForWorkspace({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
      status: "BUKAN_STATUS",
      kind: "BUKAN_KIND",
      pageId: "bukan-uuid",
    });
    expect(invalidFilters.items.map((item) => item.id)).toEqual([
      draftPage.id,
      publishedProfile.id,
    ]);
  });

  it("cursor pagination 2 per halaman tidak duplikat dan berakhir null", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "Paging");
    const base = new Date("2026-12-28T10:00:00.000Z");
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const row = await createContent(db, {
        workspaceId: a.workspace.id,
        authorId: a.owner.id,
        title: `Konten ${i}`,
        updatedAt: new Date(base.getTime() - i * 60_000),
      });
      ids.push(row.id);
    }

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 3; page += 1) {
      const result = await listContentForWorkspace({
        workspaceId: a.workspace.id,
        timeZone: "Asia/Jakarta",
        limit: 2,
        cursor,
      });
      seen.push(...result.items.map((item) => item.id));
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual(ids);
    expect(cursor).toBeNull();
  });
});
