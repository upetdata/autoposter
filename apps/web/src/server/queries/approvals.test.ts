import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import {
  listApprovalHistory,
  listOwnSubmissions,
  listPendingApprovals,
  summarizeCaption,
} from "./approvals";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describe("summarizeCaption", () => {
  it("merapikan spasi, memotong caption panjang, dan fallback kosong", () => {
    expect(summarizeCaption(null)).toBe("Tanpa caption");
    expect(summarizeCaption("   ")).toBe("Tanpa caption");
    expect(summarizeCaption("  Halo\n\n  dunia  ")).toBe("Halo dunia");
    const long = "a".repeat(200);
    const summary = summarizeCaption(long);
    expect(summary).toHaveLength(160);
    expect(summary.endsWith("…")).toBe(true);
  });
});

describeDb("query /approvals T-47 (Postgres nyata)", () => {
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  afterAll(async () => {
    if (userIds.length === 0 && workspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function createUser(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `approval-query-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(user.id);
    return user;
  }

  async function createWorkspace(db: Db, label: string) {
    const owner = await createUser(db, `${label}Owner`);
    const workspace = await db.workspace.create({
      data: {
        name: `Query Approval ${label}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  async function createContent(
    db: Db,
    args: {
      workspaceId: string;
      authorId: string;
      title: string;
      status?: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
      caption?: string | null;
      submittedAt?: Date | null;
      deletedAt?: Date | null;
    },
  ) {
    return db.content.create({
      data: {
        workspaceId: args.workspaceId,
        authorId: args.authorId,
        kind: "PAGE_POST",
        title: args.title,
        caption: args.caption ?? null,
        status: args.status ?? "PENDING_APPROVAL",
        submittedAt: args.submittedAt ?? null,
        deletedAt: args.deletedAt ?? null,
      },
    });
  }

  it("antrean menunggu: hanya PENDING_APPROVAL workspace, urut submittedAt, pengaju & jumlah media READY", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "QueueA");
    const b = await createWorkspace(db, "QueueB");
    const editor = await createUser(db, "QueueEditor");
    const admin = await createUser(db, "QueueAdmin");
    await db.workspaceMember.createMany({
      data: [
        { workspaceId: a.workspace.id, userId: editor.id, role: "EDITOR" },
        { workspaceId: a.workspace.id, userId: admin.id, role: "ADMIN" },
      ],
    });

    const older = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: editor.id,
      title: "Lebih Lama",
      caption: "  Caption\n\npertama  ",
      submittedAt: new Date("2027-01-01T01:00:00.000Z"),
    });
    const newer = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: editor.id,
      title: "Lebih Baru",
      caption: null,
      submittedAt: new Date("2027-01-02T01:00:00.000Z"),
    });
    await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: editor.id,
      title: "Masih Draft",
      status: "DRAFT",
    });
    await createContent(db, {
      workspaceId: b.workspace.id,
      authorId: b.owner.id,
      title: "Rahasia B",
      submittedAt: new Date("2027-01-01T00:00:00.000Z"),
    });
    // Pengajuan older oleh admin, newer oleh editor.
    await db.contentApproval.createMany({
      data: [
        {
          contentId: older.id,
          workspaceId: a.workspace.id,
          requestedById: admin.id,
          requestedAt: new Date("2027-01-01T01:00:00.000Z"),
        },
        {
          contentId: newer.id,
          workspaceId: a.workspace.id,
          requestedById: editor.id,
          requestedAt: new Date("2027-01-02T01:00:00.000Z"),
        },
      ],
    });
    await db.contentMedia.createMany({
      data: [
        {
          workspaceId: a.workspace.id,
          contentId: older.id,
          kind: "IMAGE",
          status: "READY",
          storageKey: `ws/${randomUUID()}/1.jpg`,
          originalFilename: "1.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 100,
        },
        {
          workspaceId: a.workspace.id,
          contentId: older.id,
          kind: "IMAGE",
          status: "READY",
          storageKey: `ws/${randomUUID()}/2.jpg`,
          originalFilename: "2.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 100,
        },
        {
          workspaceId: a.workspace.id,
          contentId: older.id,
          kind: "IMAGE",
          status: "PENDING_DELETE",
          storageKey: `ws/${randomUUID()}/3.jpg`,
          originalFilename: "3.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 100,
        },
      ],
    });

    const queue = await listPendingApprovals({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
    });

    expect(queue.map((item) => item.title)).toEqual(["Lebih Lama", "Lebih Baru"]);
    expect(queue[0]).toMatchObject({
      contentId: older.id,
      submitterId: admin.id,
      submitterName: admin.name,
      captionSummary: "Caption pertama",
      mediaCount: 2,
    });
    expect(queue[0]!.submittedAtLabel).toContain("2027");
    expect(queue[1]).toMatchObject({
      contentId: newer.id,
      submitterId: editor.id,
      submitterName: editor.name,
      captionSummary: "Tanpa caption",
      mediaCount: 0,
    });
  });

  it("riwayat: hanya keputusan selesai, urut decidedAt desc, cursor pagination, isolasi workspace", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "HistoryA");
    const b = await createWorkspace(db, "HistoryB");
    const content = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: a.owner.id,
      title: "Konten Riwayat",
      status: "APPROVED",
    });
    const deleted = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: a.owner.id,
      title: "Terhapus",
      status: "APPROVED",
      deletedAt: new Date(),
    });
    const other = await createContent(db, {
      workspaceId: b.workspace.id,
      authorId: b.owner.id,
      title: "Workspace B",
      status: "APPROVED",
    });

    const latest = await db.contentApproval.create({
      data: {
        contentId: content.id,
        workspaceId: a.workspace.id,
        requestedById: a.owner.id,
        reviewerId: a.owner.id,
        decision: "APPROVED",
        note: "Terbaru",
        decidedAt: new Date("2027-02-03T00:00:00.000Z"),
      },
    });
    const middle = await db.contentApproval.create({
      data: {
        contentId: content.id,
        workspaceId: a.workspace.id,
        requestedById: a.owner.id,
        reviewerId: a.owner.id,
        decision: "REJECTED",
        note: "Tengah",
        decidedAt: new Date("2027-02-02T00:00:00.000Z"),
      },
    });
    const oldest = await db.contentApproval.create({
      data: {
        contentId: content.id,
        workspaceId: a.workspace.id,
        requestedById: a.owner.id,
        reviewerId: a.owner.id,
        decision: "APPROVED",
        note: null,
        decidedAt: new Date("2027-02-01T00:00:00.000Z"),
      },
    });
    // Belum diputuskan -> tidak masuk riwayat.
    await db.contentApproval.create({
      data: {
        contentId: content.id,
        workspaceId: a.workspace.id,
        requestedById: a.owner.id,
      },
    });
    await db.contentApproval.create({
      data: {
        contentId: deleted.id,
        workspaceId: a.workspace.id,
        requestedById: a.owner.id,
        reviewerId: a.owner.id,
        decision: "APPROVED",
        decidedAt: new Date("2027-02-04T00:00:00.000Z"),
      },
    });
    await db.contentApproval.create({
      data: {
        contentId: other.id,
        workspaceId: b.workspace.id,
        requestedById: b.owner.id,
        reviewerId: b.owner.id,
        decision: "APPROVED",
        decidedAt: new Date("2027-02-05T00:00:00.000Z"),
      },
    });

    const firstPage = await listApprovalHistory({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
      limit: 2,
    });
    expect(firstPage.items.map((item) => item.id)).toEqual([latest.id, middle.id]);
    expect(firstPage.nextCursor).toBe(middle.id);
    expect(firstPage.items[0]).toMatchObject({
      contentId: content.id,
      contentTitle: "Konten Riwayat",
      decision: "APPROVED",
      reviewerName: a.owner.name,
      note: "Terbaru",
    });
    expect(firstPage.items[0]!.decidedAtLabel).toContain("2027");

    const secondPage = await listApprovalHistory({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
      limit: 2,
      cursor: firstPage.nextCursor,
    });
    expect(secondPage.items.map((item) => item.id)).toEqual([oldest.id]);
    expect(secondPage.nextCursor).toBeNull();

    const invalidCursor = await listApprovalHistory({
      workspaceId: a.workspace.id,
      timeZone: "Asia/Jakarta",
      cursor: "bukan-uuid",
    });
    expect(invalidCursor.items.map((item) => item.id)).toEqual([
      latest.id,
      middle.id,
      oldest.id,
    ]);
  });

  it("pengajuan sendiri: hanya milik user di workspace, termasuk yang diajukan atas draft orang lain", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "OwnA");
    const b = await createWorkspace(db, "OwnB");
    const editor = await createUser(db, "OwnEditor");
    const otherEditor = await createUser(db, "OwnOtherEditor");
    await db.workspaceMember.createMany({
      data: [
        { workspaceId: a.workspace.id, userId: editor.id, role: "EDITOR" },
        { workspaceId: a.workspace.id, userId: otherEditor.id, role: "EDITOR" },
      ],
    });

    const ownAuthored = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: editor.id,
      title: "Diajukan Sendiri",
      status: "REJECTED",
      submittedAt: new Date("2027-03-01T00:00:00.000Z"),
    });
    await db.contentApproval.create({
      data: {
        contentId: ownAuthored.id,
        workspaceId: a.workspace.id,
        requestedById: editor.id,
        reviewerId: a.owner.id,
        decision: "REJECTED",
        note: "Perbaiki caption",
        decidedAt: new Date("2027-03-02T00:00:00.000Z"),
      },
    });

    const submittedForOther = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: otherEditor.id,
      title: "Diajukan Untuk Orang Lain",
      status: "PENDING_APPROVAL",
      submittedAt: new Date("2027-03-03T00:00:00.000Z"),
    });
    await db.contentApproval.create({
      data: {
        contentId: submittedForOther.id,
        workspaceId: a.workspace.id,
        requestedById: editor.id,
      },
    });

    // Draft belum pernah diajukan -> tidak tampil.
    await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: editor.id,
      title: "Belum Diajukan",
      status: "DRAFT",
    });
    // Pengajuan orang lain -> tidak tampil.
    const othersSubmission = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: otherEditor.id,
      title: "Pengajuan Orang Lain",
      status: "PENDING_APPROVAL",
      submittedAt: new Date("2027-03-04T00:00:00.000Z"),
    });
    await db.contentApproval.create({
      data: {
        contentId: othersSubmission.id,
        workspaceId: a.workspace.id,
        requestedById: otherEditor.id,
      },
    });
    // Workspace lain -> tidak tampil.
    const otherWorkspace = await createContent(db, {
      workspaceId: b.workspace.id,
      authorId: b.owner.id,
      title: "Workspace Lain",
      status: "PENDING_APPROVAL",
      submittedAt: new Date("2027-03-05T00:00:00.000Z"),
    });
    await db.contentApproval.create({
      data: {
        contentId: otherWorkspace.id,
        workspaceId: b.workspace.id,
        requestedById: b.owner.id,
      },
    });

    const submissions = await listOwnSubmissions({
      workspaceId: a.workspace.id,
      userId: editor.id,
      timeZone: "Asia/Jakarta",
    });

    expect(submissions.map((item) => item.title)).toEqual([
      "Diajukan Untuk Orang Lain",
      "Diajukan Sendiri",
    ]);
    expect(submissions[0]).toMatchObject({
      contentId: submittedForOther.id,
      status: "PENDING_APPROVAL",
      decision: null,
      note: null,
    });
    expect(submissions[1]).toMatchObject({
      contentId: ownAuthored.id,
      status: "REJECTED",
      decision: "REJECTED",
      reviewerName: a.owner.name,
      note: "Perbaiki caption",
    });
    expect(submissions[1]!.decidedAtLabel).toContain("2027");
  });
});
