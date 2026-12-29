import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { recomputeContentStatus } from "./recompute-status";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeDb("recomputeContentStatus T-48 (Postgres nyata)", () => {
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  afterAll(async () => {
    if (userIds.length === 0 && workspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function setup(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: `Recompute ${label}`,
        email: `recompute-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `Recompute ${label}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Recompute",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Recompute",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
    return { owner, workspace, page };
  }

  async function createContent(
    db: Db,
    args: {
      workspaceId: string;
      authorId: string;
      approvedAt: Date | null;
      status?: "DRAFT" | "APPROVED" | "SCHEDULED" | "PUBLISHED";
    },
  ) {
    return db.content.create({
      data: {
        workspaceId: args.workspaceId,
        authorId: args.authorId,
        kind: "PAGE_POST",
        title: "Konten Recompute",
        approvedAt: args.approvedAt,
        status: args.status ?? "SCHEDULED",
      },
    });
  }

  async function createSchedule(
    db: Db,
    args: {
      workspaceId: string;
      contentId: string;
      pageId: string;
      status: "SCHEDULED" | "PUBLISHED" | "FAILED" | "CANCELLED" | "HELD" | "PROCESSING";
    },
  ) {
    return db.pageSchedule.create({
      data: {
        workspaceId: args.workspaceId,
        contentId: args.contentId,
        pageId: args.pageId,
        scheduledFor: new Date("2027-01-10T03:00:00.000Z"),
        status: args.status,
      },
    });
  }

  it("membatalkan jadwal terakhir mengembalikan status ke APPROVED bila approvedAt valid", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await setup(db, "Approved");
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      approvedAt: new Date(),
      status: "SCHEDULED",
    });
    const schedule = await createSchedule(db, {
      workspaceId: workspace.id,
      contentId: content.id,
      pageId: page.id,
      status: "SCHEDULED",
    });

    const scheduled = await db.$transaction(async (tx) => {
      await tx.pageSchedule.update({
        where: { id: schedule.id },
        data: { status: "PROCESSING" },
      });
      return recomputeContentStatus(tx, content.id);
    });
    expect(scheduled).toBe("PROCESSING");
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe(
      "PROCESSING",
    );

    const cancelled = await db.$transaction(async (tx) => {
      await tx.pageSchedule.update({
        where: { id: schedule.id },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });
      return recomputeContentStatus(tx, content.id);
    });
    expect(cancelled).toBe("APPROVED");
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe(
      "APPROVED",
    );
  });

  it("membatalkan jadwal terakhir tanpa approval valid mengembalikan status ke DRAFT", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await setup(db, "Draft");
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      approvedAt: null,
      status: "SCHEDULED",
    });
    const schedule = await createSchedule(db, {
      workspaceId: workspace.id,
      contentId: content.id,
      pageId: page.id,
      status: "HELD",
    });

    const held = await db.$transaction((tx) => recomputeContentStatus(tx, content.id));
    expect(held).toBe("SCHEDULED");

    const cancelled = await db.$transaction(async (tx) => {
      await tx.pageSchedule.update({
        where: { id: schedule.id },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });
      return recomputeContentStatus(tx, content.id);
    });
    expect(cancelled).toBe("DRAFT");
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).status).toBe(
      "DRAFT",
    );
  });

  it("tidak menulis ulang bila status sudah sesuai dan null untuk konten tak dikenal", async () => {
    const db = await loadDb();
    const { owner, workspace, page } = await setup(db, "Noop");
    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: owner.id,
      approvedAt: new Date(),
      status: "PUBLISHED",
    });
    await createSchedule(db, {
      workspaceId: workspace.id,
      contentId: content.id,
      pageId: page.id,
      status: "PUBLISHED",
    });

    const before = await db.content.findUniqueOrThrow({ where: { id: content.id } });
    const same = await db.$transaction((tx) => recomputeContentStatus(tx, content.id));
    expect(same).toBe("PUBLISHED");
    const after = await db.content.findUniqueOrThrow({ where: { id: content.id } });
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());

    expect(await recomputeContentStatus(db, randomUUID())).toBeNull();
  });
});
