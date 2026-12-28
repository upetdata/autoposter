import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import {
  QUEUE_NAMES,
  closeConnection,
  closeQueues,
  enqueuePublish,
  getQueue,
} from "@autoposter/queue";
import type { AuthSessionData } from "@/server/auth/guards";
import { deleteContent, saveContentDraft, saveMediaOrder } from "./content";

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

describeIntegration("Server Actions konten T-40 (Postgres + Redis nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];
  const createdJobIds: string[] = [];

  afterAll(async () => {
    if (knownQueueHasRedis()) {
      const queue = getQueue(QUEUE_NAMES.publishPage);
      for (const jobId of createdJobIds) {
        const job = await queue.getJob(jobId);
        if (job) await job.remove().catch(() => undefined);
      }
    }
    if (createdUserIds.length > 0 || createdWorkspaceIds.length > 0) {
      const db = await loadDb();
      await db.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await closeQueues();
    await closeConnection();
  });

  beforeEach(() => {
    state.session = null;
    state.headers = new Headers();
  });

  function knownQueueHasRedis(): boolean {
    return hasRedis;
  }

  async function createUser(db: Db, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `content-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createPage(db: Db, workspaceId: string, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId: `fb-${label}-${suffix}`,
        fbUserName: `Meta ${label}`,
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
      },
    });
    return db.facebookPage.create({
      data: {
        workspaceId,
        metaAccountId: account.id,
        fbPageId: `page-${label}-${suffix}`,
        name: `Halaman ${label}`,
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
  }

  async function createWorkspace(db: Db, label: string) {
    const owner = await createUser(db, `${label}owner`);
    const workspace = await db.workspace.create({
      data: {
        name: `Workspace ${label}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    createdWorkspaceIds.push(workspace.id);
    const page = await createPage(db, workspace.id, label);
    return { owner, workspace, page };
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

  async function createMedia(
    db: Db,
    workspaceId: string,
    label: string,
    overrides: {
      contentId?: string | null;
      status?: "UPLOADING" | "READY" | "FAILED" | "PENDING_DELETE";
      sortOrder?: number;
      kind?: "IMAGE" | "VIDEO";
    } = {},
  ) {
    const suffix = randomUUID().slice(0, 8);
    return db.contentMedia.create({
      data: {
        workspaceId,
        contentId: overrides.contentId ?? null,
        kind: overrides.kind ?? "IMAGE",
        storageKey: `ws/${workspaceId}/${suffix}.jpg`,
        originalFilename: `${label}.jpg`,
        mimeType: overrides.kind === "VIDEO" ? "video/mp4" : "image/jpeg",
        sizeBytes: 1024,
        width: overrides.kind === "VIDEO" ? null : 800,
        height: overrides.kind === "VIDEO" ? null : 600,
        sortOrder: overrides.sortOrder ?? 0,
        status: overrides.status ?? "READY",
      },
    });
  }

  async function createContent(
    db: Db,
    input: {
      workspaceId: string;
      authorId: string;
      status?:
        | "DRAFT"
        | "PENDING_APPROVAL"
        | "REJECTED"
        | "APPROVED"
        | "SCHEDULED"
        | "PROCESSING"
        | "PUBLISHED"
        | "FAILED"
        | "CANCELLED";
      caption?: string | null;
      version?: number;
      approvedAt?: Date | null;
      approvedById?: string | null;
    },
  ) {
    return db.content.create({
      data: {
        workspaceId: input.workspaceId,
        authorId: input.authorId,
        kind: "PAGE_POST",
        title: `Konten ${randomUUID().slice(0, 8)}`,
        caption: input.caption ?? null,
        tone: "CASUAL",
        status: input.status ?? "DRAFT",
        version: input.version ?? 1,
        approvedAt: input.approvedAt ?? null,
        approvedById: input.approvedById ?? null,
      },
    });
  }

  async function createSchedule(
    db: Db,
    input: {
      workspaceId: string;
      contentId: string;
      pageId: string;
      status: "SCHEDULED" | "HELD" | "PROCESSING" | "PUBLISHED" | "FAILED" | "CANCELLED";
      scheduledFor?: Date;
    },
  ) {
    return db.pageSchedule.create({
      data: {
        workspaceId: input.workspaceId,
        contentId: input.contentId,
        pageId: input.pageId,
        scheduledFor: input.scheduledFor ?? new Date(Date.now() + 60 * 60 * 1000),
        status: input.status,
      },
    });
  }

  async function enqueueDelayed(schedule: { id: string; scheduledFor: Date }) {
    const jobId = await enqueuePublish({
      scheduleId: schedule.id,
      scheduledFor: schedule.scheduledFor.getTime(),
    });
    createdJobIds.push(jobId);
    return jobId;
  }

  async function hasJob(jobId: string) {
    const job = await getQueue(QUEUE_NAMES.publishPage).getJob(jobId);
    return Boolean(job);
  }

  it("create: draft DRAFT + ContentVersion v1 + media terurut + audit; media asing/role ditolak", async () => {
    const db = await loadDb();
    const workspaceA = await createWorkspace(db, "A");
    const workspaceB = await createWorkspace(db, "B");
    const editor = await addMember(db, workspaceA.workspace.id, "EDITOR", "Editor");
    const approver = await addMember(db, workspaceA.workspace.id, "APPROVER", "Approver");
    const mediaA1 = await createMedia(db, workspaceA.workspace.id, "A1");
    const mediaA2 = await createMedia(db, workspaceA.workspace.id, "A2", { kind: "VIDEO" });
    const uploading = await createMedia(db, workspaceA.workspace.id, "Uploading", {
      status: "UPLOADING",
    });
    const mediaB = await createMedia(db, workspaceB.workspace.id, "B");

    const baseInput = {
      kind: "PAGE_POST" as const,
      title: "  Promo Akhir Tahun  ",
      brief: "  Brief singkat  ",
      caption: "  Caption awal  ",
      tone: "PROMO" as const,
      mediaIds: [] as string[],
    };

    // Tamu & peran tanpa izin.
    expect(await saveContentDraft(baseInput)).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
    loginAs(approver, workspaceA.workspace.id);
    expect(await saveContentDraft(baseInput)).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });

    loginAs(editor, workspaceA.workspace.id);

    // Validasi Zod.
    expect(await saveContentDraft({ ...baseInput, title: "   " })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    expect(
      await saveContentDraft({ ...baseInput, mediaIds: [mediaA1.id, mediaA1.id] }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });

    // Media workspace lain / belum READY ditolak tanpa membuat konten.
    expect(await saveContentDraft({ ...baseInput, mediaIds: [mediaB.id] })).toMatchObject({
      ok: false,
      error: { code: "MEDIA_NOT_FOUND" },
    });
    expect(await saveContentDraft({ ...baseInput, mediaIds: [uploading.id] })).toMatchObject({
      ok: false,
      error: { code: "MEDIA_NOT_READY" },
    });
    expect(await db.content.count({ where: { workspaceId: workspaceA.workspace.id } })).toBe(0);

    const created = await saveContentDraft({
      ...baseInput,
      mediaIds: [mediaA2.id, mediaA1.id],
      captionSource: "AI",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.data).toMatchObject({ version: 1, status: "DRAFT", cancelledSchedules: 0 });
    const contentId = created.data.contentId;

    const content = await db.content.findUniqueOrThrow({ where: { id: contentId } });
    expect(content).toMatchObject({
      workspaceId: workspaceA.workspace.id,
      authorId: editor.id,
      kind: "PAGE_POST",
      title: "Promo Akhir Tahun",
      brief: "Brief singkat",
      caption: "Caption awal",
      tone: "PROMO",
      status: "DRAFT",
      version: 1,
    });

    const storedA1 = await db.contentMedia.findUniqueOrThrow({ where: { id: mediaA1.id } });
    const storedA2 = await db.contentMedia.findUniqueOrThrow({ where: { id: mediaA2.id } });
    expect(storedA2).toMatchObject({ contentId, sortOrder: 0 });
    expect(storedA1).toMatchObject({ contentId, sortOrder: 1 });

    const versions = await db.contentVersion.findMany({ where: { contentId } });
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({
      versionNo: 1,
      caption: "Caption awal",
      changeSource: "AI",
      changedById: editor.id,
    });
    const snapshot = versions[0]?.mediaSnapshot as Array<{ id: string; sortOrder: number }>;
    expect(snapshot.map((item) => item.id)).toEqual([mediaA2.id, mediaA1.id]);
    expect(snapshot.map((item) => item.sortOrder)).toEqual([0, 1]);

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: workspaceA.workspace.id, action: "content.created", entityId: contentId },
    });
    expect(audit).not.toBeNull();
    expect(audit).toMatchObject({ actorUserId: editor.id, entityType: "content" });

    // PROFILE_POST boleh dibuat tanpa caption/media; captionSource default USER.
    const profile = await saveContentDraft({
      kind: "PROFILE_POST",
      title: "Draft profil",
      tone: "CASUAL",
      mediaIds: [],
    });
    expect(profile.ok).toBe(true);
    if (!profile.ok) return;
    const profileVersion = await db.contentVersion.findFirstOrThrow({
      where: { contentId: profile.data.contentId },
    });
    expect(profileVersion).toMatchObject({ versionNo: 1, caption: null, changeSource: "USER" });
    expect(profileVersion.mediaSnapshot).toEqual([]);
  });

  it("autosave tanpa perubahan no-op; versi tidak pernah > 5; title-only tanpa versi baru", async () => {
    const db = await loadDb();
    const { workspace, owner } = await createWorkspace(db, "Versions");
    loginAs(owner, workspace.id);
    const media = await createMedia(db, workspace.id, "V");

    const input = {
      kind: "PAGE_POST" as const,
      title: "Judul awal",
      brief: "Brief",
      caption: "Caption awal",
      tone: "CASUAL" as const,
      mediaIds: [media.id],
    };
    const created = await saveContentDraft(input);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const contentId = created.data.contentId;

    const same = await saveContentDraft({ ...input, contentId });
    expect(same.ok).toBe(true);
    if (!same.ok) return;
    expect(same.data).toMatchObject({ contentId, version: 1, status: "DRAFT" });
    expect(await db.contentVersion.count({ where: { contentId } })).toBe(1);
    expect(
      await db.auditLog.count({
        where: { workspaceId: workspace.id, action: "content.updated", entityId: contentId },
      }),
    ).toBe(0);

    // Title-only berubah: content updated, tetapi caption/media sama -> tidak ada versi baru.
    const titleOnly = await saveContentDraft({ ...input, contentId, title: "Judul baru" });
    expect(titleOnly.ok).toBe(true);
    if (!titleOnly.ok) return;
    expect(titleOnly.data.version).toBe(1);
    expect(await db.contentVersion.count({ where: { contentId } })).toBe(1);

    for (let i = 1; i <= 6; i += 1) {
      const result = await saveContentDraft({ ...input, contentId, caption: `Caption ${i}` });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.data.version).toBe(1 + i);
    }

    const content = await db.content.findUniqueOrThrow({ where: { id: contentId } });
    expect(content.version).toBe(7);
    expect(content.caption).toBe("Caption 6");

    const versions = await db.contentVersion.findMany({
      where: { contentId },
      orderBy: { versionNo: "asc" },
    });
    expect(versions).toHaveLength(5);
    expect(versions.map((version) => version.versionNo)).toEqual([3, 4, 5, 6, 7]);
    expect(versions.at(-1)?.caption).toBe("Caption 6");
  });

  it("aturan edit per status: PENDING_APPROVAL, PROCESSING, PUBLISHED, REJECTED, APPROVED, FAILED", async () => {
    const db = await loadDb();
    const workspaceA = await createWorkspace(db, "Statuses");
    const editor = await addMember(db, workspaceA.workspace.id, "EDITOR", "StatusEditor");
    const workspaceId = workspaceA.workspace.id;
    const page = workspaceA.page;
    loginAs(editor, workspaceId);

    const draftEdit = async (
      contentId: string,
      caption: string,
      extra: Record<string, unknown> = {},
    ) =>
      saveContentDraft({
        contentId,
        kind: "PAGE_POST",
        title: "Judul",
        brief: "Brief",
        caption,
        tone: "CASUAL",
        mediaIds: [],
        ...extra,
      });

    // PENDING_APPROVAL ditolak 409.
    const pending = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "PENDING_APPROVAL",
      caption: "Lama",
    });
    expect(await draftEdit(pending.id, "Baru")).toMatchObject({
      ok: false,
      error: { code: "CONTENT_PENDING_APPROVAL" },
    });
    expect((await db.content.findUniqueOrThrow({ where: { id: pending.id } })).caption).toBe("Lama");

    // Jadwal PROCESSING ditolak 409.
    const processing = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "APPROVED",
      caption: "Lama",
    });
    await createSchedule(db, {
      workspaceId,
      contentId: processing.id,
      pageId: page.id,
      status: "PROCESSING",
    });
    expect(await draftEdit(processing.id, "Baru")).toMatchObject({
      ok: false,
      error: { code: "CONTENT_PROCESSING" },
    });
    expect((await db.content.findUniqueOrThrow({ where: { id: processing.id } })).caption).toBe(
      "Lama",
    );

    // Jadwal PUBLISHED ditolak 409 read-only.
    const published = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "SCHEDULED",
      caption: "Lama",
    });
    await createSchedule(db, {
      workspaceId,
      contentId: published.id,
      pageId: page.id,
      status: "PUBLISHED",
    });
    expect(await draftEdit(published.id, "Baru")).toMatchObject({
      ok: false,
      error: { code: "CONTENT_READ_ONLY" },
    });

    // REJECTED -> DRAFT, versi baru.
    const rejected = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "REJECTED",
      caption: "Lama",
    });
    const rejectedResult = await draftEdit(rejected.id, "Revisi");
    expect(rejectedResult.ok).toBe(true);
    if (rejectedResult.ok) {
      expect(rejectedResult.data).toMatchObject({ status: "DRAFT", version: 2 });
    }
    const rejectedStored = await db.content.findUniqueOrThrow({ where: { id: rejected.id } });
    expect(rejectedStored).toMatchObject({ status: "DRAFT", version: 2, caption: "Revisi" });
    expect(
      await db.contentVersion.count({ where: { contentId: rejected.id, versionNo: 2 } }),
    ).toBe(1);

    // APPROVED: save tanpa perubahan mempertahankan approval; perubahan mengosongkan approval & -> DRAFT.
    const approved = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "APPROVED",
      caption: "Lama",
      approvedAt: new Date(),
      approvedById: editor.id,
    });
    const approvedNoop = await saveContentDraft({
      contentId: approved.id,
      kind: "PAGE_POST",
      title: approved.title,
      brief: null,
      caption: "Lama",
      tone: "CASUAL",
      mediaIds: [],
    });
    expect(approvedNoop.ok).toBe(true);
    if (approvedNoop.ok) {
      expect(approvedNoop.data).toMatchObject({ status: "APPROVED", version: 1 });
    }
    const approvedStoredNoop = await db.content.findUniqueOrThrow({ where: { id: approved.id } });
    expect(approvedStoredNoop.approvedAt).not.toBeNull();
    expect(await db.contentVersion.count({ where: { contentId: approved.id } })).toBe(0);

    const approvedChanged = await draftEdit(approved.id, "Berubah");
    expect(approvedChanged.ok).toBe(true);
    if (approvedChanged.ok) {
      expect(approvedChanged.data).toMatchObject({ status: "DRAFT", version: 2 });
    }
    const approvedStored = await db.content.findUniqueOrThrow({ where: { id: approved.id } });
    expect(approvedStored).toMatchObject({
      status: "DRAFT",
      version: 2,
      approvedAt: null,
      approvedById: null,
    });

    // Hanya jadwal FAILED: boleh diedit, status -> DRAFT, baris FAILED dipertahankan.
    const failed = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "FAILED",
      caption: "Lama",
    });
    const failedSchedule = await createSchedule(db, {
      workspaceId,
      contentId: failed.id,
      pageId: page.id,
      status: "FAILED",
    });
    const failedResult = await draftEdit(failed.id, "Perbaiki");
    expect(failedResult.ok).toBe(true);
    if (failedResult.ok) {
      expect(failedResult.data).toMatchObject({
        status: "DRAFT",
        version: 2,
        cancelledSchedules: 0,
      });
    }
    const failedStored = await db.content.findUniqueOrThrow({ where: { id: failed.id } });
    expect(failedStored).toMatchObject({ status: "DRAFT", caption: "Perbaiki" });
    const failedScheduleStored = await db.pageSchedule.findUniqueOrThrow({
      where: { id: failedSchedule.id },
    });
    expect(failedScheduleStored.status).toBe("FAILED");
    expect(failedScheduleStored.cancelledAt).toBeNull();
  });

  it("edit terjadwal dengan konfirmasi membatalkan jadwal non-terminal, menghapus job, mengosongkan approval", async () => {
    const db = await loadDb();
    const workspaceA = await createWorkspace(db, "Schedules");
    const editor = await addMember(db, workspaceA.workspace.id, "EDITOR", "ScheduleEditor");
    const workspaceId = workspaceA.workspace.id;
    loginAs(editor, workspaceId);

    const content = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "SCHEDULED",
      caption: "Lama",
      approvedAt: new Date(),
      approvedById: workspaceA.owner.id,
    });
    const page2 = await createPage(db, workspaceId, "S2");
    const page3 = await createPage(db, workspaceId, "S3");
    const scheduled = await createSchedule(db, {
      workspaceId,
      contentId: content.id,
      pageId: workspaceA.page.id,
      status: "SCHEDULED",
    });
    const held = await createSchedule(db, {
      workspaceId,
      contentId: content.id,
      pageId: page2.id,
      status: "HELD",
    });
    const failed = await createSchedule(db, {
      workspaceId,
      contentId: content.id,
      pageId: page3.id,
      status: "FAILED",
    });
    const scheduledJob = await enqueueDelayed(scheduled);
    const heldJob = await enqueueDelayed(held);
    expect(await hasJob(scheduledJob)).toBe(true);
    expect(await hasJob(heldJob)).toBe(true);

    const input = {
      contentId: content.id,
      kind: "PAGE_POST" as const,
      title: content.title,
      brief: null,
      caption: "Baru",
      tone: "CASUAL" as const,
      mediaIds: [],
    };

    const withoutConfirm = await saveContentDraft(input);
    expect(withoutConfirm).toMatchObject({
      ok: false,
      error: { code: "SCHEDULES_WILL_BE_CANCELLED" },
    });
    if (!withoutConfirm.ok) {
      expect(withoutConfirm.error.details).toMatchObject({ scheduleCount: 2 });
    }
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).caption).toBe("Lama");
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).approvedAt).not.toBeNull();
    expect(await hasJob(scheduledJob)).toBe(true);
    expect(await hasJob(heldJob)).toBe(true);

    const confirmed = await saveContentDraft({ ...input, confirmCancelSchedules: true });
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    expect(confirmed.data).toMatchObject({
      contentId: content.id,
      status: "DRAFT",
      version: 2,
      cancelledSchedules: 2,
    });

    const stored = await db.content.findUniqueOrThrow({ where: { id: content.id } });
    expect(stored).toMatchObject({
      status: "DRAFT",
      caption: "Baru",
      version: 2,
      approvedAt: null,
      approvedById: null,
    });
    expect(await hasJob(scheduledJob)).toBe(false);
    expect(await hasJob(heldJob)).toBe(false);

    const storedScheduled = await db.pageSchedule.findUniqueOrThrow({ where: { id: scheduled.id } });
    const storedHeld = await db.pageSchedule.findUniqueOrThrow({ where: { id: held.id } });
    const storedFailed = await db.pageSchedule.findUniqueOrThrow({ where: { id: failed.id } });
    for (const row of [storedScheduled, storedHeld]) {
      expect(row.status).toBe("CANCELLED");
      expect(row.cancelledAt).not.toBeNull();
      expect(row.nextAttemptAt).toBeNull();
    }
    expect(storedFailed.status).toBe("FAILED");
    expect(storedFailed.cancelledAt).toBeNull();

    const audit = await db.auditLog.findFirst({
      where: { workspaceId, action: "content.updated", entityId: content.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).not.toBeNull();
    expect(audit?.metadata).toMatchObject({ cancelledSchedules: 2, version: 2 });
  });

  it("media: keluar -> PENDING_DELETE, urutan + versi, media asing/bound ditolak, isolasi workspace", async () => {
    const db = await loadDb();
    const workspaceA = await createWorkspace(db, "MediaA");
    const workspaceB = await createWorkspace(db, "MediaB");
    const editorA = await addMember(db, workspaceA.workspace.id, "EDITOR", "MediaEditor");
    const editorB = await addMember(db, workspaceB.workspace.id, "EDITOR", "MediaEditorB");
    const approverA = await addMember(db, workspaceA.workspace.id, "APPROVER", "MediaApprover");
    const workspaceId = workspaceA.workspace.id;
    const editor = editorA;
    loginAs(editor, workspaceId);

    const media1 = await createMedia(db, workspaceId, "M1");
    const media2 = await createMedia(db, workspaceId, "M2");
    const media3 = await createMedia(db, workspaceId, "M3");
    const uploading = await createMedia(db, workspaceId, "Uploading", { status: "UPLOADING" });
    const mediaOtherWorkspace = await createMedia(db, workspaceB.workspace.id, "OtherWs");

    const editable = (overrides: Record<string, unknown> = {}) => ({
      kind: "PAGE_POST" as const,
      title: "Media",
      brief: null,
      caption: "Caption media",
      tone: "CASUAL" as const,
      mediaIds: [] as string[],
      ...overrides,
    });

    const created = await saveContentDraft(editable({ mediaIds: [media1.id, media2.id] }));
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const contentId = created.data.contentId;

    // No-op save tidak menambah versi.
    const same = await saveContentDraft(
      editable({ contentId, mediaIds: [media1.id, media2.id] }),
    );
    expect(same.ok).toBe(true);
    if (same.ok) expect(same.data.version).toBe(1);
    expect(await db.contentVersion.count({ where: { contentId } })).toBe(1);

    // Ganti media: media1 keluar -> PENDING_DELETE, media3 masuk urutan pertama.
    const replaced = await saveContentDraft(
      editable({ contentId, mediaIds: [media3.id, media2.id] }),
    );
    expect(replaced.ok).toBe(true);
    if (replaced.ok) expect(replaced.data.version).toBe(2);
    expect((await db.contentMedia.findUniqueOrThrow({ where: { id: media1.id } })).status).toBe(
      "PENDING_DELETE",
    );
    expect(await db.contentMedia.findUniqueOrThrow({ where: { id: media3.id } })).toMatchObject({
      contentId,
      sortOrder: 0,
    });
    expect(await db.contentMedia.findUniqueOrThrow({ where: { id: media2.id } })).toMatchObject({
      contentId,
      sortOrder: 1,
    });

    // Media terikat konten lain ditolak.
    const otherContent = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      caption: "Konten lain",
    });
    const boundMedia = await createMedia(db, workspaceId, "Bound", { contentId: otherContent.id });
    expect(
      await saveContentDraft(editable({ contentId, mediaIds: [media2.id, media3.id, boundMedia.id] })),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(
      await saveContentDraft(editable({ contentId, mediaIds: [mediaOtherWorkspace.id] })),
    ).toMatchObject({ ok: false, error: { code: "MEDIA_NOT_FOUND" } });
    expect(
      await saveContentDraft(editable({ contentId, mediaIds: [uploading.id] })),
    ).toMatchObject({ ok: false, error: { code: "MEDIA_NOT_READY" } });
    expect((await db.content.findUniqueOrThrow({ where: { id: contentId } })).version).toBe(2);

    // saveMediaOrder: urutan berubah -> sortOrder + versi baru; sama -> no-op.
    const reordered = await saveMediaOrder({ contentId, mediaIds: [media2.id, media3.id] });
    expect(reordered.ok).toBe(true);
    if (reordered.ok) expect(reordered.data).toMatchObject({ contentId, version: 3, status: "DRAFT" });
    expect((await db.contentMedia.findUniqueOrThrow({ where: { id: media2.id } })).sortOrder).toBe(0);
    expect((await db.contentMedia.findUniqueOrThrow({ where: { id: media3.id } })).sortOrder).toBe(1);
    const versions = await db.contentVersion.findMany({
      where: { contentId },
      orderBy: { versionNo: "asc" },
    });
    expect(versions).toHaveLength(3);
    const latestSnapshot = versions.at(-1)?.mediaSnapshot as Array<{ id: string }>;
    expect(latestSnapshot.map((item) => item.id)).toEqual([media2.id, media3.id]);
    const auditCountAfterReorder = await db.auditLog.count({
      where: { workspaceId, action: "content.updated", entityId: contentId },
    });
    expect(auditCountAfterReorder).toBeGreaterThan(0);

    const sameOrder = await saveMediaOrder({ contentId, mediaIds: [media2.id, media3.id] });
    expect(sameOrder.ok).toBe(true);
    if (sameOrder.ok) expect(sameOrder.data).toMatchObject({ version: 3, status: "DRAFT" });
    expect(await db.contentVersion.count({ where: { contentId } })).toBe(3);
    expect(
      await db.auditLog.count({
        where: { workspaceId, action: "content.updated", entityId: contentId },
      }),
    ).toBe(auditCountAfterReorder);

    // Media bukan milik konten / tidak lengkap ditolak.
    expect(
      await saveMediaOrder({ contentId, mediaIds: [mediaOtherWorkspace.id, media3.id] }),
    ).toMatchObject({ ok: false, error: { code: "MEDIA_NOT_FOUND" } });
    expect(await saveMediaOrder({ contentId, mediaIds: [media2.id] })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    expect(await saveMediaOrder({ contentId, mediaIds: [media1.id, media2.id] })).toMatchObject({
      ok: false,
      error: { code: "MEDIA_NOT_FOUND" },
    });

    // Isolasi workspace & peran.
    loginAs(editorB, workspaceB.workspace.id);
    expect(await saveContentDraft(editable({ contentId, mediaIds: [] }))).toMatchObject({
      ok: false,
      error: { code: "CONTENT_NOT_FOUND" },
    });
    expect(await saveMediaOrder({ contentId, mediaIds: [] })).toMatchObject({
      ok: false,
      error: { code: "CONTENT_NOT_FOUND" },
    });

    loginAs(approverA, workspaceId);
    expect(await saveMediaOrder({ contentId, mediaIds: [media2.id, media3.id] })).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });

    // saveMediaOrder pada konten dengan jadwal aktif perlu konfirmasi (tidak tersedia di action ini).
    const scheduledContent = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "SCHEDULED",
      caption: "Terjadwal",
    });
    await createSchedule(db, {
      workspaceId,
      contentId: scheduledContent.id,
      pageId: workspaceA.page.id,
      status: "SCHEDULED",
    });
    loginAs(editor, workspaceId);
    expect(await saveMediaOrder({ contentId: scheduledContent.id, mediaIds: [] })).toMatchObject({
      ok: false,
      error: { code: "SCHEDULES_WILL_BE_CANCELLED" },
    });
  });

  it("deleteContent: soft delete, batalkan jadwal aktif + hapus job, media PENDING_DELETE, reminder CANCELLED, PROCESSING ditolak", async () => {
    const db = await loadDb();
    const workspaceA = await createWorkspace(db, "DeleteA");
    const workspaceB = await createWorkspace(db, "DeleteB");
    const workspaceId = workspaceA.workspace.id;
    const editor = await addMember(db, workspaceId, "EDITOR", "DeleteEditor");
    const approver = await addMember(db, workspaceId, "APPROVER", "DeleteApprover");
    const editorB = await addMember(db, workspaceB.workspace.id, "EDITOR", "DeleteEditorB");
    const page2 = await createPage(db, workspaceId, "DeleteS2");
    const page3 = await createPage(db, workspaceId, "DeleteS3");
    const page4 = await createPage(db, workspaceId, "DeleteS4");

    const content = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "SCHEDULED",
      caption: "Akan dihapus",
      approvedAt: new Date(),
      approvedById: workspaceA.owner.id,
    });
    const mediaReady = await createMedia(db, workspaceId, "DeleteReady", {
      contentId: content.id,
    });
    const mediaUploading = await createMedia(db, workspaceId, "DeleteUploading", {
      contentId: content.id,
      status: "UPLOADING",
    });
    await db.profileReminder.create({
      data: {
        contentId: content.id,
        workspaceId,
        remindAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    const scheduled = await createSchedule(db, {
      workspaceId,
      contentId: content.id,
      pageId: workspaceA.page.id,
      status: "SCHEDULED",
    });
    const held = await createSchedule(db, {
      workspaceId,
      contentId: content.id,
      pageId: page2.id,
      status: "HELD",
    });
    const failed = await createSchedule(db, {
      workspaceId,
      contentId: content.id,
      pageId: page3.id,
      status: "FAILED",
    });
    const published = await createSchedule(db, {
      workspaceId,
      contentId: content.id,
      pageId: page4.id,
      status: "PUBLISHED",
    });
    const scheduledJob = await enqueueDelayed(scheduled);
    const heldJob = await enqueueDelayed(held);
    expect(await hasJob(scheduledJob)).toBe(true);
    expect(await hasJob(heldJob)).toBe(true);

    // Validasi input, tamu, peran tanpa izin, dan workspace lain.
    expect(await deleteContent({ contentId: "bukan-uuid" })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    expect(await deleteContent({ contentId: content.id })).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
    loginAs(approver, workspaceId);
    expect(await deleteContent({ contentId: content.id })).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
    loginAs(editorB, workspaceB.workspace.id);
    expect(await deleteContent({ contentId: content.id })).toMatchObject({
      ok: false,
      error: { code: "CONTENT_NOT_FOUND" },
    });
    expect((await db.content.findUniqueOrThrow({ where: { id: content.id } })).deletedAt).toBeNull();
    expect(await hasJob(scheduledJob)).toBe(true);
    expect(await hasJob(heldJob)).toBe(true);

    loginAs(editor, workspaceId);
    const deleted = await deleteContent({ contentId: content.id });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(deleted.data).toEqual({ contentId: content.id, cancelledSchedules: 2 });

    const stored = await db.content.findUniqueOrThrow({ where: { id: content.id } });
    expect(stored.deletedAt).not.toBeNull();
    expect(
      await db.content.findFirst({ where: { id: content.id, workspaceId, deletedAt: null } }),
    ).toBeNull();

    const storedScheduled = await db.pageSchedule.findUniqueOrThrow({ where: { id: scheduled.id } });
    const storedHeld = await db.pageSchedule.findUniqueOrThrow({ where: { id: held.id } });
    for (const row of [storedScheduled, storedHeld]) {
      expect(row.status).toBe("CANCELLED");
      expect(row.cancelledAt).not.toBeNull();
      expect(row.nextAttemptAt).toBeNull();
    }
    expect(await hasJob(scheduledJob)).toBe(false);
    expect(await hasJob(heldJob)).toBe(false);
    for (const kept of [failed, published]) {
      const row = await db.pageSchedule.findUniqueOrThrow({ where: { id: kept.id } });
      expect(row.status).toBe(kept.status);
      expect(row.cancelledAt).toBeNull();
    }

    for (const mediaId of [mediaReady.id, mediaUploading.id]) {
      const media = await db.contentMedia.findUniqueOrThrow({ where: { id: mediaId } });
      expect(media.status).toBe("PENDING_DELETE");
    }
    const reminder = await db.profileReminder.findUniqueOrThrow({
      where: { contentId: content.id },
    });
    expect(reminder.status).toBe("CANCELLED");

    const audit = await db.auditLog.findFirst({
      where: { workspaceId, action: "content.deleted", entityId: content.id },
    });
    expect(audit).not.toBeNull();
    expect(audit).toMatchObject({ actorUserId: editor.id, entityType: "content" });
    expect(audit?.metadata).toMatchObject({ contentId: content.id, cancelledSchedules: 2 });

    // Sudah dihapus -> 404.
    expect(await deleteContent({ contentId: content.id })).toMatchObject({
      ok: false,
      error: { code: "CONTENT_NOT_FOUND" },
    });

    // Jadwal PROCESSING menolak 409 dan tidak mengubah apa pun.
    const processing = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "PROCESSING",
      caption: "Sedang diproses",
    });
    const processingMedia = await createMedia(db, workspaceId, "ProcessingMedia", {
      contentId: processing.id,
    });
    const processingSchedule = await createSchedule(db, {
      workspaceId,
      contentId: processing.id,
      pageId: workspaceA.page.id,
      status: "PROCESSING",
    });
    const siblingSchedule = await createSchedule(db, {
      workspaceId,
      contentId: processing.id,
      pageId: page2.id,
      status: "SCHEDULED",
    });
    const siblingJob = await enqueueDelayed(siblingSchedule);
    expect(await deleteContent({ contentId: processing.id })).toMatchObject({
      ok: false,
      error: { code: "CONTENT_PROCESSING" },
    });
    expect((await db.content.findUniqueOrThrow({ where: { id: processing.id } })).deletedAt).toBeNull();
    expect((await db.contentMedia.findUniqueOrThrow({ where: { id: processingMedia.id } })).status).toBe(
      "READY",
    );
    expect(
      (await db.pageSchedule.findUniqueOrThrow({ where: { id: processingSchedule.id } })).status,
    ).toBe("PROCESSING");
    expect(
      (await db.pageSchedule.findUniqueOrThrow({ where: { id: siblingSchedule.id } })).status,
    ).toBe("SCHEDULED");
    expect(await hasJob(siblingJob)).toBe(true);

    // Status PROCESSING tanpa baris jadwal juga ditolak 409.
    const processingStatusOnly = await createContent(db, {
      workspaceId,
      authorId: editor.id,
      status: "PROCESSING",
      caption: "Diproses tanpa jadwal",
    });
    expect(await deleteContent({ contentId: processingStatusOnly.id })).toMatchObject({
      ok: false,
      error: { code: "CONTENT_PROCESSING" },
    });
  });
});
