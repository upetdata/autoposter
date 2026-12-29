import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { encryptToken } from "@autoposter/core";
import { publishSchedule, type PublishPageInput } from "./publish-schedule";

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

describeDb("publish-page claim & prasyarat T-54 (Postgres nyata)", () => {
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
      pageStatus?: "CONNECTED" | "NEEDS_RECONNECT" | "DISABLED";
      scheduleStatus?: "SCHEDULED" | "CANCELLED" | "HELD";
      scheduledFor: Date;
      token?: string;
      mediaStatuses?: Array<"READY" | "UPLOADING">;
      deletedContent?: boolean;
    },
  ) {
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: "Owner Claim",
        email: `claim-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `WS Claim ${suffix}`,
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Claim",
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
        name: `Halaman Claim ${suffix}`,
        ...encryptedPageToken(input.token ?? `EAAG_TOKEN_${suffix}`),
        status: input.pageStatus ?? "CONNECTED",
      },
    });
    const content = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: owner.id,
        kind: "PAGE_POST",
        title: "Konten Claim",
        caption: "Caption siap terbit",
        status: "SCHEDULED",
        approvedAt: new Date("2026-12-01T00:00:00.000Z"),
        deletedAt: input.deletedContent ? new Date("2026-12-02T00:00:00.000Z") : null,
        media: {
          create: (input.mediaStatuses ?? []).map((status, index) => ({
            workspaceId: workspace.id,
            kind: "IMAGE",
            storageKey: `ws/${workspace.id}/media-${suffix}-${index}.jpg`,
            originalFilename: `foto-${index}.jpg`,
            mimeType: "image/jpeg",
            sizeBytes: 1024,
            sortOrder: index,
            status,
          })),
        },
      },
    });
    const schedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: input.scheduledFor,
        status: input.scheduleStatus ?? "SCHEDULED",
      },
    });
    return { owner, workspace, page, content, schedule };
  }

  function okPublisher(calls: PublishPageInput[]) {
    return vi.fn(async (input: PublishPageInput) => {
      calls.push(input);
      return { externalPostId: "post-1", permalinkUrl: "https://www.facebook.com/post-1" };
    });
  }

  it("job stale atau jadwal bukan SCHEDULED tidak memanggil Meta", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const cancelled = await createFixture(db, { scheduledFor, scheduleStatus: "CANCELLED" });
    const calls: PublishPageInput[] = [];
    const publishFn = okPublisher(calls);

    const result = await publishSchedule(
      { scheduleId: cancelled.schedule.id, scheduledFor: scheduledFor.getTime() },
      { db, now, publishFn, enqueueEmailFn: vi.fn().mockResolvedValue("email") as never },
    );
    expect(result).toEqual({ status: "NOOP", reason: "STALE" });
    expect(publishFn).not.toHaveBeenCalled();

    const mismatch = await createFixture(db, { scheduledFor });
    const stalePayload = await publishSchedule(
      { scheduleId: mismatch.schedule.id, scheduledFor: scheduledFor.getTime() + 1 },
      { db, now, publishFn, enqueueEmailFn: vi.fn().mockResolvedValue("email") as never },
    );
    expect(stalePayload).toEqual({ status: "NOOP", reason: "STALE" });
    expect(publishFn).not.toHaveBeenCalled();

    const notDue = await createFixture(db, { scheduledFor: new Date(now.getTime() + 60_000) });
    const notDueResult = await publishSchedule(
      {
        scheduleId: notDue.schedule.id,
        scheduledFor: new Date(now.getTime() + 60_000).getTime(),
      },
      { db, now, publishFn, enqueueEmailFn: vi.fn().mockResolvedValue("email") as never },
    );
    expect(notDueResult).toEqual({ status: "NOOP", reason: "NOT_CLAIMABLE" });
    expect(publishFn).not.toHaveBeenCalled();
    const untouched = await db.pageSchedule.findUniqueOrThrow({
      where: { id: mismatch.schedule.id },
    });
    expect(untouched.attemptCount).toBe(0);
  });

  it("dua job payload sama bersamaan: hanya satu klaim PROCESSING, lainnya no-op", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, { scheduledFor });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const publisherEntered = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const publishFn = vi.fn(async () => {
      entered();
      await gate;
      return { externalPostId: "post-1", permalinkUrl: "https://www.facebook.com/post-1" };
    });
    const payload = { scheduleId: fixture.schedule.id, scheduledFor: scheduledFor.getTime() };
    const deps = {
      db,
      now,
      publishFn,
      enqueueEmailFn: vi.fn().mockResolvedValue("email") as never,
    };

    const first = publishSchedule(payload, deps);
    await publisherEntered;
    const second = await publishSchedule(payload, deps);
    release();
    const firstResult = await first;

    expect(second.status).toBe("NOOP");
    expect(firstResult).toMatchObject({ status: "PUBLISHED" });
    expect(publishFn).toHaveBeenCalledTimes(1);
    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: fixture.schedule.id },
      include: { attempts: true },
    });
    expect(schedule.status).toBe("PUBLISHED");
    expect(schedule.attemptCount).toBe(1);
    expect(schedule.attempts).toHaveLength(1);
    expect(schedule.attempts[0]?.outcome).toBe("SUCCESS");
  });

  it("attemptCount bertambah dan PublishAttempt memakai nomor serta trigger yang benar", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, { scheduledFor });
    const calls: PublishPageInput[] = [];
    const publishFn = okPublisher(calls);
    const deps = {
      db,
      now,
      publishFn,
      enqueueEmailFn: vi.fn().mockResolvedValue("email") as never,
    };
    const payload = { scheduleId: fixture.schedule.id, scheduledFor: scheduledFor.getTime() };

    const first = await publishSchedule(payload, deps);
    expect(first).toMatchObject({ status: "PUBLISHED" });
    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: fixture.schedule.id } })).attemptCount).toBe(1);

    await db.pageSchedule.update({
      where: { id: fixture.schedule.id },
      data: { status: "SCHEDULED", autoRetryCount: 1 },
    });
    const second = await publishSchedule(payload, deps);
    expect(second).toMatchObject({ status: "PUBLISHED" });

    await db.pageSchedule.update({
      where: { id: fixture.schedule.id },
      data: { status: "SCHEDULED", autoRetryCount: 0 },
    });
    const third = await publishSchedule(payload, deps);
    expect(third).toMatchObject({ status: "PUBLISHED" });

    const attempts = await db.publishAttempt.findMany({
      where: { scheduleId: fixture.schedule.id },
      orderBy: { attemptNo: "asc" },
    });
    expect(attempts.map((attempt) => [attempt.attemptNo, attempt.trigger])).toEqual([
      [1, "AUTO"],
      [2, "RETRY"],
      [3, "MANUAL"],
    ]);
  });

  it("jadwal lewat 60 menit menjadi FAILED/PAST_TOLERANCE + notifikasi tanpa publikasi", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 61 * 60_000);
    const fixture = await createFixture(db, { scheduledFor });
    const publishFn = vi.fn();
    const enqueueEmailFn = vi.fn().mockResolvedValue("email");

    const result = await publishSchedule(
      { scheduleId: fixture.schedule.id, scheduledFor: scheduledFor.getTime() },
      { db, now, publishFn, enqueueEmailFn: enqueueEmailFn as never },
    );
    expect(result).toEqual({ status: "PAST_TOLERANCE" });
    expect(publishFn).not.toHaveBeenCalled();
    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: fixture.schedule.id },
    });
    expect(schedule.status).toBe("FAILED");
    expect(schedule.lastErrorCode).toBe("PAST_TOLERANCE");
    expect(schedule.lastErrorMessage).toBeTruthy();
    expect(schedule.lastErrorUserMessage).toBeTruthy();
    expect(schedule.nextAttemptAt).toBeNull();
    expect(schedule.attemptCount).toBe(1);
    expect(
      await db.publishAttempt.count({ where: { scheduleId: fixture.schedule.id } }),
    ).toBe(0);
    expect((await db.content.findUniqueOrThrow({ where: { id: fixture.content.id } })).status).toBe(
      "FAILED",
    );
    expect(
      await db.notification.count({
        where: { workspaceId: fixture.workspace.id, type: "PUBLISH_FAILED" },
      }),
    ).toBeGreaterThanOrEqual(1);
    expect(enqueueEmailFn).toHaveBeenCalled();
  });

  it("Halaman NEEDS_RECONNECT menahan jadwal sebagai HELD", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const fixture = await createFixture(db, {
      scheduledFor,
      pageStatus: "NEEDS_RECONNECT",
    });
    const publishFn = vi.fn();

    const result = await publishSchedule(
      { scheduleId: fixture.schedule.id, scheduledFor: scheduledFor.getTime() },
      { db, now, publishFn, enqueueEmailFn: vi.fn().mockResolvedValue("email") as never },
    );
    expect(result).toEqual({ status: "HELD", errorCode: "PAGE_NEEDS_RECONNECT" });
    expect(publishFn).not.toHaveBeenCalled();
    const schedule = await db.pageSchedule.findUniqueOrThrow({
      where: { id: fixture.schedule.id },
    });
    expect(schedule.status).toBe("HELD");
    expect(schedule.processingStartedAt).toBeNull();
    expect((await db.content.findUniqueOrThrow({ where: { id: fixture.content.id } })).status).toBe(
      "SCHEDULED",
    );
  });

  it("Halaman DISABLED, media tidak READY, dan konten terhapus menjadi FAILED", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const publishFn = vi.fn();
    const deps = () => ({
      db,
      now,
      publishFn,
      enqueueEmailFn: vi.fn().mockResolvedValue("email") as never,
    });

    const disabled = await createFixture(db, { scheduledFor, pageStatus: "DISABLED" });
    const disabledResult = await publishSchedule(
      { scheduleId: disabled.schedule.id, scheduledFor: scheduledFor.getTime() },
      deps(),
    );
    expect(disabledResult).toEqual({ status: "FAILED", errorCode: "PAGE_DISABLED" });

    const media = await createFixture(db, {
      scheduledFor,
      mediaStatuses: ["READY", "UPLOADING"],
    });
    const mediaResult = await publishSchedule(
      { scheduleId: media.schedule.id, scheduledFor: scheduledFor.getTime() },
      deps(),
    );
    expect(mediaResult).toEqual({ status: "FAILED", errorCode: "MEDIA_NOT_READY" });

    const deleted = await createFixture(db, { scheduledFor, deletedContent: true });
    const deletedResult = await publishSchedule(
      { scheduleId: deleted.schedule.id, scheduledFor: scheduledFor.getTime() },
      deps(),
    );
    expect(deletedResult).toEqual({ status: "FAILED", errorCode: "CONTENT_INVALID" });
    expect(publishFn).not.toHaveBeenCalled();
    for (const fixture of [disabled, media, deleted]) {
      const schedule = await db.pageSchedule.findUniqueOrThrow({
        where: { id: fixture.schedule.id },
      });
      expect(schedule.status).toBe("FAILED");
      expect(schedule.nextAttemptAt).toBeNull();
      expect(schedule.processingStartedAt).toBeNull();
    }
  });

  it("token Halaman didekripsi di memori dan tidak pernah masuk log", async () => {
    const db = await loadDb();
    const now = new Date("2026-12-29T12:00:00.000Z");
    const scheduledFor = new Date(now.getTime() - 60_000);
    const token = "EAAG_TOKEN_RAHASIA_JANGAN_TERLOG";
    const fixture = await createFixture(db, { scheduledFor, token });
    const calls: PublishPageInput[] = [];
    const publishFn = okPublisher(calls);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    try {
      const result = await publishSchedule(
        { scheduleId: fixture.schedule.id, scheduledFor: scheduledFor.getTime() },
        { db, now, publishFn, enqueueEmailFn: vi.fn().mockResolvedValue("email") as never },
      );
      expect(result.status).toBe("PUBLISHED");
    } finally {
      logSpy.mockRestore();
    }

    expect(calls).toHaveLength(1);
    expect(calls[0]?.pageAccessToken).toBe(token);
    const logged = logSpy.mock.calls.flat().map(String).join("\n");
    expect(logged).not.toContain(token);
  });
});
