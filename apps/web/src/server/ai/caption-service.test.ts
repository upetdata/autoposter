import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import IORedis from "ioredis";
import { loadRootEnv } from "@autoposter/config";
import {
  createRateLimiter,
  localDateInTimeZone,
  type RateLimiter,
} from "@autoposter/core";

loadRootEnv(process.cwd());

const authState = vi.hoisted(() => ({ userId: "" }));

const aiMock = vi.hoisted(() => ({
  generateCaptions: vi.fn(),
}));

const storage = vi.hoisted(() => ({
  presignGet: vi.fn(),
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
            name: "Tester AI",
            email: "ai-tester@example.test",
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
  return { ...actual, presignGet: storage.presignGet };
});

vi.mock("@autoposter/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@autoposter/ai")>();
  return { ...actual, generateCaptions: aiMock.generateCaptions };
});

const { POST: captionsPOST } = await import("@/app/api/ai/captions/route");
const { AiError } = await import("@autoposter/ai");
const {
  aiCaptionsRateLimitKey,
  generateCaptions: generateCaptionsService,
} = await import("@/server/ai/caption-service");

const hasDatabase = Boolean(process.env.DATABASE_URL);
const hasRedis = Boolean(process.env.REDIS_URL);
const describeDb = hasDatabase && hasRedis ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

const BASE_HEADERS = { "content-type": "application/json" };

function workspaceHeaders(workspaceId: string): Record<string, string> {
  return { ...BASE_HEADERS, cookie: `autoposter.workspace=${workspaceId}` };
}

function callCaptions(body: unknown, workspaceId: string): Promise<Response> {
  return captionsPOST(
    new Request("http://localhost:3000/api/ai/captions", {
      method: "POST",
      headers: workspaceHeaders(workspaceId),
      body: JSON.stringify(body),
    }),
  );
}

function threeVariations() {
  return [
    { caption: "Promo akhir tahun dimulai! Diskon 20% untuk semua produk.", hashtags: ["#promo", "#diskon"] },
    { caption: "Penawaran spesial akhir tahun: hemat 20% sekarang.", hashtags: ["#promo"] },
    { caption: "Jangan lewatkan diskon 20% akhir tahun kami.", hashtags: ["#diskon"] },
  ];
}

function aiResult(overrides: Record<string, unknown> = {}) {
  return {
    variations: threeVariations(),
    usage: { promptTokens: 120, completionTokens: 80, totalTokens: 200 },
    model: "gpt-test-model",
    ...overrides,
  };
}

