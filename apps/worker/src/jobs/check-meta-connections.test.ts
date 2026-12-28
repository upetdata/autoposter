import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { encryptToken } from "@autoposter/core";
import { createMetaApiError } from "@autoposter/meta";
import { runCheckMetaConnections } from "./check-meta-connections";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeDb("check-meta-connections T-36 (Postgres nyata)", () => {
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
        name: `Owner ${label}`,
        email: `check-meta-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `WS ${label}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  function token(value: string) {
    const enc = encryptToken(value);
    return {
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      tag: enc.authTag,
      keyVersion: enc.keyVersion,
    };
  }

  function userTokenCols(value: string) {
    const enc = token(value);
    return {
      userTokenCiphertext: enc.ciphertext,
      userTokenIv: enc.iv,
      userTokenTag: enc.tag,
      tokenKeyVersion: enc.keyVersion,
    };
  }

  function pageTokenCols(value: string) {
    const enc = token(value);
    return {
      pageTokenCiphertext: enc.ciphertext,
      pageTokenIv: enc.iv,
      pageTokenTag: enc.tag,
      tokenKeyVersion: enc.keyVersion,
    };
  }

  it("token valid tidak mengubah status; token AUTH invalid menandai NEEDS_RECONNECT, menahan SCHEDULED, dan kirim notifikasi", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Auth");
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Auth",
        ...userTokenCols("user-token"),
        status: "CONNECTED",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Auth",
        ...pageTokenCols("page-token"),
        status: "CONNECTED",
      },
    });
    const content = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Konten" },
    });
    const scheduled = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: new Date("2027-01-01T10:00:00.000Z"),
        status: "SCHEDULED",
      },
    });

    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");
    const getMeFn = vi.fn().mockResolvedValue({ fbUserId: `fb-${suffix}`, name: "Meta Auth" });
    const getPageInfoFn = vi.fn().mockResolvedValue({
      fbPageId: `page-${suffix}`,
      name: "Halaman Auth",
      pictureUrl: null,
      tasks: ["CREATE_CONTENT"],
      canCreateContent: true,
    });

    const ok = await runCheckMetaConnections({
      db,
      now: new Date("2026-12-28T12:00:00.000Z"),
      appUrl: "http://localhost:3000",
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
      getMeFn: getMeFn as any,
      getPageInfoFn: getPageInfoFn as any,
    });
    expect(ok.accountsNeedsReconnect).toBe(0);
    expect((await db.metaAccount.findUniqueOrThrow({ where: { id: account.id } })).status).toBe(
      "CONNECTED",
    );
    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: scheduled.id } })).status).toBe(
      "SCHEDULED",
    );
    expect(enqueueEmailFn).not.toHaveBeenCalled();

    getMeFn.mockRejectedValueOnce(
      createMetaApiError("expired", { code: 190, type: "OAuthException" }, { httpStatus: 401, requestSent: true }),
    );
    const bad = await runCheckMetaConnections({
      db,
      now: new Date("2026-12-28T18:00:00.000Z"),
      appUrl: "http://localhost:3000",
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
      getMeFn: getMeFn as any,
      getPageInfoFn: getPageInfoFn as any,
    });
    expect(bad.accountsNeedsReconnect).toBe(1);
    expect(bad.schedulesHeld).toBe(1);
    expect((await db.metaAccount.findUniqueOrThrow({ where: { id: account.id } })).status).toBe(
      "NEEDS_RECONNECT",
    );
    expect((await db.facebookPage.findUniqueOrThrow({ where: { id: page.id } })).status).toBe(
      "NEEDS_RECONNECT",
    );
    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: scheduled.id } })).status).toBe(
      "HELD",
    );
    const notifications = await db.notification.findMany({
      where: { workspaceId: workspace.id, type: "NEEDS_RECONNECT" },
    });
    expect(notifications.length).toBeGreaterThanOrEqual(1);
    expect(enqueueEmailFn).toHaveBeenCalled();
  });

  it("run berulang saat status sudah NEEDS_RECONNECT tidak mengirim notifikasi ganda", async () => {
    const db = await loadDb();
    const { workspace } = await createWorkspace(db, "Dup");
    const suffix = randomUUID().slice(0, 8);
    await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Dup",
        ...userTokenCols("user-token"),
        status: "CONNECTED",
      },
    });
    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");
    const getMeFn = vi.fn().mockRejectedValue(
      createMetaApiError("expired", { code: 190, type: "OAuthException" }, { httpStatus: 401, requestSent: true }),
    );

    await runCheckMetaConnections({
      db,
      now: new Date("2026-12-28T12:00:00.000Z"),
      appUrl: "http://localhost:3000",
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
      getMeFn: getMeFn as any,
      getPageInfoFn: vi.fn() as any,
    });
    await runCheckMetaConnections({
      db,
      now: new Date("2026-12-28T18:00:00.000Z"),
      appUrl: "http://localhost:3000",
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
      getMeFn: getMeFn as any,
      getPageInfoFn: vi.fn() as any,
    });

    const notifications = await db.notification.findMany({
      where: { workspaceId: workspace.id, type: "NEEDS_RECONNECT" },
    });
    expect(notifications).toHaveLength(1);
    expect(enqueueEmailFn).toHaveBeenCalledTimes(1);
  });

  it("error jaringan/transient tidak menandai NEEDS_RECONNECT; satu akun gagal tidak menghentikan akun lain", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "Transient");
    const suffix = randomUUID().slice(0, 8);

    const transientAccount = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-t-${suffix}`,
        fbUserName: "Meta Transient",
        ...userTokenCols("user-token-t"),
        status: "CONNECTED",
      },
    });
    const transientPage = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: transientAccount.id,
        fbPageId: `page-t-${suffix}`,
        name: "Halaman Transient",
        ...pageTokenCols("page-token-t"),
        status: "CONNECTED",
      },
    });
    const content = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Konten" },
    });
    const scheduled = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: transientPage.id,
        scheduledFor: new Date("2027-01-01T10:00:00.000Z"),
        status: "SCHEDULED",
      },
    });

    const badAccount = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-b-${suffix}`,
        fbUserName: "Meta Bad",
        ...userTokenCols("user-token-b"),
        status: "CONNECTED",
      },
    });

    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");
    const getMeFn = vi.fn(async (accessToken: string) => {
      if (accessToken === "user-token-t") {
        throw createMetaApiError("timeout", undefined, { httpStatus: null, requestSent: false });
      }
      if (accessToken === "user-token-b") {
        throw new Error("boom");
      }
      return { fbUserId: "x", name: "x" };
    });
    const getPageInfoFn = vi.fn().mockRejectedValue(
      createMetaApiError("rate limit", { code: 4, type: "OAuthException" }, { httpStatus: 429, requestSent: true }),
    );

    const result = await runCheckMetaConnections({
      db,
      now: new Date("2026-12-28T12:00:00.000Z"),
      appUrl: "http://localhost:3000",
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
      getMeFn: getMeFn as any,
      getPageInfoFn: getPageInfoFn as any,
    });

    expect(result.failedAccounts).toBe(1);
    expect((await db.metaAccount.findUniqueOrThrow({ where: { id: transientAccount.id } })).status).toBe(
      "CONNECTED",
    );
    expect((await db.facebookPage.findUniqueOrThrow({ where: { id: transientPage.id } })).status).toBe(
      "CONNECTED",
    );
    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: scheduled.id } })).status).toBe(
      "SCHEDULED",
    );
    expect(enqueueEmailFn).not.toHaveBeenCalled();
    // akun bad gagal total tapi job selesai
    expect((await db.metaAccount.findUniqueOrThrow({ where: { id: badAccount.id } })).status).toBe(
      "CONNECTED",
    );
  });

  it("token Halaman AUTH invalid menandai page NEEDS_RECONNECT dan menahan SCHEDULED", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db, "PageAuth");
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Page",
        ...userTokenCols("user-token"),
        status: "CONNECTED",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Page",
        ...pageTokenCols("page-token"),
        status: "CONNECTED",
      },
    });
    const content = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Konten" },
    });
    const scheduled = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: new Date("2027-01-01T10:00:00.000Z"),
        status: "SCHEDULED",
      },
    });
    const enqueueEmailFn = vi.fn().mockResolvedValue("email-1");

    const result = await runCheckMetaConnections({
      db,
      now: new Date("2026-12-28T12:00:00.000Z"),
      appUrl: "http://localhost:3000",
      workspaceId: workspace.id,
      enqueueEmailFn: enqueueEmailFn as any,
      getMeFn: vi.fn().mockResolvedValue({ fbUserId: `fb-${suffix}`, name: "Meta Page" }) as any,
      getPageInfoFn: vi.fn().mockRejectedValue(
        createMetaApiError("expired", { code: 190, type: "OAuthException" }, { httpStatus: 401, requestSent: true }),
      ) as any,
    });

    expect(result.pagesNeedsReconnect).toBe(1);
    expect(result.schedulesHeld).toBe(1);
    expect((await db.facebookPage.findUniqueOrThrow({ where: { id: page.id } })).status).toBe(
      "NEEDS_RECONNECT",
    );
    expect((await db.pageSchedule.findUniqueOrThrow({ where: { id: scheduled.id } })).status).toBe(
      "HELD",
    );
    expect(enqueueEmailFn).toHaveBeenCalledTimes(1);
  });
});
