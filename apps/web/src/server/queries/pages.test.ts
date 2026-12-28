import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { savePageCandidates } from "@/server/meta/page-candidates";
import { getPagePicker, getPagesOverview } from "./pages";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const hasRedis = Boolean(process.env.REDIS_URL);
const describeIntegration = hasDatabase && hasRedis ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeIntegration("query /pages (Postgres + Redis nyata)", () => {
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  afterAll(async () => {
    if (userIds.length === 0 && workspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function createWorkspace(db: Db) {
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: "Owner Pages",
        email: `pages-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `Pages ${suffix}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  it("getPagesOverview menghitung kuota, status, jadwal aktif, dan urutan akun", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db);
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Satu",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
        status: "CONNECTED",
      },
    });
    const revoked = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-revoked-${suffix}`,
        fbUserName: "Meta Kedua",
        userTokenCiphertext: "",
        userTokenIv: "",
        userTokenTag: "",
        status: "REVOKED",
      },
    });
    await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Aktif",
        pictureUrl: "https://example.test/p.png",
        tasks: ["CREATE_CONTENT", "MANAGE"],
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
        status: "NEEDS_RECONNECT",
        lastSyncedAt: new Date("2026-12-28T10:00:00.000Z"),
      },
    });
    const disabledPage = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: revoked.id,
        fbPageId: `page-disabled-${suffix}`,
        name: "Halaman Nonaktif",
        pageTokenCiphertext: "",
        pageTokenIv: "",
        pageTokenTag: "",
        status: "DISABLED",
      },
    });
    const content = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: owner.id,
        kind: "PAGE_POST",
        title: "Konten Pages",
      },
    });
    const activePage = await db.facebookPage.findFirstOrThrow({
      where: { fbPageId: `page-${suffix}` },
    });
    for (const status of ["SCHEDULED", "HELD", "FAILED"] as const) {
      const scheduleContent = await db.content.create({
        data: {
          workspaceId: workspace.id,
          authorId: owner.id,
          kind: "PAGE_POST",
          title: `Konten ${status}`,
        },
      });
      await db.pageSchedule.create({
        data: {
          workspaceId: workspace.id,
          contentId: scheduleContent.id,
          pageId: activePage.id,
          scheduledFor: new Date("2027-01-01T10:00:00.000Z"),
          status,
        },
      });
    }
    await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: disabledPage.id,
        scheduledFor: new Date("2027-01-01T10:00:00.000Z"),
        status: "SCHEDULED",
      },
    });

    const overview = await getPagesOverview({
      workspaceId: workspace.id,
      timeZone: "Asia/Jakarta",
    });

    expect(overview.activeMetaAccountCount).toBe(1);
    expect(overview.activePageCount).toBe(1);
    expect(overview.accounts.map((item) => item.fbUserName)).toEqual([
      "Meta Satu",
      "Meta Kedua",
    ]);
    const active = overview.accounts[0]!.pages[0]!;
    expect(active.status).toBe("NEEDS_RECONNECT");
    expect(active.tasks).toEqual(["CREATE_CONTENT", "MANAGE"]);
    expect(active.activeScheduleCount).toBe(2);
    expect(active.lastSyncedAtLabel).toContain("2026");
    expect(overview.accounts[1]!.pages[0]!.activeScheduleCount).toBe(1);
  });

  it("getPagePicker mengembalikan kandidat Redis atau expired bila kandidat hilang", async () => {
    const db = await loadDb();
    const { workspace } = await createWorkspace(db);
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Picker",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
        status: "CONNECTED",
      },
    });

    const empty = await getPagePicker({
      workspaceId: workspace.id,
      metaAccountId: account.id,
    });
    expect(empty?.expired).toBe(true);
    expect(empty?.candidates).toEqual([]);

    await savePageCandidates(workspace.id, account.id, [
      {
        fbPageId: `page-a-${suffix}`,
        name: "Halaman A",
        pictureUrl: null,
        tasks: ["CREATE_CONTENT"],
        canCreateContent: true,
        pageAccessToken: "token-a",
      },
      {
        fbPageId: `page-b-${suffix}`,
        name: "Halaman B",
        pictureUrl: null,
        tasks: ["MANAGE"],
        canCreateContent: false,
        pageAccessToken: "token-b",
      },
    ]);

    const picker = await getPagePicker({
      workspaceId: workspace.id,
      metaAccountId: account.id,
    });
    expect(picker?.expired).toBe(false);
    expect(picker?.candidates.map((page) => page.canCreateContent)).toEqual([true, false]);
    expect(picker?.activeFbPageIds).toEqual([]);

    expect(
      await getPagePicker({ workspaceId: workspace.id, metaAccountId: randomUUID() }),
    ).toBeNull();
  });
});
