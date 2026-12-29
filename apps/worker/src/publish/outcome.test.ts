import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { encryptToken } from "@autoposter/core";
import { MetaApiError } from "@autoposter/meta";
import type { PublishPageJob } from "@autoposter/queue";
import { publishSchedule, type PublishPageFn } from "./publish-schedule";
import { canAutoRetry, computeRetryDelayMs } from "./retry-policy";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

function encryptedPageToken(value: string) {
  const enc = encryptToken(value);
  return {
    pageTokenCiphertext: enc.ciphertext,
    pageTokenIv: enc.iv,
    pageTokenTag: enc.authTag,
    tokenKeyVersion: enc.keyVersion,
  };
}

describe("retry-policy T-56", () => {
  it("backoff 1/5/15 menit dan Retry-After lebih lama dihormati", () => {
    expect(computeRetryDelayMs(1)).toBe(60_000);
    expect(computeRetryDelayMs(2)).toBe(300_000);
    expect(computeRetryDelayMs(3)).toBe(900_000);
    expect(computeRetryDelayMs(1, 10)).toBe(60_000);
    expect(computeRetryDelayMs(1, 120)).toBe(120_000);
    expect(computeRetryDelayMs(2, 120)).toBe(300_000);
    expect(canAutoRetry(0)).toBe(true);
    expect(canAutoRetry(2)).toBe(true);
    expect(canAutoRetry(3)).toBe(false);
  });
});

