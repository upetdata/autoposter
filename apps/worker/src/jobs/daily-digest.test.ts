import { randomUUID } from "node:crypto";
import type IORedis from "ioredis";
import { afterAll, describe, expect, it } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { getPrisma } from "@autoposter/db";
import { runDailyDigest } from "./daily-digest";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;
const HOUR_MS = 60 * 60 * 1000;

class FakeRedis {
  readonly values = new Map<string, { value: string; ttl: number }>();

  async set(key: string, value: string, _ex: string, ttl: number, nx: string) {
    if (nx === "NX" && this.values.has(key)) return null;
    this.values.set(key, { value, ttl });
    return "OK";
  }

  async del(key: string) {
    return this.values.delete(key) ? 1 : 0;
  }
}

describeDb("daily-digest (Postgres nyata)", () => {
  const workspaceIds: string[] = [];
  const userIds: string[] = [];

  afterAll(async () => {
    if (workspaceIds.length === 0) return;
    const db = getPrisma();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function createOwner(label: string, dailyDigest = true) {
    const db = getPrisma();
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: `Owner ${label}`,
        email: `digest-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
        notificationPreference: { create: { dailyDigest } },
      },
    });
    userIds.push(owner.id);
    return owner;
  }

  it("mengirim digest hanya pada jam 08:00 lokal, sekali per user, dan workspace soft-deleted dikecualikan", async () => {
    const db = getPrisma();
    const now = new Date("2026-12-29T01:00:00.000Z"); // 08:00 Asia/Jakarta
    const owner = await createOwner("Jakarta");
    const suffix = randomUUID().slice(0, 8);
    const workspace = await db.workspace.create({
      data: {
        name: `WS Digest ${suffix}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Digest",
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
        name: "Halaman Digest",
        pageTokenCiphertext: "c",
        pageTokenIv: "i",
        pageTokenTag: "t",
        status: "NEEDS_RECONNECT",
      },
    });
    const content = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: owner.id,
        kind: "PAGE_POST",
        title: "Konten Digest",
      },
    });
    const schedule = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: new Date(now.getTime() + 2 * HOUR_MS),
        status: "SCHEDULED",
      },
    });
    await db.publishAttempt.create({
      data: {
        scheduleId: schedule.id,
        workspaceId: workspace.id,
        attemptNo: 1,
        trigger: "AUTO",
        startedAt: new Date(now.getTime() - 2 * HOUR_MS),
        outcome: "SUCCESS",
        createdAt: new Date(now.getTime() - HOUR_MS),
      },
    });
    await db.publishAttempt.create({
      data: {
        scheduleId: schedule.id,
        workspaceId: workspace.id,
        attemptNo: 2,
        trigger: "AUTO",
        startedAt: new Date(now.getTime() - 2 * HOUR_MS),
        outcome: "PERMANENT_ERROR",
        createdAt: new Date(now.getTime() - HOUR_MS),
      },
    });
    await db.content.create({
      data: {
        workspaceId: workspace.id,
        kind: "PAGE_POST",
        title: "Menunggu Approval",
        status: "PENDING_APPROVAL",
      },
    });

    // Workspace UTC pada jam 01:00 lokal (bukan 08:00) tidak diproses.
    const utcOwner = await createOwner("UTC");
    const utcWorkspace = await db.workspace.create({
      data: {
        name: `WS UTC ${suffix}`,
        timezone: "UTC",
        members: { create: { userId: utcOwner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(utcWorkspace.id);

    // Workspace soft-deleted dikecualikan.
    const deletedOwner = await createOwner("Deleted");
    const deletedWorkspace = await db.workspace.create({
      data: {
        name: `WS Deleted ${suffix}`,
        timezone: "Asia/Jakarta",
        deletedAt: now,
        members: { create: { userId: deletedOwner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(deletedWorkspace.id);

    const sent: Array<Record<string, unknown>> = [];
    const enqueueEmailFn = async (payload: Record<string, unknown>) => {
      sent.push(payload);
      return "job-id";
    };
    const fakeRedis = new FakeRedis();
    const redis = fakeRedis as unknown as Pick<IORedis, "set" | "del">;

    const first = await runDailyDigest({
      db,
      redis,
      now,
      appUrl: "https://app.example.test",
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as never,
    });
    expect(first).toEqual({
      workspacesConsidered: 1,
      usersEnqueued: 1,
      claimsSkipped: 0,
      failed: 0,
    });
    expect(sent).toHaveLength(1);
    const payload = sent[0]!;
    expect(payload.to).toBe(owner.email);
    expect(payload.idempotencyKey).toBe(
      `daily-digest/${workspace.id}/${owner.id}/2026-12-29`,
    );
    expect(String(payload.text)).toContain("1 konten terbit");
    expect(String(payload.text)).toContain("1 konten gagal");
    expect(String(payload.text)).toContain("1 jadwal");
    expect(String(payload.text)).toContain("1 approval");
    expect(String(payload.text)).toContain("1 Halaman perlu");

    const claimKey = `digest:${workspace.id}:${owner.id}:2026-12-29`;
    expect(fakeRedis.values.get(claimKey)).toEqual({ value: "1", ttl: 172_800 });

    const second = await runDailyDigest({
      db,
      redis,
      now,
      appUrl: "https://app.example.test",
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as never,
    });
    expect(second).toEqual({
      workspacesConsidered: 1,
      usersEnqueued: 0,
      claimsSkipped: 1,
      failed: 0,
    });
    expect(sent).toHaveLength(1);

    const utcResult = await runDailyDigest({
      db,
      redis,
      now,
      workspaceId: utcWorkspace.id,
      enqueueEmailFn: enqueueEmailFn as never,
    });
    expect(utcResult).toMatchObject({ workspacesConsidered: 1, usersEnqueued: 0 });

    const deletedResult = await runDailyDigest({
      db,
      redis,
      now,
      workspaceId: deletedWorkspace.id,
      enqueueEmailFn: enqueueEmailFn as never,
    });
    expect(deletedResult).toMatchObject({ workspacesConsidered: 0, usersEnqueued: 0 });
  });

  it("menghapus klaim bila enqueue gagal agar bisa dicoba ulang", async () => {
    const db = getPrisma();
    const now = new Date("2026-12-29T01:00:00.000Z");
    const owner = await createOwner("Retry");
    const suffix = randomUUID().slice(0, 8);
    const workspace = await db.workspace.create({
      data: {
        name: `WS Retry ${suffix}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    const fakeRedis = new FakeRedis();
    const redis = fakeRedis as unknown as Pick<IORedis, "set" | "del">;
    const claimKey = `digest:${workspace.id}:${owner.id}:2026-12-29`;

    const failedResult = await runDailyDigest({
      db,
      redis,
      now,
      workspaceId: workspace.id,
      enqueueEmailFn: (async () => {
        throw new Error("queue down");
      }) as never,
    });
    expect(failedResult.failed).toBe(1);
    expect(fakeRedis.values.has(claimKey)).toBe(false);

    let calls = 0;
    const second = await runDailyDigest({
      db,
      redis,
      now,
      workspaceId: workspace.id,
      enqueueEmailFn: (async () => {
        calls += 1;
        return "job-id";
      }) as never,
    });
    expect(second).toEqual({
      workspacesConsidered: 1,
      usersEnqueued: 1,
      claimsSkipped: 0,
      failed: 0,
    });
    expect(calls).toBe(1);
  });
});
