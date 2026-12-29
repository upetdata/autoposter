import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { closeConnection, closeQueues } from "@autoposter/queue";
import type { AuthSessionData } from "@/server/auth/guards";
import {
  approveContent,
  autoApproveIfNotRequired,
  getApprovalReviewDetail,
  loadApprovalHistoryPage,
  rejectContent,
  submitContentForApproval,
} from "./approvals";

loadRootEnv(process.cwd());

const state = vi.hoisted(() => ({
  session: null as AuthSessionData | null,
  headers: new Headers(),
}));

vi.mock("@/lib/auth", () => ({
  SESSION_ABSOLUTE_DAYS: 30,
  getAuth: () => ({
    api: {
      getSession: async () => state.session,
      signOut: async () => undefined,
    },
  }),
}));

vi.mock("next/headers", () => ({
  headers: async () => state.headers,
}));

const hasDatabase = Boolean(process.env.DATABASE_URL);
const hasRedis = Boolean(process.env.REDIS_URL);
const describeIntegration = hasDatabase && hasRedis ? describe : describe.skip;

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

describeIntegration("approval actions T-46 (Postgres + Redis nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  beforeEach(() => {
    state.session = null;
    state.headers = new Headers();
  });

  afterAll(async () => {
    if (createdUserIds.length > 0 || createdWorkspaceIds.length > 0) {
      const db = await loadDb();
      await db.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await closeQueues();
    await closeConnection();
  });

  async function createUser(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `approval-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createWorkspace(
    db: Db,
    label: string,
    options: { approvalRequired?: boolean } = {},
  ) {
    const owner = await createUser(db, `${label}owner`);
    const workspace = await db.workspace.create({
      data: {
        name: `Approval ${label}`,
        timezone: "Asia/Jakarta",
        approvalRequired: options.approvalRequired ?? true,
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    createdWorkspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  async function addMember(
    db: Db,
    workspaceId: string,
    role: "OWNER" | "ADMIN" | "EDITOR" | "APPROVER",
    label: string,
  ) {
    const user = await createUser(db, label);
    await db.workspaceMember.create({ data: { workspaceId, userId: user.id, role } });
    return user;
  }

  function loginAs(user: { id: string; name: string; email: string }, workspaceId: string) {
    state.session = makeSession(user);
    state.headers = new Headers({ cookie: `autoposter.workspace=${workspaceId}` });
  }

  async function createContent(
    db: Db,
    args: {
      workspaceId: string;
      authorId: string;
      status?: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "PUBLISHED";
      caption?: string | null;
      kind?: "PAGE_POST" | "PROFILE_POST";
      deletedAt?: Date | null;
    },
  ) {
    return db.content.create({
      data: {
        workspaceId: args.workspaceId,
        authorId: args.authorId,
        kind: args.kind ?? "PAGE_POST",
        title: "Konten Approval",
        caption: args.caption ?? null,
        status: args.status ?? "DRAFT",
        deletedAt: args.deletedAt ?? null,
      },
    });
  }

  async function createReadyMedia(db: Db, workspaceId: string, contentId: string) {
    const suffix = randomUUID().slice(0, 8);
    return db.contentMedia.create({
      data: {
        workspaceId,
        contentId,
        kind: "IMAGE",
        status: "READY",
        storageKey: `ws/${workspaceId}/${suffix}.jpg`,
        originalFilename: "foto.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 1024,
      },
    });
  }

  it("submit DRAFT/REJECTED membuat approval, status PENDING_APPROVAL, notifikasi reviewer, dan audit", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "SubmitA");
    const editor = await addMember(db, workspace.id, "EDITOR", "SubmitAEditor");
    const approver = await addMember(db, workspace.id, "APPROVER", "SubmitAApprover");
    const admin = await addMember(db, workspace.id, "ADMIN", "SubmitAAdmin");

    const draft = await createContent(db, {
      workspaceId: workspace.id,
      authorId: editor.id,
      caption: "Caption siap",
    });
    loginAs(editor, workspace.id);
    const first = await submitContentForApproval({ contentId: draft.id });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.status).toBe("PENDING_APPROVAL");
    expect(first.data.approvalId).toBeTruthy();

    const updated = await db.content.findUniqueOrThrow({ where: { id: draft.id } });
    expect(updated.status).toBe("PENDING_APPROVAL");
    expect(updated.submittedAt).not.toBeNull();
    const approval = await db.contentApproval.findUniqueOrThrow({
      where: { id: first.data.approvalId },
    });
    expect(approval).toMatchObject({
      contentId: draft.id,
      workspaceId: workspace.id,
      requestedById: editor.id,
      decision: null,
      decidedAt: null,
      reviewerId: null,
    });
    expect(approval.requestedAt).toBeInstanceOf(Date);

    const notifications = await db.notification.findMany({
      where: { workspaceId: workspace.id, type: "APPROVAL_REQUESTED" },
      select: { userId: true },
    });
    const notifiedIds = notifications.map((row) => row.userId).sort();
    expect(notifiedIds).toEqual([approver.id, admin.id, owner.id].sort());
    expect(notifiedIds).not.toContain(editor.id);

    const audit = await db.auditLog.findFirst({
      where: {
        workspaceId: workspace.id,
        action: "approval.submitted",
        entityId: draft.id,
      },
    });
    expect(audit).not.toBeNull();
    expect(audit?.actorUserId).toBe(editor.id);

    // Rejected -> boleh diajukan lagi
    await db.content.update({ where: { id: draft.id }, data: { status: "REJECTED" } });
    const resubmit = await submitContentForApproval({ contentId: draft.id });
    expect(resubmit.ok).toBe(true);
  });

  it("submit menolak status tidak valid, konten kosong, approval tidak wajib, dan tanpa reviewer", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "SubmitB");
    const editor = await addMember(db, workspace.id, "EDITOR", "SubmitBEditor");

    const empty = await createContent(db, {
      workspaceId: workspace.id,
      authorId: editor.id,
      caption: "   ",
    });
    loginAs(editor, workspace.id);
    const emptyResult = await submitContentForApproval({ contentId: empty.id });
    expect(emptyResult).toMatchObject({ ok: false, error: { code: "CONTENT_EMPTY" } });

    const withMedia = await createContent(db, {
      workspaceId: workspace.id,
      authorId: editor.id,
    });
    await createReadyMedia(db, workspace.id, withMedia.id);
    // Workspace ini punya owner (reviewer eligible) -> media cukup.
    const mediaResult = await submitContentForApproval({ contentId: withMedia.id });
    expect(mediaResult.ok).toBe(true);

    const uploaded = await createContent(db, {
      workspaceId: workspace.id,
      authorId: editor.id,
      caption: "Ada caption",
      status: "APPROVED",
    });
    const invalidStatus = await submitContentForApproval({ contentId: uploaded.id });
    expect(invalidStatus.ok).toBe(false);

    // Tanpa reviewer selain pengaju: workspace hanya berisi ADMIN pengaju.
    const solo = await createWorkspace(db, "SubmitC");
    const soloAdmin = await addMember(db, solo.workspace.id, "ADMIN", "SubmitCSoloAdmin");
    await db.workspaceMember.deleteMany({ where: { userId: solo.owner.id } });
    const soloContent = await createContent(db, {
      workspaceId: solo.workspace.id,
      authorId: soloAdmin.id,
      caption: "Caption",
    });
    loginAs(soloAdmin, solo.workspace.id);
    const noReviewer = await submitContentForApproval({ contentId: soloContent.id });
    expect(noReviewer).toMatchObject({ ok: false, error: { code: "NO_ELIGIBLE_APPROVER" } });

    // approvalRequired = false -> APPROVAL_NOT_REQUIRED
    const notRequired = await createWorkspace(db, "SubmitD", { approvalRequired: false });
    const editorD = await addMember(db, notRequired.workspace.id, "EDITOR", "SubmitDEditor");
    const contentD = await createContent(db, {
      workspaceId: notRequired.workspace.id,
      authorId: editorD.id,
      caption: "Caption",
    });
    loginAs(editorD, notRequired.workspace.id);
    const notRequiredResult = await submitContentForApproval({ contentId: contentD.id });
    expect(notRequiredResult).toMatchObject({
      ok: false,
      error: { code: "APPROVAL_NOT_REQUIRED" },
    });

    // Approver tidak bisa submit (tidak punya content.submit)
    const approver = await addMember(db, workspace.id, "APPROVER", "SubmitBApprover");
    loginAs(approver, workspace.id);
    const approverSubmit = await submitContentForApproval({ contentId: empty.id });
    expect(approverSubmit).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    void owner;
  });

  it("approve mengisi field, notifikasi ke pengaju, audit; tolak self-approval dan role salah", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "ApproveA");
    const admin = await addMember(db, workspace.id, "ADMIN", "ApproveAAdmin");
    const editor = await addMember(db, workspace.id, "EDITOR", "ApproveAEditor");
    const approver = await addMember(db, workspace.id, "APPROVER", "ApproveAApprover");

    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: admin.id,
      caption: "Caption approval",
    });
    loginAs(admin, workspace.id);
    const submitted = await submitContentForApproval({ contentId: content.id });
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;

    // Admin pengaju tidak boleh approve pengajuannya sendiri.
    const selfApprove = await approveContent({ contentId: content.id });
    expect(selfApprove).toMatchObject({
      ok: false,
      error: { code: "SELF_APPROVAL_FORBIDDEN" },
    });

    // Editor tidak punya izin approve.
    loginAs(editor, workspace.id);
    const editorApprove = await approveContent({ contentId: content.id });
    expect(editorApprove).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });

    // Approver boleh approve.
    loginAs(approver, workspace.id);
    const approved = await approveContent({ contentId: content.id, note: "  Siap terbit  " });
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.data).toMatchObject({
      contentId: content.id,
      approvalId: submitted.data.approvalId,
      status: "APPROVED",
    });

    const updated = await db.content.findUniqueOrThrow({ where: { id: content.id } });
    expect(updated.status).toBe("APPROVED");
    expect(updated.approvedById).toBe(approver.id);
    expect(updated.approvedAt).not.toBeNull();

    const approval = await db.contentApproval.findUniqueOrThrow({
      where: { id: submitted.data.approvalId },
    });
    expect(approval).toMatchObject({
      reviewerId: approver.id,
      decision: "APPROVED",
      note: "Siap terbit",
      requestedById: admin.id,
    });
    expect(approval.decidedAt).not.toBeNull();

    const notification = await db.notification.findFirst({
      where: {
        workspaceId: workspace.id,
        userId: admin.id,
        type: "APPROVAL_DECIDED",
      },
    });
    expect(notification).not.toBeNull();

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "approval.approved", entityId: content.id },
    });
    expect(audit?.actorUserId).toBe(approver.id);

    // Approve kedua kali ditolak karena status sudah APPROVED.
    const again = await approveContent({ contentId: content.id });
    expect(again.ok).toBe(false);

    void owner;
  });

  it("reject wajib catatan, mengisi keputusan, mengosongkan approval, kirim notifikasi & audit", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "RejectA");
    const editor = await addMember(db, workspace.id, "EDITOR", "RejectAEditor");

    const content = await createContent(db, {
      workspaceId: workspace.id,
      authorId: editor.id,
      caption: "Caption akan ditolak",
    });
    loginAs(editor, workspace.id);
    const submitted = await submitContentForApproval({ contentId: content.id });
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;

    // Pengaju (editor) tidak bisa reject; owner (reviewer) juga tidak boleh reject kosong.
    loginAs(editor, workspace.id);
    const editorReject = await rejectContent({ contentId: content.id, note: "Tidak boleh" });
    expect(editorReject).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });

    loginAs(owner, workspace.id);
    const emptyNote = await rejectContent({ contentId: content.id, note: "   " });
    expect(emptyNote).toMatchObject({
      ok: false,
      error: { code: "REJECTION_NOTE_REQUIRED" },
    });

    const rejected = await rejectContent({
      contentId: content.id,
      note: "  Perbaiki caption  ",
    });
    expect(rejected.ok).toBe(true);
    if (!rejected.ok) return;
    expect(rejected.data.status).toBe("REJECTED");

    const updated = await db.content.findUniqueOrThrow({ where: { id: content.id } });
    expect(updated.status).toBe("REJECTED");
    expect(updated.approvedAt).toBeNull();
    expect(updated.approvedById).toBeNull();

    const approval = await db.contentApproval.findUniqueOrThrow({
      where: { id: submitted.data.approvalId },
    });
    expect(approval).toMatchObject({
      reviewerId: owner.id,
      decision: "REJECTED",
      note: "Perbaiki caption",
      requestedById: editor.id,
    });
    expect(approval.decidedAt).not.toBeNull();

    const notification = await db.notification.findFirst({
      where: {
        workspaceId: workspace.id,
        userId: editor.id,
        type: "APPROVAL_DECIDED",
      },
    });
    expect(notification).not.toBeNull();

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: "approval.rejected", entityId: content.id },
    });
    expect(audit?.actorUserId).toBe(owner.id);

    // Riwayat approval tetap tersimpan (2 baris: submit + keputusan pada baris yang sama).
    const history = await db.contentApproval.findMany({
      where: { contentId: content.id },
      orderBy: { requestedAt: "desc" },
    });
    expect(history).toHaveLength(1);
    expect(history[0]!.decision).toBe("REJECTED");
  });

  it("konten workspace lain ditolak 404 untuk submit/approve/reject", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "CrossA");
    const b = await createWorkspace(db, "CrossB");
    const editorA = await addMember(db, a.workspace.id, "EDITOR", "CrossAEditor");
    const contentB = await createContent(db, {
      workspaceId: b.workspace.id,
      authorId: b.owner.id,
      caption: "Rahasia B",
    });

    loginAs(editorA, a.workspace.id);
    const submit = await submitContentForApproval({ contentId: contentB.id });
    expect(submit).toMatchObject({ ok: false, error: { code: "CONTENT_NOT_FOUND" } });

    loginAs(a.owner, a.workspace.id);
    const approve = await approveContent({ contentId: contentB.id });
    expect(approve).toMatchObject({ ok: false, error: { code: "CONTENT_NOT_FOUND" } });
    const reject = await rejectContent({ contentId: contentB.id, note: "x" });
    expect(reject).toMatchObject({ ok: false, error: { code: "CONTENT_NOT_FOUND" } });
  });

  it("autoApproveIfNotRequired mengisi approvedAt, approvedById null, dan audit bila approval tidak wajib", async () => {
    const db = await loadDb();
    const notRequired = await createWorkspace(db, "AutoA", { approvalRequired: false });
    const content = await createContent(db, {
      workspaceId: notRequired.workspace.id,
      authorId: notRequired.owner.id,
      caption: "Caption",
    });
    const result = await db.$transaction(async (tx) => {
      return autoApproveIfNotRequired(
        tx,
        { id: content.id, workspaceId: notRequired.workspace.id },
        notRequired.owner.id,
      );
    });
    expect(result).toBe(true);
    const updated = await db.content.findUniqueOrThrow({ where: { id: content.id } });
    expect(updated.approvedAt).not.toBeNull();
    expect(updated.approvedById).toBeNull();
    const audit = await db.auditLog.findFirst({
      where: {
        workspaceId: notRequired.workspace.id,
        action: "content.auto_approved",
        entityId: content.id,
      },
    });
    expect(audit?.actorUserId).toBe(notRequired.owner.id);

    const required = await createWorkspace(db, "AutoB", { approvalRequired: true });
    const requiredContent = await createContent(db, {
      workspaceId: required.workspace.id,
      authorId: required.owner.id,
      caption: "Caption",
    });
    const skipped = await db.$transaction(async (tx) =>
      autoApproveIfNotRequired(
        tx,
        { id: requiredContent.id, workspaceId: required.workspace.id },
        required.owner.id,
      ),
    );
    expect(skipped).toBe(false);
    const unchanged = await db.content.findUniqueOrThrow({ where: { id: requiredContent.id } });
    expect(unchanged.approvedAt).toBeNull();
  });

  it("detail tinjau & halaman riwayat hanya untuk reviewer dan terisolasi workspace", async () => {
    const db = await loadDb();
    const a = await createWorkspace(db, "DetailA");
    const b = await createWorkspace(db, "DetailB");
    const editor = await addMember(db, a.workspace.id, "EDITOR", "DetailAEditor");

    const content = await createContent(db, {
      workspaceId: a.workspace.id,
      authorId: editor.id,
      status: "PENDING_APPROVAL",
      caption: "Caption untuk ditinjau",
    });
    await db.content.update({
      where: { id: content.id },
      data: { submittedAt: new Date() },
    });
    await db.contentApproval.create({
      data: {
        contentId: content.id,
        workspaceId: a.workspace.id,
        requestedById: editor.id,
      },
    });
    const otherContent = await createContent(db, {
      workspaceId: b.workspace.id,
      authorId: b.owner.id,
      status: "PENDING_APPROVAL",
      caption: "Rahasia B",
    });

    loginAs(editor, a.workspace.id);
    const editorHistory = await loadApprovalHistoryPage({});
    expect(editorHistory).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    const editorDetail = await getApprovalReviewDetail({ contentId: content.id });
    expect(editorDetail).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });

    loginAs(a.owner, a.workspace.id);
    const detail = await getApprovalReviewDetail({ contentId: content.id });
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;
    expect(detail.data).toMatchObject({
      requestedById: editor.id,
      submitterName: editor.name,
    });
    expect(detail.data.content).toMatchObject({
      id: content.id,
      title: "Konten Approval",
      caption: "Caption untuk ditinjau",
      status: "PENDING_APPROVAL",
    });

    const crossDetail = await getApprovalReviewDetail({ contentId: otherContent.id });
    expect(crossDetail).toMatchObject({ ok: false, error: { code: "CONTENT_NOT_FOUND" } });

    const history = await loadApprovalHistoryPage({});
    expect(history.ok).toBe(true);

    await db.content.update({ where: { id: content.id }, data: { status: "APPROVED" } });
    const staleDetail = await getApprovalReviewDetail({ contentId: content.id });
    expect(staleDetail).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", message: "Konten tidak lagi menunggu persetujuan." },
    });
  });
});