describeDb("outcome publikasi T-56 (Postgres nyata)", () => {
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  afterAll(async () => {
    if (userIds.length === 0 && workspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function createFixture(
    db: Db,
    input: {
      scheduledFor: Date;
      authorFailedEmail?: boolean;
      ownerFailedEmail?: boolean;
      ownerReconnectEmail?: boolean;
    },
  ) {
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: "Owner Outcome",
        email: `owner-outcome-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    const author = await db.user.create({
      data: {
        name: "Author Outcome",
        email: `author-outcome-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id, author.id);

    if (input.authorFailedEmail !== undefined) {
      await db.notificationPreference.create({
        data: { userId: author.id, emailOnPublishFailed: input.authorFailedEmail },
      });
    }
    if (
      input.ownerFailedEmail !== undefined ||
      input.ownerReconnectEmail !== undefined
    ) {
      await db.notificationPreference.create({
        data: {
          userId: owner.id,
          ...(input.ownerFailedEmail !== undefined
            ? { emailOnPublishFailed: input.ownerFailedEmail }
            : {}),
          ...(input.ownerReconnectEmail !== undefined
            ? { emailOnReconnect: input.ownerReconnectEmail }
            : {}),
        },
      });
    }

    const workspace = await db.workspace.create({
      data: {
        name: `WS Outcome ${suffix}`,
        members: {
          create: [
            { userId: owner.id, role: "OWNER" },
            { userId: author.id, role: "EDITOR" },
          ],
        },
      },
    });
    workspaceIds.push(workspace.id);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Outcome",
        userTokenCiphertext: "c",
        userTokenIv: "i",
        userTokenTag: "t",
        status: "CONNECTED",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: `Halaman Outcome ${suffix}`,
        ...encryptedPageToken(`EAAG_TOKEN_OUTCOME_${suffix}`),
        status: "CONNECTED",
      },
    });
    const content = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: author.id,
        kind: "PAGE_POST",
        title: "Konten Outcome",
        caption: "Caption siap terbit",
        status: "SCHEDULED",
        approvedAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    });
    const schedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: input.scheduledFor,
        status: "SCHEDULED",
      },
    });
    return { owner, author, workspace, account, page, content, schedule };
  }

  function makeDeps(db: Db, publishFn: PublishPageFn) {
    const enqueueEmailFn = vi.fn().mockResolvedValue("email");
    const enqueuePublishFn = vi.fn().mockResolvedValue("job");
    return {
      deps: {
        db,
        appUrl: "https://app.example.test",
        publishFn,
        enqueueEmailFn: enqueueEmailFn as never,
        enqueuePublishFn: enqueuePublishFn as never,
      },
      enqueueEmailFn,
      enqueuePublishFn,
    };
  }

  function payloadFor(schedule: { id: string; scheduledFor: Date }): PublishPageJob {
    return { scheduleId: schedule.id, scheduledFor: schedule.scheduledFor.getTime() };
  }

  it("sukses: PUBLISHED, attempt SUCCESS, notifikasi in-app saja, audit, tanpa email", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, {
      scheduledFor,
      authorFailedEmail: false,
    });
    const publishFn = vi.fn().mockResolvedValue({
      externalPostId: "fb-post-1",
      permalinkUrl: "https://www.facebook.com/fb-post-1",
    });
    const { deps, enqueueEmailFn, enqueuePublishFn } = makeDeps(db, publishFn);

    const result = await publishSchedule(payloadFor(fixture.schedule), { ...deps, now });
    expect(result).toEqual({
      status: "PUBLISHED",
      externalPostId: "fb-post-1",
      permalinkUrl: "https://www.facebook.com/fb-post-1",
    });

    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: fixture.schedule.id },
      include: { attempts: true },
    });
    expect(schedule).toMatchObject({
      status: "PUBLISHED",
      externalPostId: "fb-post-1",
      permalinkUrl: "https://www.facebook.com/fb-post-1",
      publishedAt: now,
      nextAttemptAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastErrorUserMessage: null,
      uncertain: false,
      attemptCount: 1,
    });
    expect(schedule.attempts).toHaveLength(1);
    expect(schedule.attempts[0]).toMatchObject({
      attemptNo: 1,
      trigger: "AUTO",
      outcome: "SUCCESS",
      httpStatus: 200,
      externalPostId: "fb-post-1",
      finishedAt: now,
    });
    expect(
      (await db.content.findUniqueOrThrow({ where: { id: fixture.content.id } })).status,
    ).toBe("PUBLISHED");

    const notifications = await db.notification.findMany({
      where: { workspaceId: fixture.workspace.id },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      userId: fixture.author.id,
      type: "PUBLISH_SUCCESS",
    });
    expect(enqueueEmailFn).not.toHaveBeenCalled();
    expect(enqueuePublishFn).not.toHaveBeenCalled();

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: fixture.workspace.id, action: "publish.succeeded" },
    });
    expect(audit).toMatchObject({
      entityType: "page_schedule",
      entityId: fixture.schedule.id,
    });
    expect(audit?.metadata).toMatchObject({ attemptNo: 1, externalPostId: "fb-post-1" });
  });

  it("retryable: backoff 1/5/15 menit, 3 retry lalu FAILED/RETRY_EXHAUSTED + notifikasi & email sesuai preferensi", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, {
      scheduledFor,
      authorFailedEmail: false,
    });
    const publishFn = vi.fn().mockRejectedValue(
      new MetaApiError("Service unavailable", { httpStatus: 503, requestSent: true }),
    );
    const { deps, enqueueEmailFn, enqueuePublishFn } = makeDeps(db, publishFn);

    let currentNow = now;
    let payload = payloadFor(fixture.schedule);
    const delays = [60_000, 300_000, 900_000];
    for (let i = 0; i < 3; i += 1) {
      const result = await publishSchedule(payload, { ...deps, now: currentNow });
      expect(result).toMatchObject({ status: "RETRY_SCHEDULED", attemptNo: i + 1 });
      const nextFor = new Date(currentNow.getTime() + delays[i]!);
      const schedule = await db.pageSchedule.findUniqueOrThrow({
        where: { id: fixture.schedule.id },
      });
      expect(schedule).toMatchObject({
        status: "SCHEDULED",
        autoRetryCount: i + 1,
        scheduledFor: nextFor,
        nextAttemptAt: nextFor,
        processingStartedAt: null,
        lastErrorCode: "RETRYABLE_ERROR",
      });
      expect(enqueuePublishFn).toHaveBeenNthCalledWith(
        i + 1,
        { scheduleId: fixture.schedule.id, scheduledFor: nextFor.getTime() },
        { delayMs: delays[i] },
      );
      currentNow = nextFor;
      payload = { scheduleId: fixture.schedule.id, scheduledFor: nextFor.getTime() };
    }
    expect(
      (await db.content.findUniqueOrThrow({ where: { id: fixture.content.id } })).status,
    ).toBe("SCHEDULED");

    const final = await publishSchedule(payload, { ...deps, now: currentNow });
    expect(final).toEqual({ status: "FAILED", errorCode: "RETRY_EXHAUSTED" });

    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: fixture.schedule.id },
    });
    expect(schedule).toMatchObject({
      status: "FAILED",
      autoRetryCount: 3,
      nextAttemptAt: null,
      processingStartedAt: null,
      lastErrorCode: "RETRY_EXHAUSTED",
    });
    expect(
      (await db.content.findUniqueOrThrow({ where: { id: fixture.content.id } })).status,
    ).toBe("FAILED");

    const attempts = await db.publishAttempt.findMany({
      where: { scheduleId: fixture.schedule.id },
      orderBy: { attemptNo: "asc" },
    });
    expect(attempts.map((attempt) => [attempt.attemptNo, attempt.outcome, attempt.trigger])).toEqual([
      [1, "RETRYABLE_ERROR", "AUTO"],
      [2, "RETRYABLE_ERROR", "RETRY"],
      [3, "RETRYABLE_ERROR", "RETRY"],
      [4, "RETRYABLE_ERROR", "RETRY"],
    ]);
    expect(enqueuePublishFn).toHaveBeenCalledTimes(3);

    const notifications = await db.notification.findMany({
      where: { workspaceId: fixture.workspace.id, type: "PUBLISH_FAILED" },
    });
    expect(notifications).toHaveLength(2);
    expect(enqueueEmailFn).toHaveBeenCalledTimes(1);
    expect(enqueueEmailFn).toHaveBeenCalledWith(
      expect.objectContaining({
        to: fixture.owner.email,
        idempotencyKey: `publish-failed/${fixture.schedule.id}/4/${fixture.owner.id}`,
      }),
    );

    const audits = await db.auditLog.findMany({
      where: { workspaceId: fixture.workspace.id, action: "publish.failed" },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toMatchObject({
      outcome: "RETRYABLE_ERROR",
      errorCode: "RETRY_EXHAUSTED",
      attemptNo: 4,
    });
  });

  it("retryable: Retry-After Meta yang lebih lama dihormati", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, { scheduledFor });
    const publishFn = vi.fn().mockRejectedValue(
      new MetaApiError("Application request limit reached", {
        httpStatus: 429,
        code: 4,
        requestSent: true,
        retryAfterSeconds: 120,
      }),
    );
    const { deps, enqueuePublishFn } = makeDeps(db, publishFn);

    const result = await publishSchedule(payloadFor(fixture.schedule), { ...deps, now });
    expect(result).toMatchObject({ status: "RETRY_SCHEDULED", attemptNo: 1 });
    const expectedNext = new Date(now.getTime() + 120_000);
    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: fixture.schedule.id },
    });
    expect(schedule).toMatchObject({
      status: "SCHEDULED",
      autoRetryCount: 1,
      scheduledFor: expectedNext,
      nextAttemptAt: expectedNext,
    });
    expect(enqueuePublishFn).toHaveBeenCalledWith(
      { scheduleId: fixture.schedule.id, scheduledFor: expectedNext.getTime() },
      { delayMs: 120_000 },
    );
    const attempt = await db.publishAttempt.findFirstOrThrow({
      where: { scheduleId: fixture.schedule.id },
    });
    expect(attempt).toMatchObject({
      outcome: "RETRYABLE_ERROR",
      httpStatus: 429,
    });
  });

  it("AUTH: Halaman NEEDS_RECONNECT, jadwal ini & SCHEDULED lain di Halaman HELD, notifikasi reconnect + email", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, { scheduledFor });
    await db.content.update({
      where: { id: fixture.content.id },
      data: { status: "PROCESSING" },
    });

    const otherContent = await db.content.create({
      data: {
        workspaceId: fixture.workspace.id,
        authorId: fixture.author.id,
        kind: "PAGE_POST",
        title: "Konten Lain",
        caption: "Caption lain",
        status: "PROCESSING",
        approvedAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    });
    const otherSchedule = await db.pageSchedule.create({
      data: {
        workspaceId: fixture.workspace.id,
        contentId: otherContent.id,
        pageId: fixture.page.id,
        scheduledFor: new Date(now.getTime() + 60 * 60_000),
        status: "SCHEDULED",
      },
    });

    const publishFn = vi.fn().mockRejectedValue(
      new MetaApiError("Error validating access token: Session has expired.", {
        httpStatus: 400,
        code: 190,
        subcode: 463,
        requestSent: true,
      }),
    );
    const { deps, enqueueEmailFn, enqueuePublishFn } = makeDeps(db, publishFn);

    const result = await publishSchedule(payloadFor(fixture.schedule), { ...deps, now });
    expect(result).toEqual({ status: "HELD", errorCode: "AUTH_ERROR" });
    expect(enqueuePublishFn).not.toHaveBeenCalled();

    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: fixture.schedule.id },
    });
    expect(schedule).toMatchObject({
      status: "HELD",
      processingStartedAt: null,
      nextAttemptAt: null,
      lastErrorCode: "AUTH_ERROR",
    });
    const other = await db.pageSchedule.findUniqueOrThrow({
      where: { id: otherSchedule.id },
    });
    expect(other.status).toBe("HELD");
    expect(other.processingStartedAt).toBeNull();

    const page = await db.facebookPage.findUniqueOrThrow({ where: { id: fixture.page.id } });
    expect(page.status).toBe("NEEDS_RECONNECT");
    const account = await db.metaAccount.findUniqueOrThrow({
      where: { id: fixture.account.id },
    });
    expect(account.status).toBe("CONNECTED");

    const attempt = await db.publishAttempt.findFirstOrThrow({
      where: { scheduleId: fixture.schedule.id },
    });
    expect(attempt).toMatchObject({
      outcome: "PERMANENT_ERROR",
      errorCode: "AUTH_ERROR",
      httpStatus: 400,
    });

    expect(
      (await db.content.findUniqueOrThrow({ where: { id: fixture.content.id } })).status,
    ).toBe("SCHEDULED");
    expect(
      (await db.content.findUniqueOrThrow({ where: { id: otherContent.id } })).status,
    ).toBe("SCHEDULED");

    const notifications = await db.notification.findMany({
      where: { workspaceId: fixture.workspace.id },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      userId: fixture.owner.id,
      type: "NEEDS_RECONNECT",
    });
    expect(enqueueEmailFn).toHaveBeenCalledTimes(1);
    expect(enqueueEmailFn).toHaveBeenCalledWith(
      expect.objectContaining({
        to: fixture.owner.email,
        idempotencyKey: `needs-reconnect/${fixture.page.id}/${fixture.schedule.id}/1/${fixture.owner.id}`,
      }),
    );

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: fixture.workspace.id, action: "publish.failed" },
    });
    expect(audit?.metadata).toMatchObject({
      outcome: "PERMANENT_ERROR",
      category: "AUTH",
      errorCode: "AUTH_ERROR",
    });
  });

  it("AUTH masalah token user: MetaAccount ikut NEEDS_RECONNECT", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, { scheduledFor });
    const publishFn = vi.fn().mockRejectedValue(
      new MetaApiError("API Session invalid", {
        httpStatus: 400,
        code: 102,
        requestSent: true,
      }),
    );
    const { deps } = makeDeps(db, publishFn);

    const result = await publishSchedule(payloadFor(fixture.schedule), { ...deps, now });
    expect(result).toEqual({ status: "HELD", errorCode: "AUTH_ERROR" });
    expect(
      (await db.metaAccount.findUniqueOrThrow({ where: { id: fixture.account.id } })).status,
    ).toBe("NEEDS_RECONNECT");
    expect(
      (await db.facebookPage.findUniqueOrThrow({ where: { id: fixture.page.id } })).status,
    ).toBe("NEEDS_RECONNECT");
  });

  it("permanen: FAILED tanpa retry, pesan ramah + teknis, notifikasi & audit", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, { scheduledFor });
    const publishFn = vi.fn().mockRejectedValue(
      new MetaApiError("Media format is not supported.", {
        httpStatus: 400,
        code: 100,
        subcode: 1404006,
        requestSent: true,
      }),
    );
    const { deps, enqueueEmailFn, enqueuePublishFn } = makeDeps(db, publishFn);

    const result = await publishSchedule(payloadFor(fixture.schedule), { ...deps, now });
    expect(result).toEqual({ status: "FAILED", errorCode: "PERMANENT_ERROR" });
    expect(enqueuePublishFn).not.toHaveBeenCalled();

    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: fixture.schedule.id },
    });
    expect(schedule).toMatchObject({
      status: "FAILED",
      nextAttemptAt: null,
      processingStartedAt: null,
      autoRetryCount: 0,
      lastErrorCode: "PERMANENT_ERROR",
    });
    expect(schedule.lastErrorMessage).toContain("Media format is not supported.");
    expect(schedule.lastErrorMessage).toContain("HTTP 400");
    expect(schedule.lastErrorMessage).toContain("code 100");
    expect(schedule.lastErrorUserMessage).toBeTruthy();

    const attempt = await db.publishAttempt.findFirstOrThrow({
      where: { scheduleId: fixture.schedule.id },
    });
    expect(attempt).toMatchObject({
      outcome: "PERMANENT_ERROR",
      errorCode: "PERMANENT_ERROR",
      httpStatus: 400,
    });
    expect(
      (await db.content.findUniqueOrThrow({ where: { id: fixture.content.id } })).status,
    ).toBe("FAILED");

    const notifications = await db.notification.findMany({
      where: { workspaceId: fixture.workspace.id, type: "PUBLISH_FAILED" },
    });
    expect(notifications).toHaveLength(2);
    expect(enqueueEmailFn).toHaveBeenCalledTimes(2);
    const keys = enqueueEmailFn.mock.calls.map(
      (call) => (call[0] as { idempotencyKey?: string }).idempotencyKey,
    );
    expect(keys).toEqual(
      expect.arrayContaining([
        `publish-failed/${fixture.schedule.id}/1/${fixture.author.id}`,
        `publish-failed/${fixture.schedule.id}/1/${fixture.owner.id}`,
      ]),
    );

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: fixture.workspace.id, action: "publish.failed" },
    });
    expect(audit?.metadata).toMatchObject({
      outcome: "PERMANENT_ERROR",
      category: "PERMANENT",
      errorCode: "PERMANENT_ERROR",
    });
  });

  it("UNCERTAIN: FAILED + uncertain=true, tanpa retry otomatis, notifikasi periksa Halaman", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, { scheduledFor });
    const publishFn = vi.fn().mockRejectedValue(
      new MetaApiError("Koneksi ke Meta terputus setelah request terkirim.", {
        requestSent: true,
      }),
    );
    const { deps, enqueueEmailFn, enqueuePublishFn } = makeDeps(db, publishFn);

    const result = await publishSchedule(payloadFor(fixture.schedule), { ...deps, now });
    expect(result).toEqual({ status: "FAILED", errorCode: "UNCERTAIN", uncertain: true });
    expect(enqueuePublishFn).not.toHaveBeenCalled();

    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: fixture.schedule.id },
    });
    expect(schedule).toMatchObject({
      status: "FAILED",
      uncertain: true,
      nextAttemptAt: null,
      processingStartedAt: null,
      lastErrorCode: "UNCERTAIN",
    });
    const attempt = await db.publishAttempt.findFirstOrThrow({
      where: { scheduleId: fixture.schedule.id },
    });
    expect(attempt).toMatchObject({
      outcome: "UNCERTAIN",
      errorCode: "UNCERTAIN",
    });
    expect(
      (await db.content.findUniqueOrThrow({ where: { id: fixture.content.id } })).status,
    ).toBe("FAILED");

    const notifications = await db.notification.findMany({
      where: { workspaceId: fixture.workspace.id, type: "PUBLISH_FAILED" },
    });
    expect(notifications).toHaveLength(2);
    for (const notification of notifications) {
      expect(notification.body).toContain("Periksa Halaman sebelum mencoba lagi");
    }
    expect(enqueueEmailFn).toHaveBeenCalledTimes(2);
    const keys = enqueueEmailFn.mock.calls.map(
      (call) => (call[0] as { idempotencyKey?: string }).idempotencyKey,
    );
    expect(keys).toEqual(
      expect.arrayContaining([
        `publish-failed/${fixture.schedule.id}/1/${fixture.author.id}`,
        `publish-failed/${fixture.schedule.id}/1/${fixture.owner.id}`,
      ]),
    );

    const audit = await db.auditLog.findFirst({
      where: { workspaceId: fixture.workspace.id, action: "publish.failed" },
    });
    expect(audit?.metadata).toMatchObject({
      outcome: "UNCERTAIN",
      category: "UNCERTAIN",
      errorCode: "UNCERTAIN",
      uncertain: true,
    });
  });

  it("exception tak terduga: dibiarkan PROCESSING untuk rekonsiliasi UNCERTAIN", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, { scheduledFor });
    const publishFn = vi.fn().mockRejectedValue(new Error("boom"));
    const { deps } = makeDeps(db, publishFn);

    await expect(
      publishSchedule(payloadFor(fixture.schedule), { ...deps, now }),
    ).rejects.toThrow("boom");

    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: fixture.schedule.id },
    });
    expect(schedule.status).toBe("PROCESSING");
    expect(schedule.processingStartedAt).not.toBeNull();
    const attempt = await db.publishAttempt.findFirstOrThrow({
      where: { scheduleId: fixture.schedule.id },
    });
    expect(attempt.outcome).toBeNull();
  });
});
