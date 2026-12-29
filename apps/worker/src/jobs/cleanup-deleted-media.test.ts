import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import { getPrisma } from "@autoposter/db";
import { runCleanupDeletedMedia } from "./cleanup-deleted-media";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

describeDb("cleanup-deleted-media (Postgres nyata)", () => {
  const workspaceIds: string[] = [];
  const userIds: string[] = [];

  afterAll(async () => {
    if (workspaceIds.length === 0) return;
    const db = getPrisma();
    await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  });

  it("menghapus objek + baris PENDING_DELETE, melewati kegagalan, dan mencoba lagi run berikutnya", async () => {
    const db = getPrisma();
    const suffix = randomUUID().slice(0, 8);
    const owner = await db.user.create({
      data: {
        name: "Cleanup Owner",
        email: `cleanup-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    userIds.push(owner.id);
    const workspace = await db.workspace.create({
      data: {
        name: `WS Cleanup ${suffix}`,
        members: { create: { userId: owner.id, role: "OWNER" } },
      },
    });
    workspaceIds.push(workspace.id);

    const makeMedia = (status: "PENDING_DELETE" | "READY", label: string) =>
      db.contentMedia.create({
        data: {
          workspaceId: workspace.id,
          kind: "IMAGE",
          storageKey: `ws/${workspace.id}/${label}.jpg`,
          originalFilename: `${label}.jpg`,
          mimeType: "image/jpeg",
          sizeBytes: 100,
          status,
        },
      });

    const toDelete = await makeMedia("PENDING_DELETE", "delete");
    const failing = await makeMedia("PENDING_DELETE", "fail");
    const ready = await makeMedia("READY", "ready");

    const calls: string[] = [];
    let failOnce = true;
    const fakeDelete = async (key: string): Promise<void> => {
      calls.push(key);
      if (key === failing.storageKey && failOnce) throw new Error("r2 down");
    };

    const first = await runCleanupDeletedMedia({
      db,
      deleteObjectFn: fakeDelete,
      batchSize: 1,
    });
    expect(first).toEqual({ deleted: 1, failed: 1 });
    expect(await db.contentMedia.findUnique({ where: { id: toDelete.id } })).toBeNull();
    expect(await db.contentMedia.findUnique({ where: { id: failing.id } })).not.toBeNull();
    expect(await db.contentMedia.findUnique({ where: { id: ready.id } })).not.toBeNull();
    expect(calls).not.toContain(ready.storageKey);

    failOnce = false;
    const second = await runCleanupDeletedMedia({
      db,
      deleteObjectFn: fakeDelete,
      batchSize: 10,
    });
    expect(second).toEqual({ deleted: 1, failed: 0 });
    expect(await db.contentMedia.findUnique({ where: { id: failing.id } })).toBeNull();
    expect(await db.contentMedia.findUnique({ where: { id: ready.id } })).not.toBeNull();

    const third = await runCleanupDeletedMedia({
      db,
      deleteObjectFn: fakeDelete,
      batchSize: 10,
    });
    expect(third).toEqual({ deleted: 0, failed: 0 });
  });
});
