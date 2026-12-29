import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { AppError } from "@autoposter/core";
import { getContentDetail } from "./content-detail";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeDb("query /content/[id] T-45 (Postgres nyata)", () => {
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
        email: `detail-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `Detail ${label} ${suffix}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  it("mengembalikan detail, media terurut, jadwal, dan 5 versi terbaru", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "DetailA");
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: a.workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Detail",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId: a.workspace.id,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Detail",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
    const content = await db.content.create({
      data: {
        workspaceId: a.workspace.id,
        authorId: a.owner.id,
        kind: "PAGE_POST",
        title: "Konten Detail",
        brief: "Brief",
        caption: "Caption terbaru",
        tone: "PROMO",
        status: "SCHEDULED",
      },
    });
    await db.contentMedia.createMany({
      data: [
        {
          workspaceId: a.workspace.id,
          contentId: content.id,
          kind: "VIDEO",
          status: "READY",
          storageKey: `ws/${suffix}/v.mp4`,
          originalFilename: "video.mp4",
          mimeType: "video/mp4",
          sizeBytes: 1000,
          sortOrder: 1,
        },
        {
          workspaceId: a.workspace.id,
          contentId: content.id,
          kind: "IMAGE",
          status: "READY",
          storageKey: `ws/${suffix}/i.jpg`,
          originalFilename: "foto.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 500,
          sortOrder: 0,
        },
        {
          workspaceId: a.workspace.id,
          contentId: content.id,
          kind: "IMAGE",
          status: "PENDING_DELETE",
          storageKey: `ws/${suffix}/deleted.jpg`,
          originalFilename: "hapus.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 400,
          sortOrder: 2,
        },
      ],
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: a.workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: new Date("2027-01-05T03:00:00.000Z"),
        status: "FAILED",
        lastErrorUserMessage: "Token Halaman kedaluwarsa.",
        uncertain: true,
      },
    });
    for (let versionNo = 1; versionNo <= 7; versionNo += 1) {
      await db.contentVersion.create({
        data: {
          contentId: content.id,
          versionNo,
          caption: `Caption v${versionNo}`,
          mediaSnapshot: versionNo === 7
            ? [
                {
                  id: randomUUID(),
                  kind: "IMAGE",
                  storageKey: "k",
                  originalFilename: "foto.jpg",
                  mimeType: "image/jpeg",
                  sizeBytes: 500,
                  width: null,
                  height: null,
                  durationSeconds: null,
                  sortOrder: 0,
                },
              ]
            : [],
          changeSource: versionNo % 2 === 0 ? "AI" : "USER",
          changedById: a.owner.id,
        },
      });
    }

    const detail = await getContentDetail({
      workspaceId: a.workspace.id,
      contentId: content.id,
      timeZone: "Asia/Jakarta",
      options: {
        presign: async (key) => `https://signed.example/${key}`,
      },
    });

    expect(detail).toMatchObject({
      id: content.id,
      title: "Konten Detail",
      brief: "Brief",
      caption: "Caption terbaru",
      tone: "PROMO",
      status: "SCHEDULED",
      authorName: a.owner.name,
    });
    expect(detail.media.map((item) => item.originalFilename)).toEqual([
      "foto.jpg",
      "video.mp4",
    ]);
    expect(detail.media[0]!.previewUrl).toContain("signed.example");
    expect(detail.schedules).toHaveLength(1);
    expect(detail.schedules[0]).toMatchObject({
      pageId: page.id,
      pageName: "Halaman Detail",
      pageStatus: "CONNECTED",
      status: "FAILED",
      errorCode: null,
      errorMessage: "Token Halaman kedaluwarsa.",
      uncertain: true,
      permalinkUrl: null,
    });
    expect(detail.schedules[0]!.scheduledForLabel).toContain("2027");
    expect(detail.versions).toHaveLength(5);
    expect(detail.versions.map((version) => version.versionNo)).toEqual([7, 6, 5, 4, 3]);
    expect(detail.versions[0]).toMatchObject({
      caption: "Caption v7",
      changeSource: "USER",
      changedByName: a.owner.name,
      media: [{ filename: "foto.jpg", kind: "IMAGE" }],
    });
    expect(detail.versions[1]!.changeSource).toBe("AI");
  });

  it("404 untuk konten workspace lain, soft-deleted, atau id tidak valid", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "DetailB");
    const b = await createWorkspace(db, "DetailC");
    const otherContent = await db.content.create({
      data: {
        workspaceId: b.workspace.id,
        authorId: b.owner.id,
        kind: "PROFILE_POST",
        title: "Rahasia B",
      },
    });
    const deleted = await db.content.create({
      data: {
        workspaceId: a.workspace.id,
        authorId: a.owner.id,
        kind: "PAGE_POST",
        title: "Terhapus",
        deletedAt: new Date(),
      },
    });

    for (const contentId of [otherContent.id, deleted.id, "bukan-uuid"]) {
      await expect(
        getContentDetail({
          workspaceId: a.workspace.id,
          contentId,
          timeZone: "Asia/Jakarta",
          options: { presign: async () => "https://signed.example/x" },
        }),
      ).rejects.toMatchObject({ code: "CONTENT_NOT_FOUND" });
    }
    await expect(
      getContentDetail({
        workspaceId: a.workspace.id,
        contentId: otherContent.id,
        timeZone: "Asia/Jakarta",
        options: { presign: async () => "https://signed.example/x" },
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});
