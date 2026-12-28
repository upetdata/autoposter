import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import IORedis from "ioredis";
import { loadRootEnv } from "@autoposter/config";
import { createRateLimiter, type RateLimiter } from "@autoposter/core";
import { presignRateLimitKey } from "./upload-service";

loadRootEnv(process.cwd());

const authState = vi.hoisted(() => ({ userId: "" }));

const storage = vi.hoisted(() => ({
  presignPut: vi.fn(),
  presignGet: vi.fn(),
  headObject: vi.fn(),
  getObjectStream: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  SESSION_ABSOLUTE_DAYS: 30,
  getAuth: () => ({
    api: {
      getSession: async () => {
        if (!authState.userId) return null;
        const now = Date.now();
        return {
          session: {
            id: globalThis.crypto.randomUUID(),
            token: `token-${authState.userId}`,
            userId: authState.userId,
            createdAt: new Date(now - 60_000),
            expiresAt: new Date(now + 24 * 60 * 60 * 1000),
          },
          user: {
            id: authState.userId,
            name: "Tester Upload",
            email: "uploader@example.test",
            emailVerified: true,
          },
        };
      },
      signOut: async () => undefined,
    },
  }),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

vi.mock("@autoposter/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@autoposter/storage")>();
  return {
    ...actual,
    presignPut: storage.presignPut,
    presignGet: storage.presignGet,
    headObject: storage.headObject,
    getObjectStream: storage.getObjectStream,
  };
});

const { POST: presignPOST } = await import("@/app/api/uploads/presign/route");
const { POST: completePOST } = await import("@/app/api/uploads/[mediaId]/complete/route");

const hasDatabase = Boolean(process.env.DATABASE_URL);
const hasRedis = Boolean(process.env.REDIS_URL);
const describeDb = hasDatabase && hasRedis ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const BASE_HEADERS = { "content-type": "application/json" };

function workspaceHeaders(workspaceId: string): Record<string, string> {
  return { ...BASE_HEADERS, cookie: `autoposter.workspace=${workspaceId}` };
}

function callPresign(body: unknown, workspaceId: string): Promise<Response> {
  return presignPOST(
    new Request("http://localhost:3000/api/uploads/presign", {
      method: "POST",
      headers: workspaceHeaders(workspaceId),
      body: JSON.stringify(body),
    }),
  );
}

function callComplete(mediaId: string, workspaceId: string): Promise<Response> {
  return completePOST(
    new Request(`http://localhost:3000/api/uploads/${mediaId}/complete`, {
      method: "POST",
      headers: workspaceHeaders(workspaceId),
    }),
    { params: Promise.resolve({ mediaId }) },
  );
}

const imageBody = (contentId: string | null, overrides: Record<string, unknown> = {}) => ({
  contentId,
  filename: "foto.png",
  mimeType: "image/png",
  sizeBytes: 2048,
  kind: "IMAGE",
  ...overrides,
});

describeDb("upload T-39 (Postgres + Redis nyata)", () => {
  const userIds: string[] = [];
  const workspaceIds: string[] = [];
  let redis: IORedis;
  let limiter: RateLimiter;

  beforeAll(async () => {
    redis = new IORedis(process.env.REDIS_URL as string, {
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    });
    await redis.connect();
    limiter = createRateLimiter(redis);
  });

  afterAll(async () => {
    if (hasDatabase && (userIds.length > 0 || workspaceIds.length > 0)) {
      const db = await loadDb();
      await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await redis?.quit();
  });

  beforeEach(() => {
    authState.userId = "";
    storage.presignPut.mockReset().mockImplementation(async ({ key }: { key: string }) => {
      return `https://r2.example.test/put/${key}`;
    });
    storage.presignGet.mockReset().mockImplementation(async ({ key }: { key: string }) => {
      return `https://r2.example.test/get/${key}`;
    });
    storage.headObject.mockReset();
    storage.getObjectStream.mockReset();
  });

  async function createUser(db: Db, label: string, role: string, workspaceId?: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `upload-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(user.id);

    if (workspaceId) {
      await db.workspaceMember.create({
        data: { workspaceId, userId: user.id, role: role as "OWNER" },
      });
      return { user, workspaceId };
    }

    const workspace = await db.workspace.create({
      data: {
        name: `Workspace ${label} ${suffix}`,
        members: { create: { userId: user.id, role: role as "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    return { user, workspaceId: workspace.id, workspace };
  }

  async function setup(label: string) {
    const db = await loadDb();
    const { user, workspace, workspaceId } = (await createUser(db, label, "OWNER")) as {
      user: { id: string; email: string };
      workspace: { id: string };
      workspaceId: string;
    };
    const content = await db.content.create({
      data: {
        workspaceId,
        authorId: user.id,
        kind: "PAGE_POST",
        title: `Content ${label}`,
      },
    });
    return { db, user, workspace, workspaceId, content };
  }

  it("presign sukses: baris UPLOADING, sortOrder berikutnya, URL 10 menit", async () => {
    const { db, user, workspaceId, content } = await setup("Presign");
    authState.userId = user.id;
    await limiter.reset(presignRateLimitKey(user.id));

    const first = await callPresign(imageBody(content.id), workspaceId);
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      mediaId: string;
      uploadUrl: string;
      storageKey: string;
      expiresInSeconds: number;
    };
    expect(firstBody.expiresInSeconds).toBe(600);
    expect(firstBody.uploadUrl).toBe(`https://r2.example.test/put/${firstBody.storageKey}`);
    expect(firstBody.storageKey).toMatch(
      new RegExp(`^ws/${workspaceId}/${firstBody.mediaId}/[0-9a-f-]+\\.png$`),
    );
    expect(storage.presignPut).toHaveBeenCalledWith({
      key: firstBody.storageKey,
      contentType: "image/png",
      contentLength: 2048,
      expiresIn: 600,
    });

    const firstRow = await db.contentMedia.findUniqueOrThrow({
      where: { id: firstBody.mediaId },
    });
    expect(firstRow).toMatchObject({
      contentId: content.id,
      workspaceId,
      kind: "IMAGE",
      originalFilename: "foto.png",
      mimeType: "image/png",
      sizeBytes: 2048,
      sortOrder: 0,
      status: "UPLOADING",
    });

    const second = await callPresign(
      imageBody(content.id, { filename: "klip.mp4", mimeType: "video/mp4", sizeBytes: 4096, kind: "VIDEO" }),
      workspaceId,
    );
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { mediaId: string; storageKey: string };
    expect(secondBody.storageKey.endsWith(".mp4")).toBe(true);
    expect(
      (await db.contentMedia.findUniqueOrThrow({ where: { id: secondBody.mediaId } })).sortOrder,
    ).toBe(1);

    const unattached = await callPresign(imageBody(null), workspaceId);
    expect(unattached.status).toBe(200);
    const unattachedBody = (await unattached.json()) as { mediaId: string };
    const unattachedRow = await db.contentMedia.findUniqueOrThrow({
      where: { id: unattachedBody.mediaId },
    });
    expect(unattachedRow.contentId).toBeNull();
    expect(unattachedRow.sortOrder).toBe(0);
  });

  it("MIME/ukuran/kind tidak diizinkan ditolak 400 tanpa membuat baris media", async () => {
    const { db, user, workspaceId, content } = await setup("Invalid");
    authState.userId = user.id;
    await limiter.reset(presignRateLimitKey(user.id));

    const cases = [
      imageBody(content.id, { mimeType: "image/gif" }),
      imageBody(content.id, { sizeBytes: 10 * 1024 * 1024 + 1 }),
      imageBody(content.id, { mimeType: "video/mp4", kind: "IMAGE" }),
      imageBody(content.id, { mimeType: "image/png", kind: "VIDEO" }),
      imageBody(content.id, { mimeType: "video/mp4", kind: "VIDEO", sizeBytes: 50 * 1024 * 1024 + 1 }),
      imageBody(content.id, { kind: "AUDIO" }),
    ];

    for (const body of cases) {
      const response = await callPresign(body, workspaceId);
      expect(response.status).toBe(400);
      const parsed = (await response.json()) as { error: { code: string } };
      expect(parsed.error.code).toBe("VALIDATION_ERROR");
    }

    expect(await db.contentMedia.count({ where: { workspaceId } })).toBe(0);
    expect(storage.presignPut).not.toHaveBeenCalled();
  });

  it("presign menolak konten workspace lain, soft-deleted, dan tidak dapat diedit", async () => {
    const { db, user, workspaceId, content } = await setup("Guard");
    const other = await setup("Other");
    authState.userId = user.id;
    await limiter.reset(presignRateLimitKey(user.id));

    // Konten milik workspace lain.
    expect((await callPresign(imageBody(other.content.id), workspaceId)).status).toBe(404);

    // Soft-deleted.
    const deleted = await db.content.create({
      data: {
        workspaceId,
        authorId: user.id,
        kind: "PAGE_POST",
        title: "Deleted",
        deletedAt: new Date(),
      },
    });
    expect((await callPresign(imageBody(deleted.id), workspaceId)).status).toBe(404);

    // PENDING_APPROVAL.
    const pending = await db.content.create({
      data: { workspaceId, authorId: user.id, kind: "PAGE_POST", title: "Pending", status: "PENDING_APPROVAL" },
    });
    expect((await callPresign(imageBody(pending.id), workspaceId)).status).toBe(409);

    // Status PROCESSING / PUBLISHED.
    const processing = await db.content.create({
      data: { workspaceId, authorId: user.id, kind: "PAGE_POST", title: "Processing", status: "PROCESSING" },
    });
    expect((await callPresign(imageBody(processing.id), workspaceId)).status).toBe(409);

    const published = await db.content.create({
      data: { workspaceId, authorId: user.id, kind: "PAGE_POST", title: "Published", status: "PUBLISHED" },
    });
    expect((await callPresign(imageBody(published.id), workspaceId)).status).toBe(409);

    // Jadwal PROCESSING / PUBLISHED pada konten berstatus editable.
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Upload",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Upload",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
    const scheduledProcessing = await db.content.create({
      data: { workspaceId, authorId: user.id, kind: "PAGE_POST", title: "Schedule Processing" },
    });
    await db.pageSchedule.create({
      data: {
        workspaceId,
        contentId: scheduledProcessing.id,
        pageId: page.id,
        scheduledFor: new Date(Date.now() + 60 * 60_000),
        status: "PROCESSING",
      },
    });
    expect((await callPresign(imageBody(scheduledProcessing.id), workspaceId)).status).toBe(409);

    const scheduledPublished = await db.content.create({
      data: { workspaceId, authorId: user.id, kind: "PAGE_POST", title: "Schedule Published" },
    });
    await db.pageSchedule.create({
      data: {
        workspaceId,
        contentId: scheduledPublished.id,
        pageId: page.id,
        scheduledFor: new Date(Date.now() - 60 * 60_000),
        status: "PUBLISHED",
      },
    });
    expect((await callPresign(imageBody(scheduledPublished.id), workspaceId)).status).toBe(409);

    // Sanity: konten utama tetap bisa.
    expect((await callPresign(imageBody(content.id), workspaceId)).status).toBe(200);
    expect(await db.contentMedia.count({ where: { workspaceId } })).toBe(1);
    expect(storage.presignPut).toHaveBeenCalledTimes(1);
  });

  it("role tanpa izin (APPROVER) mendapat 403", async () => {
    const { db, workspaceId } = await setup("Role");
    const { user: approver } = await createUser(db, "Approver", "APPROVER", workspaceId);
    authState.userId = approver.id;

    const response = await callPresign(imageBody(null), workspaceId);
    expect(response.status).toBe(403);
    expect(await db.contentMedia.count({ where: { workspaceId } })).toBe(0);
    expect(storage.presignPut).not.toHaveBeenCalled();
  });

  it("complete: objek tidak ada atau ukuran tidak cocok -> FAILED 422, tidak pernah READY", async () => {
    const { db, user, workspaceId, content } = await setup("CompleteFail");
    authState.userId = user.id;
    await limiter.reset(presignRateLimitKey(user.id));

    const presign = await callPresign(imageBody(content.id), workspaceId);
    const { mediaId, storageKey } = (await presign.json()) as { mediaId: string; storageKey: string };

    storage.headObject.mockResolvedValueOnce({
      exists: false,
      contentLength: null,
      contentType: null,
    });
    const missing = await callComplete(mediaId, workspaceId);
    expect(missing.status).toBe(422);
    const missingBody = (await missing.json()) as { error: { code: string; message: string } };
    expect(missingBody.error.code).toBe("MEDIA_UPLOAD_FAILED");
    expect(missingBody.error.message).toContain("tidak ditemukan");
    expect((await db.contentMedia.findUniqueOrThrow({ where: { id: mediaId } })).status).toBe("FAILED");
    expect(storage.presignGet).not.toHaveBeenCalled();

    // Coba ulang dengan ukuran berbeda tetap 422 & FAILED.
    const presign2 = await callPresign(imageBody(content.id), workspaceId);
    const second = (await presign2.json()) as { mediaId: string; storageKey: string };
    storage.headObject.mockResolvedValueOnce({
      exists: true,
      contentLength: 1024,
      contentType: "image/png",
    });
    const mismatch = await callComplete(second.mediaId, workspaceId);
    expect(mismatch.status).toBe(422);
    const mismatchBody = (await mismatch.json()) as { error: { code: string; message: string } };
    expect(mismatchBody.error.code).toBe("MEDIA_UPLOAD_FAILED");
    expect(mismatchBody.error.message).toContain("Ukuran");
    const row = await db.contentMedia.findUniqueOrThrow({ where: { id: second.mediaId } });
    expect(row.status).toBe("FAILED");
    expect(row.status).not.toBe("READY");
    expect(storage.presignGet).not.toHaveBeenCalled();
    expect(storage.headObject).toHaveBeenCalledWith(storageKey);
  });

  it("complete sukses: dimensi gambar, READY, idempoten, workspace lain 404", async () => {
    const { db, user, workspaceId, content } = await setup("CompleteOk");
    const other = await setup("OtherComplete");
    authState.userId = user.id;
    await limiter.reset(presignRateLimitKey(user.id));

    const presign = await callPresign(
      imageBody(content.id, { sizeBytes: PNG_1X1.length }),
      workspaceId,
    );
    expect(presign.status).toBe(200);
    const { mediaId, storageKey } = (await presign.json()) as { mediaId: string; storageKey: string };

    storage.headObject.mockResolvedValueOnce({
      exists: true,
      contentLength: PNG_1X1.length,
      contentType: "image/png",
    });
    storage.getObjectStream.mockResolvedValueOnce(Readable.from(PNG_1X1));

    const first = await callComplete(mediaId, workspaceId);
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      media: { id: string; status: string; urlPreview: string };
    };
    expect(firstBody).toEqual({
      media: {
        id: mediaId,
        status: "READY",
        urlPreview: `https://r2.example.test/get/${storageKey}`,
      },
    });
    expect(storage.presignGet).toHaveBeenCalledWith({ key: storageKey, expiresIn: 600 });

    const saved = await db.contentMedia.findUniqueOrThrow({ where: { id: mediaId } });
    expect(saved).toMatchObject({
      status: "READY",
      width: 1,
      height: 1,
      durationSeconds: null,
    });
    expect(storage.headObject).toHaveBeenCalledTimes(1);
    expect(storage.getObjectStream).toHaveBeenCalledTimes(1);

    // Panggilan kedua idempoten: tidak HEAD ulang, respons setara.
    const second = await callComplete(mediaId, workspaceId);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(firstBody);
    expect(storage.headObject).toHaveBeenCalledTimes(1);
    expect(storage.getObjectStream).toHaveBeenCalledTimes(1);
    expect(storage.presignGet).toHaveBeenCalledTimes(2);

    // User workspace lain mendapat 404 dan tidak mengubah status.
    authState.userId = other.user.id;
    const forbidden = await callComplete(mediaId, other.workspaceId);
    expect(forbidden.status).toBe(404);
    const forbiddenBody = (await forbidden.json()) as { error: { code: string } };
    expect(forbiddenBody.error.code).toBe("MEDIA_NOT_FOUND");
    expect((await db.contentMedia.findUniqueOrThrow({ where: { id: mediaId } })).status).toBe("READY");
  });

  it("complete video: READY dengan durasi null tanpa membaca stream dimensi", async () => {
    const { db, user, workspaceId } = await setup("Video");
    authState.userId = user.id;
    await limiter.reset(presignRateLimitKey(user.id));

    const presign = await callPresign(
      imageBody(null, { filename: "klip.mp4", mimeType: "video/mp4", sizeBytes: 4096, kind: "VIDEO" }),
      workspaceId,
    );
    const { mediaId } = (await presign.json()) as { mediaId: string };
    storage.headObject.mockResolvedValueOnce({
      exists: true,
      contentLength: 4096,
      contentType: "video/mp4",
    });

    const complete = await callComplete(mediaId, workspaceId);
    expect(complete.status).toBe(200);
    expect(storage.getObjectStream).not.toHaveBeenCalled();
    const row = await db.contentMedia.findUniqueOrThrow({ where: { id: mediaId } });
    expect(row).toMatchObject({
      status: "READY",
      width: null,
      height: null,
      durationSeconds: null,
    });
  });

  it("rate limit presign 60/jam per user: ke-61 -> 429 + Retry-After", async () => {
    const { db, user, workspaceId } = await setup("RateLimit");
    authState.userId = user.id;
    const key = presignRateLimitKey(user.id);
    await limiter.reset(key);

    for (let i = 0; i < 60; i += 1) {
      const response = await callPresign(imageBody(null), workspaceId);
      expect(response.status).toBe(200);
    }

    const blocked = await callPresign(imageBody(null), workspaceId);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = (await blocked.json()) as { error: { code: string } };
    expect(body.error.code).toBe("RATE_LIMITED");
    expect(await db.contentMedia.count({ where: { workspaceId } })).toBe(60);
    expect(storage.presignPut).toHaveBeenCalledTimes(60);

    await limiter.reset(key);
  });
});