describeDb("AI captions T-43 (Postgres + Redis nyata)", () => {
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
    aiMock.generateCaptions.mockReset().mockResolvedValue(aiResult());
    storage.presignGet.mockReset().mockImplementation(async ({ key }: { key: string }) => {
      return `https://r2.example.test/get/${key}`;
    });
  });

  async function createUser(db: Db, label: string, role: string, workspaceId?: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `ai-${label.toLowerCase()}-${suffix}@example.test`,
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
    return { user, workspace, workspaceId: workspace.id };
  }

  async function setup(label: string, options: { timezone?: string } = {}) {
    const db = await loadDb();
    const { user, workspace, workspaceId } = (await createUser(db, label, "OWNER")) as {
      user: { id: string; email: string };
      workspace: { id: string; timezone: string };
      workspaceId: string;
    };
    const timezone = options.timezone ?? "Asia/Jakarta";
    if (timezone !== workspace.timezone) {
      await db.workspace.update({ where: { id: workspaceId }, data: { timezone } });
    }
    const content = await db.content.create({
      data: {
        workspaceId,
        authorId: user.id,
        kind: "PAGE_POST",
        title: `Content ${label}`,
        caption: "Caption asli tidak boleh berubah",
      },
    });
    return { db, user, workspace, workspaceId, content };
  }

  async function createPage(db: Db, workspaceId: string, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId,
        fbUserId: `fb-${suffix}`,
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
        fbPageId: `page-${suffix}`,
        name: `Halaman ${label}`,
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
      },
    });
  }

  async function createMedia(
    db: Db,
    args: {
      workspaceId: string;
      contentId?: string | null;
      kind?: "IMAGE" | "VIDEO";
      status?: "UPLOADING" | "READY" | "FAILED" | "PENDING_DELETE";
    },
  ) {
    const suffix = randomUUID().slice(0, 8);
    const kind = args.kind ?? "IMAGE";
    return db.contentMedia.create({
      data: {
        workspaceId: args.workspaceId,
        contentId: args.contentId ?? null,
        kind,
        storageKey: `ws/${args.workspaceId}/media-${suffix}.${kind === "IMAGE" ? "png" : "mp4"}`,
        originalFilename: kind === "IMAGE" ? "foto.png" : "klip.mp4",
        mimeType: kind === "IMAGE" ? "image/png" : "video/mp4",
        sizeBytes: 2048,
        status: args.status ?? "READY",
      },
    });
  }

  function body(contentId: string, overrides: Record<string, unknown> = {}) {
    return {
      contentId,
      brief: "Promo diskon 20% kue basah akhir pekan.",
      tone: "PROMO",
      pageId: null,
      mediaIds: [],
      ...overrides,
    };
  }

  function quotaDateFor(date: Date, timezone = "Asia/Jakarta"): Date {
    return new Date(`${localDateInTimeZone(date, timezone)}T00:00:00.000Z`);
  }

  async function seedGenerations(
    db: Db,
    args: {
      workspaceId: string;
      count: number;
      status: "SUCCESS" | "FAILED";
      quotaDate: Date;
      userId?: string;
    },
  ) {
    await db.aiGeneration.createMany({
      data: Array.from({ length: args.count }, () => ({
        workspaceId: args.workspaceId,
        requestedById: args.userId ?? null,
        tone: "CASUAL" as const,
        model: "seed-model",
        promptTokens: 10,
        completionTokens: 10,
        status: args.status,
        quotaDate: args.quotaDate,
      })),
    });
  }

  it("sukses: 3 variasi + usage, simpan AiGeneration SUCCESS, gambar via signed GET, video hanya brief, caption konten tidak berubah", async () => {
    const { db, user, workspaceId, content } = await setup("Success");
    const page = await createPage(db, workspaceId, "Success");
    const image = await createMedia(db, { workspaceId, contentId: content.id, kind: "IMAGE" });
    const video = await createMedia(db, { workspaceId, contentId: content.id, kind: "VIDEO" });
    authState.userId = user.id;
    await limiter.reset(aiCaptionsRateLimitKey(user.id));
    const now = new Date();

    const response = await callCaptions(
      body(content.id, { pageId: page.id, mediaIds: [image.id, video.id] }),
      workspaceId,
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as {
      variations: unknown;
      usage: { used: number; limit: number; remaining: number };
    };
    expect(json).toEqual({
      variations: threeVariations(),
      usage: { used: 1, limit: 30, remaining: 29 },
    });
    expect(response.headers.get("x-ratelimit-limit")).toBe("5");

    const imageUrl = `https://r2.example.test/get/${image.storageKey}`;
    expect(storage.presignGet).toHaveBeenCalledTimes(1);
    expect(storage.presignGet).toHaveBeenCalledWith({ key: image.storageKey, expiresIn: 900 });
    expect(aiMock.generateCaptions).toHaveBeenCalledTimes(1);
    expect(aiMock.generateCaptions).toHaveBeenCalledWith(
      {
        brief: "Promo diskon 20% kue basah akhir pekan.",
        tone: "PROMO",
        pageName: page.name,
        images: [imageUrl],
      },
      expect.objectContaining({ model: expect.any(String) }),
    );

    const generation = await db.aiGeneration.findFirstOrThrow({
      where: { workspaceId, status: "SUCCESS" },
    });
    expect(generation).toMatchObject({
      contentId: content.id,
      requestedById: user.id,
      tone: "PROMO",
      model: "gpt-test-model",
      promptTokens: 120,
      completionTokens: 80,
      status: "SUCCESS",
      quotaDate: quotaDateFor(now),
    });

    const savedContent = await db.content.findUniqueOrThrow({ where: { id: content.id } });
    expect(savedContent.caption).toBe("Caption asli tidak boleh berubah");
  });

  it("kuota 30/hari: 29 SUCCESS + beberapa FAILED -> sukses ke-30, permintaan berikutnya 429 AI_QUOTA_EXCEEDED tanpa memanggil LLM", async () => {
    const { db, user, workspaceId, content } = await setup("Quota");
    const quotaDate = quotaDateFor(new Date());
    await seedGenerations(db, { workspaceId, count: 29, status: "SUCCESS", quotaDate, userId: user.id });
    await seedGenerations(db, { workspaceId, count: 3, status: "FAILED", quotaDate, userId: user.id });
    authState.userId = user.id;
    await limiter.reset(aiCaptionsRateLimitKey(user.id));

    const allowed = await callCaptions(body(content.id), workspaceId);
    expect(allowed.status).toBe(200);
    const allowedBody = (await allowed.json()) as { usage: { used: number; limit: number; remaining: number } };
    expect(allowedBody.usage).toEqual({ used: 30, limit: 30, remaining: 0 });
    expect(aiMock.generateCaptions).toHaveBeenCalledTimes(1);

    const blocked = await callCaptions(body(content.id), workspaceId);
    expect(blocked.status).toBe(429);
    const blockedBody = (await blocked.json()) as { error: { code: string } };
    expect(blockedBody.error.code).toBe("AI_QUOTA_EXCEEDED");
    expect(aiMock.generateCaptions).toHaveBeenCalledTimes(1);
    expect(
      await db.aiGeneration.count({ where: { workspaceId, status: "SUCCESS" } }),
    ).toBe(30);
  });

  it("quotaDate mengikuti zona waktu workspace (Asia/Jakarta vs UTC di batas hari)", async () => {
    const jakarta = await setup("TzJakarta", { timezone: "Asia/Jakarta" });
    const utc = await setup("TzUtc", { timezone: "UTC" });
    const instant = new Date("2026-12-28T18:30:00.000Z"); // 29 Des 01:30 WIB, masih 28 Des UTC

    // Jakarta: kuota 30 untuk 29 Des -> ditolak; kuota 28 Des tidak dihitung.
    await seedGenerations(jakarta.db, {
      workspaceId: jakarta.workspaceId,
      count: 30,
      status: "SUCCESS",
      quotaDate: new Date("2026-12-28T00:00:00.000Z"),
    });
    const jakartaResult = await generateCaptionsService(
      {
        workspaceId: jakarta.workspaceId,
        userId: jakarta.user.id,
        workspaceTimezone: "Asia/Jakarta",
        contentId: jakarta.content.id,
        brief: "Promo batas hari.",
        tone: "PROMO",
        pageId: null,
        mediaIds: [],
      },
      { now: instant },
    );
    expect(jakartaResult.usage).toEqual({ used: 1, limit: 30, remaining: 29 });
    const jakartaGen = await jakarta.db.aiGeneration.findFirstOrThrow({
      where: { workspaceId: jakarta.workspaceId, model: "gpt-test-model" },
    });
    expect(jakartaGen.quotaDate).toEqual(new Date("2026-12-29T00:00:00.000Z"));

    // UTC: kuota 30 untuk 28 Des -> ditolak; 29 Des (tanggal Jakarta) tidak dihitung.
    await seedGenerations(utc.db, {
      workspaceId: utc.workspaceId,
      count: 30,
      status: "SUCCESS",
      quotaDate: new Date("2026-12-29T00:00:00.000Z"),
    });
    const utcResult = await generateCaptionsService(
      {
        workspaceId: utc.workspaceId,
        userId: utc.user.id,
        workspaceTimezone: "UTC",
        contentId: utc.content.id,
        brief: "Promo batas hari UTC.",
        tone: "PROMO",
        pageId: null,
        mediaIds: [],
      },
      { now: instant },
    );
    expect(utcResult.usage).toEqual({ used: 1, limit: 30, remaining: 29 });
    const utcGen = await utc.db.aiGeneration.findFirstOrThrow({
      where: { workspaceId: utc.workspaceId, model: "gpt-test-model" },
    });
    expect(utcGen.quotaDate).toEqual(new Date("2026-12-28T00:00:00.000Z"));

    // Kuota habis di tanggal lokal masing-masing.
    await seedGenerations(jakarta.db, {
      workspaceId: jakarta.workspaceId,
      count: 29,
      status: "SUCCESS",
      quotaDate: new Date("2026-12-29T00:00:00.000Z"),
    });
    await expect(
      generateCaptionsService(
        {
          workspaceId: jakarta.workspaceId,
          userId: jakarta.user.id,
          workspaceTimezone: "Asia/Jakarta",
          contentId: jakarta.content.id,
          brief: "Harus ditolak.",
          tone: "PROMO",
          pageId: null,
          mediaIds: [],
        },
        { now: instant },
      ),
    ).rejects.toMatchObject({ code: "AI_QUOTA_EXCEEDED" });

    await seedGenerations(utc.db, {
      workspaceId: utc.workspaceId,
      count: 29,
      status: "SUCCESS",
      quotaDate: new Date("2026-12-28T00:00:00.000Z"),
    });
    await expect(
      generateCaptionsService(
        {
          workspaceId: utc.workspaceId,
          userId: utc.user.id,
          workspaceTimezone: "UTC",
          contentId: utc.content.id,
          brief: "Harus ditolak UTC.",
          tone: "PROMO",
          pageId: null,
          mediaIds: [],
        },
        { now: instant },
      ),
    ).rejects.toMatchObject({ code: "AI_QUOTA_EXCEEDED" });
  });

  it("permintaan paralel tidak dapat melampaui 30: sisa 2 slot untuk 5 request -> 2 sukses, 3 ditolak", async () => {
    const { db, user, workspaceId, content } = await setup("Parallel");
    const quotaDate = quotaDateFor(new Date());
    await seedGenerations(db, { workspaceId, count: 28, status: "SUCCESS", quotaDate, userId: user.id });
    authState.userId = user.id;
    await limiter.reset(aiCaptionsRateLimitKey(user.id));
    aiMock.generateCaptions.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return aiResult();
    });

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => callCaptions(body(content.id), workspaceId)),
    );
    const statuses = responses.map((response) => response.status).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 200, 429, 429, 429]);

    for (const response of responses) {
      if (response.status === 429) {
        const json = (await response.json()) as { error: { code: string } };
        expect(json.error.code).toBe("AI_QUOTA_EXCEEDED");
      }
    }
    expect(aiMock.generateCaptions).toHaveBeenCalledTimes(2);
    expect(await db.aiGeneration.count({ where: { workspaceId, status: "SUCCESS" } })).toBe(30);
    const savedContent = await db.content.findUniqueOrThrow({ where: { id: content.id } });
    expect(savedContent.caption).toBe("Caption asli tidak boleh berubah");

    await limiter.reset(aiCaptionsRateLimitKey(user.id));
  });

  it("rate limit burst 5/menit per user: request ke-6 -> 429 RATE_LIMITED + Retry-After", async () => {
    const { db, user, workspaceId, content } = await setup("RateLimit");
    authState.userId = user.id;
    const key = aiCaptionsRateLimitKey(user.id);
    await limiter.reset(key);

    for (let i = 0; i < 5; i += 1) {
      const response = await callCaptions(body(content.id), workspaceId);
      expect(response.status).toBe(200);
    }
    const blocked = await callCaptions(body(content.id), workspaceId);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    const blockedBody = (await blocked.json()) as { error: { code: string } };
    expect(blockedBody.error.code).toBe("RATE_LIMITED");
    expect(aiMock.generateCaptions).toHaveBeenCalledTimes(5);
    expect(await db.aiGeneration.count({ where: { workspaceId, status: "SUCCESS" } })).toBe(5);

    await limiter.reset(key);
  });

  it("error LLM: timeout -> 504, error lain -> 502, tercatat FAILED, kuota tidak terpotong", async () => {
    const { db, user, workspaceId, content } = await setup("Failure");
    authState.userId = user.id;
    await limiter.reset(aiCaptionsRateLimitKey(user.id));

    aiMock.generateCaptions.mockRejectedValueOnce(new AiError("TIMEOUT"));
    const timeoutResponse = await callCaptions(body(content.id), workspaceId);
    expect(timeoutResponse.status).toBe(504);
    const timeoutBody = (await timeoutResponse.json()) as { error: { code: string } };
    expect(timeoutBody.error.code).toBe("AI_TIMEOUT");

    aiMock.generateCaptions.mockRejectedValueOnce(new AiError("CLIENT", { status: 500 }));
    const clientResponse = await callCaptions(body(content.id), workspaceId);
    expect(clientResponse.status).toBe(502);
    const clientBody = (await clientResponse.json()) as { error: { code: string } };
    expect(clientBody.error.code).toBe("AI_GENERATION_FAILED");

    const failedRows = await db.aiGeneration.findMany({
      where: { workspaceId, status: "FAILED" },
      orderBy: { createdAt: "asc" },
    });
    expect(failedRows).toHaveLength(2);
    for (const row of failedRows) {
      expect(row).toMatchObject({
        contentId: content.id,
        requestedById: user.id,
        tone: "PROMO",
        promptTokens: null,
        completionTokens: null,
        status: "FAILED",
        quotaDate: quotaDateFor(new Date()),
      });
      expect(row.model.length).toBeGreaterThan(0);
    }
    expect(await db.aiGeneration.count({ where: { workspaceId, status: "SUCCESS" } })).toBe(0);

    // Kuota masih utuh: sukses berikutnya memakai slot pertama.
    aiMock.generateCaptions.mockResolvedValueOnce(aiResult());
    const success = await callCaptions(body(content.id), workspaceId);
    expect(success.status).toBe(200);
    const successBody = (await success.json()) as { usage: { used: number } };
    expect(successBody.usage.used).toBe(1);

    const savedContent = await db.content.findUniqueOrThrow({ where: { id: content.id } });
    expect(savedContent.caption).toBe("Caption asli tidak boleh berubah");
    await limiter.reset(aiCaptionsRateLimitKey(user.id));
  });

  it("validasi & otorisasi: brief kosong 400, konten/halaman/media workspace lain 404, media belum READY 422, role APPROVER 403", async () => {
    const a = await setup("AuthzA");
    const b = await setup("AuthzB");
    const pageB = await createPage(b.db, b.workspaceId, "B");
    const mediaB = await createMedia(b.db, { workspaceId: b.workspaceId, contentId: b.content.id });
    const uploading = await createMedia(a.db, {
      workspaceId: a.workspaceId,
      contentId: a.content.id,
      status: "UPLOADING",
    });
    const { user: approver } = await createUser(a.db, "Approver", "APPROVER", a.workspaceId);

    authState.userId = a.user.id;
    await limiter.reset(aiCaptionsRateLimitKey(a.user.id));

    const invalid = await callCaptions(body(a.content.id, { brief: "   " }), a.workspaceId);
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_ERROR");

    const foreignContent = await callCaptions(body(b.content.id), a.workspaceId);
    expect(foreignContent.status).toBe(404);
    expect(((await foreignContent.json()) as { error: { code: string } }).error.code).toBe("CONTENT_NOT_FOUND");

    const foreignPage = await callCaptions(body(a.content.id, { pageId: pageB.id }), a.workspaceId);
    expect(foreignPage.status).toBe(404);
    expect(((await foreignPage.json()) as { error: { code: string } }).error.code).toBe("PAGE_NOT_FOUND");

    const foreignMedia = await callCaptions(body(a.content.id, { mediaIds: [mediaB.id] }), a.workspaceId);
    expect(foreignMedia.status).toBe(404);
    expect(((await foreignMedia.json()) as { error: { code: string } }).error.code).toBe("MEDIA_NOT_FOUND");

    const notReady = await callCaptions(body(a.content.id, { mediaIds: [uploading.id] }), a.workspaceId);
    expect(notReady.status).toBe(422);
    expect(((await notReady.json()) as { error: { code: string } }).error.code).toBe("MEDIA_NOT_READY");

    authState.userId = approver.id;
    await limiter.reset(aiCaptionsRateLimitKey(approver.id));
    const forbidden = await callCaptions(body(a.content.id), a.workspaceId);
    expect(forbidden.status).toBe(403);
    expect(((await forbidden.json()) as { error: { code: string } }).error.code).toBe("FORBIDDEN");

    expect(aiMock.generateCaptions).not.toHaveBeenCalled();
  });
});
