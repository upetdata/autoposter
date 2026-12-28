import { createHmac, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import {
  handleMetaWebhookGet,
  handleMetaWebhookPost,
} from "./webhook-handler";

loadRootEnv(process.cwd());

function sign(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

describe("Webhook Meta GET verify", () => {
  it("membalas challenge saat token verifikasi cocok", async () => {
    const request = new Request(
      "http://localhost:3000/api/meta/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=abc123",
    );
    const response = await handleMetaWebhookGet(request, { verifyToken: "verify-me" });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("abc123");
  });

  it("menolak token verifikasi salah", async () => {
    const request = new Request(
      "http://localhost:3000/api/meta/webhook?hub.mode=subscribe&hub.verify_token=salah&hub.challenge=abc123",
    );
    const response = await handleMetaWebhookGet(request, { verifyToken: "verify-me" });
    expect(response.status).toBe(403);
  });
});

describe("Webhook Meta POST signature", () => {
  it("menolak request tanpa/salah signature sebelum parsing JSON", async () => {
    const notifyFn = vi.fn();
    const bad = await handleMetaWebhookPost(
      new Request("http://localhost:3000/api/meta/webhook", {
        method: "POST",
        body: "{not-json",
        headers: { "x-hub-signature-256": "sha256=badsignature" },
      }),
      { appSecret: "secret", notifyFn: notifyFn as any },
    );
    expect(bad.status).toBe(401);

    const missing = await handleMetaWebhookPost(
      new Request("http://localhost:3000/api/meta/webhook", {
        method: "POST",
        body: JSON.stringify({ object: "user", entry: [] }),
      }),
      { appSecret: "secret", notifyFn: notifyFn as any },
    );
    expect(missing.status).toBe(401);
    expect(notifyFn).not.toHaveBeenCalled();
  });
});

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

type Db = Awaited<ReturnType<typeof loadDb>>;

async function loadDb() {
  const { getPrisma } = await import("@autoposter/db");
  return getPrisma();
}

describeDb("Webhook Meta POST deauthorize/data deletion (Postgres nyata)", () => {
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  afterAll(async () => {
    if (userIds.length === 0 && workspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  async function createWorkspace(db: Db) {
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: "Owner Webhook",
        email: `webhook-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `Webhook ${suffix}`,
        timezone: "Asia/Jakarta",
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);
    return { owner, workspace };
  }

  it("deauthorize valid: akun REVOKED, token kosong, halaman NEEDS_RECONNECT, jadwal SCHEDULED jadi HELD, notifikasi & audit tercatat", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db);
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta User",
        userTokenCiphertext: "cipher",
        userTokenIv: "iv",
        userTokenTag: "tag",
        status: "CONNECTED",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman A",
        pageTokenCiphertext: "pc",
        pageTokenIv: "piv",
        pageTokenTag: "ptag",
        status: "CONNECTED",
      },
    });
    const content = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: owner.id,
        kind: "PAGE_POST",
        title: "Konten webhook",
      },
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
    const publishedContent = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: owner.id,
        kind: "PAGE_POST",
        title: "Konten published",
      },
    });
    const published = await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: publishedContent.id,
        pageId: page.id,
        scheduledFor: new Date("2027-01-02T10:00:00.000Z"),
        status: "PUBLISHED",
      },
    });

    const notifyFn = vi.fn().mockResolvedValue({ notificationsCreated: 1, emailsEnqueued: 1 });
    const body = JSON.stringify({
      object: "user",
      entry: [{ id: account.fbUserId, time: 1, changes: [{ field: "deauthorize", value: { user_id: account.fbUserId } }] }],
    });
    const response = await handleMetaWebhookPost(
      new Request("http://localhost:3000/api/meta/webhook", {
        method: "POST",
        body,
        headers: { "x-hub-signature-256": sign(body, "app-secret") },
      }),
      { appSecret: "app-secret", db, now: new Date("2026-12-28T12:00:00.000Z"), notifyFn: notifyFn as any },
    );

    expect(response.status).toBe(200);
    const savedAccount = await db.metaAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(savedAccount.status).toBe("REVOKED");
    expect(savedAccount.userTokenCiphertext).toBe("");
    expect(savedAccount.userTokenIv).toBe("");
    expect(savedAccount.userTokenTag).toBe("");

    const savedPage = await db.facebookPage.findUniqueOrThrow({ where: { id: page.id } });
    expect(savedPage.status).toBe("NEEDS_RECONNECT");
    expect(savedPage.pageTokenCiphertext).toBe("");
    expect(savedPage.pageTokenIv).toBe("");
    expect(savedPage.pageTokenTag).toBe("");

    const savedScheduled = await db.pageSchedule.findUniqueOrThrow({ where: { id: scheduled.id } });
    expect(savedScheduled.status).toBe("HELD");
    const savedPublished = await db.pageSchedule.findUniqueOrThrow({ where: { id: published.id } });
    expect(savedPublished.status).toBe("PUBLISHED");

    const audits = await db.auditLog.findMany({
      where: { workspaceId: workspace.id, action: "meta.webhook_deauthorized" },
    });
    expect(audits).toHaveLength(1);
    expect(notifyFn).toHaveBeenCalledTimes(1);
    expect(notifyFn.mock.calls[0]?.[0]).toMatchObject({
      type: "NEEDS_RECONNECT",
      workspaceId: workspace.id,
      entityId: account.id,
      accountName: "Meta User",
    });
  });

  it("event sama dua kali tidak membuat notifikasi/audit ganda", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db);
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Dup",
        userTokenCiphertext: "cipher",
        userTokenIv: "iv",
        userTokenTag: "tag",
        status: "CONNECTED",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Dup",
        pageTokenCiphertext: "pc",
        pageTokenIv: "piv",
        pageTokenTag: "ptag",
        status: "CONNECTED",
      },
    });
    const content = await db.content.create({
      data: {
        workspaceId: workspace.id,
        authorId: owner.id,
        kind: "PAGE_POST",
        title: "Konten dup",
      },
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: new Date("2027-01-01T10:00:00.000Z"),
        status: "SCHEDULED",
      },
    });

    const notifyFn = vi.fn().mockResolvedValue({ notificationsCreated: 1, emailsEnqueued: 0 });
    const body = JSON.stringify({ user: { id: account.fbUserId } });
    const makeReq = () =>
      new Request("http://localhost:3000/api/meta/webhook", {
        method: "POST",
        body,
        headers: { "x-hub-signature-256": sign(body, "app-secret") },
      });
    const deps = { appSecret: "app-secret", db, notifyFn: notifyFn as any };

    const first = await handleMetaWebhookPost(makeReq(), deps);
    const second = await handleMetaWebhookPost(makeReq(), deps);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    const audits = await db.auditLog.findMany({
      where: { workspaceId: workspace.id, action: "meta.webhook_deauthorized" },
    });
    expect(audits).toHaveLength(1);
    expect(notifyFn).toHaveBeenCalledTimes(1);
    const held = await db.pageSchedule.count({
      where: { workspaceId: workspace.id, pageId: page.id, status: "HELD" },
    });
    expect(held).toBe(1);
  });

  it("data_deletion menandai REVOKED/NEEDS_RECONNECT, menahan jadwal, dan mencatat audit", async () => {
    const db = await loadDb();
    const { owner, workspace } = await createWorkspace(db);
    const suffix = randomUUID().slice(0, 8);
    const account = await db.metaAccount.create({
      data: {
        workspaceId: workspace.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "Meta Delete",
        userTokenCiphertext: "cipher",
        userTokenIv: "iv",
        userTokenTag: "tag",
        status: "CONNECTED",
      },
    });
    const page = await db.facebookPage.create({
      data: {
        workspaceId: workspace.id,
        metaAccountId: account.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman Delete",
        pageTokenCiphertext: "pc",
        pageTokenIv: "piv",
        pageTokenTag: "ptag",
        status: "CONNECTED",
      },
    });
    const content = await db.content.create({
      data: { workspaceId: workspace.id, authorId: owner.id, kind: "PAGE_POST", title: "Konten" },
    });
    await db.pageSchedule.create({
      data: {
        workspaceId: workspace.id,
        contentId: content.id,
        pageId: page.id,
        scheduledFor: new Date("2027-01-01T10:00:00.000Z"),
        status: "SCHEDULED",
      },
    });

    const notifyFn = vi.fn().mockResolvedValue({ notificationsCreated: 1, emailsEnqueued: 0 });
    const body = JSON.stringify({ type: "data_deletion", user_id: account.fbUserId, confirm_code: "c1" });
    const response = await handleMetaWebhookPost(
      new Request("http://localhost:3000/api/meta/webhook", {
        method: "POST",
        body,
        headers: { "x-hub-signature-256": sign(body, "app-secret") },
      }),
      { appSecret: "app-secret", db, notifyFn: notifyFn as any },
    );

    expect(response.status).toBe(200);
    const savedAccount = await db.metaAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(savedAccount.status).toBe("REVOKED");
    expect(savedAccount.userTokenCiphertext).toBe("");
    const savedPage = await db.facebookPage.findUniqueOrThrow({ where: { id: page.id } });
    expect(savedPage.status).toBe("NEEDS_RECONNECT");
    expect(savedPage.pageTokenCiphertext).toBe("");
    const held = await db.pageSchedule.count({
      where: { workspaceId: workspace.id, pageId: page.id, status: "HELD" },
    });
    expect(held).toBe(1);
    const audits = await db.auditLog.findMany({
      where: { workspaceId: workspace.id, action: "meta.data_deletion_received" },
    });
    expect(audits).toHaveLength(1);
  });
});
