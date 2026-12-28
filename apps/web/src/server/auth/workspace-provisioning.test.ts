import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadRootEnv } from "@autoposter/config";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

describeDb("workspace provisioning (Postgres nyata)", () => {
  const createdUserIds: string[] = [];

  async function loadDb() {
    const { getPrisma } = await import("@autoposter/db");
    return getPrisma();
  }

  afterAll(async () => {
    if (createdUserIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({
      where: { members: { some: { userId: { in: createdUserIds } } } },
    });
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  async function createUser(db: Awaited<ReturnType<typeof loadDb>>) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `Test User ${suffix}`,
        email: `provision-${suffix}@example.test`,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  it("membuat Workspace, WorkspaceMember(OWNER), NotificationPreference dalam satu transaksi", async () => {
    const db = await loadDb();
    const user = await createUser(db);
    const { provisionPersonalWorkspace } = await import("./workspace-provisioning");

    const workspace = await provisionPersonalWorkspace(user.id, user.name, db);

    expect(workspace.name).toBe(`${user.name}'s Workspace`);
    expect(workspace.timezone).toBe("Asia/Jakarta");

    const membership = await db.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: workspace.id, userId: user.id } },
    });
    expect(membership?.role).toBe("OWNER");

    const preference = await db.notificationPreference.findUnique({
      where: { userId: user.id },
    });
    expect(preference).not.toBeNull();
    expect(preference?.emailOnPublishFailed).toBe(true);
  });

  it("rollback seluruh insert bila salah satu langkah gagal", async () => {
    const db = await loadDb();
    const user = await createUser(db);
    const { provisionPersonalWorkspace } = await import("./workspace-provisioning");

    // Paksa insert NotificationPreference gagal (PK duplicate) setelah workspace & member dibuat.
    await db.notificationPreference.create({ data: { userId: user.id } });
    const workspaceCountBefore = await db.workspace.count({
      where: { members: { some: { userId: user.id } } },
    });

    await expect(provisionPersonalWorkspace(user.id, user.name, db)).rejects.toThrow();

    const memberships = await db.workspaceMember.count({ where: { userId: user.id } });
    const workspaceCountAfter = await db.workspace.count({
      where: { members: { some: { userId: user.id } } },
    });
    expect(memberships).toBe(0);
    expect(workspaceCountAfter).toBe(workspaceCountBefore);
  });
});
