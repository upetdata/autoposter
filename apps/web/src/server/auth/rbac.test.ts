import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadRootEnv } from "@autoposter/config";
import {
  PERMISSION_ACTIONS,
  can,
  hashIp,
  type PermissionAction,
  type WorkspaceRole,
} from "@autoposter/core";
import type { PrismaClient } from "@autoposter/db";
import {
  AUDIT_ACTIONS,
  AUDIT_REDACTED,
  redactAuditMetadata,
  writeAuditLog,
} from "@/server/audit/write-audit-log";
import type { AuthApiLike, AuthSessionData } from "./guards";
import { assertResourceInWorkspace, requirePermission } from "./rbac";

loadRootEnv(process.cwd());

const ROLES: readonly WorkspaceRole[] = ["OWNER", "ADMIN", "EDITOR", "APPROVER"];

const MEMBER_ACTIONS: readonly PermissionAction[] = [
  "dashboard.view",
  "content.view",
  "calendar.view",
  "pages.view",
  "team.view",
  "notifications.view",
  "notifications.manage",
  "profile.update",
];

const EXPECTED: Record<WorkspaceRole, readonly PermissionAction[]> = {
  OWNER: PERMISSION_ACTIONS,
  ADMIN: PERMISSION_ACTIONS,
  EDITOR: [
    ...MEMBER_ACTIONS,
    "content.create",
    "content.update",
    "content.delete",
    "content.submit",
    "schedule.create",
    "schedule.update",
    "schedule.cancel",
    "schedule.retry",
    "reminder.manage",
    "ai.generate",
  ],
  APPROVER: [...MEMBER_ACTIONS, "approval.view", "approval.approve", "approval.reject"],
};

const now = new Date("2026-12-28T12:00:00.000Z");

function makeSession(userId: string): AuthSessionData {
  return {
    session: {
      id: randomUUID(),
      token: `token-${userId}`,
      userId,
      createdAt: new Date(now.getTime() - 60_000),
      expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
    },
    user: {
      id: userId,
      name: "Budi",
      email: "budi@example.test",
      emailVerified: true,
    },
  };
}

function authFor(session: AuthSessionData): AuthApiLike {
  return { getSession: async () => session };
}

function makeWorkspace(id = randomUUID()) {
  return {
    id,
    name: "Workspace Test",
    timezone: "Asia/Jakarta",
    approvalRequired: false,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe("matriks izin terpusat", () => {
  for (const role of ROLES) {
    it(`${role}: semua aksi sesuai matriks`, () => {
      const allowed = new Set(EXPECTED[role]);
      for (const action of PERMISSION_ACTIONS) {
        expect(can(role, action), `${role} -> ${action}`).toBe(allowed.has(action));
      }
    });
  }

  it("peran tidak dikenal ditolak (fail closed)", () => {
    expect(can("GUEST" as WorkspaceRole, "content.view")).toBe(false);
  });
});

describe("requirePermission (mock)", () => {
  function contextFor(role: WorkspaceRole) {
    const session = makeSession(randomUUID());
    const workspace = makeWorkspace();
    const membership = {
      id: randomUUID(),
      workspaceId: workspace.id,
      userId: session.user.id,
      role,
      createdAt: now,
    };
    const prisma = {
      workspaceMember: {
        findUnique: vi.fn().mockResolvedValue({ ...membership, workspace }),
      },
    } as unknown as PrismaClient;
    return { session, workspace, prisma };
  }

  it("EDITOR boleh mengubah konten tetapi ditolak mengubah settings", async () => {
    const { session, workspace, prisma } = contextFor("EDITOR");

    const allowed = await requirePermission("content.update", {
      headers: new Headers(),
      workspaceId: workspace.id,
      authApi: authFor(session),
      prisma,
      now,
    });
    expect(allowed.membership.role).toBe("EDITOR");

    await expect(
      requirePermission("workspace.settings.update", {
        headers: new Headers(),
        workspaceId: workspace.id,
        authApi: authFor(session),
        prisma,
        now,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", httpStatus: 403 });
  });

  it("APPROVER boleh memutuskan approval tetapi tidak boleh mengubah konten", async () => {
    const { session, workspace, prisma } = contextFor("APPROVER");

    await expect(
      requirePermission("approval.approve", {
        headers: new Headers(),
        workspaceId: workspace.id,
        authApi: authFor(session),
        prisma,
        now,
      }),
    ).resolves.toMatchObject({ membership: { role: "APPROVER" } });

    await expect(
      requirePermission("content.update", {
        headers: new Headers(),
        workspaceId: workspace.id,
        authApi: authFor(session),
        prisma,
        now,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", httpStatus: 403 });
  });

  it("bukan anggota workspace ditolak 403", async () => {
    const session = makeSession(randomUUID());
    const workspace = makeWorkspace();
    const prisma = {
      workspaceMember: { findUnique: vi.fn().mockResolvedValue(null) },
    } as unknown as PrismaClient;

    await expect(
      requirePermission("content.view", {
        headers: new Headers(),
        workspaceId: workspace.id,
        authApi: authFor(session),
        prisma,
        now,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", httpStatus: 403 });
  });
});

describe("redaksi & penulisan AuditLog (unit)", () => {
  const secret = "unit-test-audit-secret-32-characters";

  it("meredaksi key sensitif secara rekursif tanpa menyentuh data aman", () => {
    const metadata = redactAuditMetadata({
      title: "Promo",
      password: "p@ssw0rd",
      accessToken: "EAABsecret",
      nested: { pageAccessToken: "page-secret", safe: "ok" },
      headers: { authorization: "Bearer abc.def", cookie: "sid=123" },
      list: [{ refreshToken: "refresh", label: "aman" }],
      url: "https://app.test/cb?code=secretcode&state=xyz",
    });

    const serialized = JSON.stringify(metadata);
    expect(serialized).not.toContain("p@ssw0rd");
    expect(serialized).not.toContain("EAABsecret");
    expect(serialized).not.toContain("page-secret");
    expect(serialized).not.toContain("Bearer abc.def");
    expect(serialized).not.toContain("sid=123");
    expect(serialized).not.toContain("secretcode");
    expect(metadata).toMatchObject({
      title: "Promo",
      password: AUDIT_REDACTED,
      accessToken: AUDIT_REDACTED,
      nested: { pageAccessToken: AUDIT_REDACTED, safe: "ok" },
      headers: { authorization: AUDIT_REDACTED, cookie: AUDIT_REDACTED },
      list: [{ refreshToken: AUDIT_REDACTED, label: "aman" }],
    });
    expect(serialized).toContain("state=xyz");
  });

  it("writeAuditLog menyimpan HMAC IP (bukan IP mentah) dan metadata teredaksi", async () => {
    const create = vi.fn().mockResolvedValue({});
    const fakeDb = { auditLog: { create } } as unknown as PrismaClient;
    const rawIp = "203.0.113.45";

    await writeAuditLog(
      {
        workspaceId: randomUUID(),
        actorUserId: randomUUID(),
        action: AUDIT_ACTIONS.MEMBER_ROLE_CHANGED,
        entityType: "workspace_member",
        entityId: randomUUID(),
        metadata: { role: "EDITOR", password: "rahasia", accessToken: "token-mentah" },
        ip: rawIp,
      },
      { db: fakeDb, hashSecret: secret },
    );

    const args = create.mock.calls[0]?.[0] as { data: Record<string, unknown> };
    expect(args.data.ipHash).toBe(hashIp(rawIp, { secret }));
    expect(args.data.ipHash).not.toBe(rawIp);
    expect(JSON.stringify(args.data)).not.toContain(rawIp);
    expect(JSON.stringify(args.data)).not.toContain("rahasia");
    expect(JSON.stringify(args.data)).not.toContain("token-mentah");
    expect(args.data.metadata).toEqual({
      role: "EDITOR",
      password: AUDIT_REDACTED,
      accessToken: AUDIT_REDACTED,
    });
  });

  it("menerima ipHash 64-hex yang sudah dihitung dan menolak nilai bukan hash", async () => {
    const create = vi.fn().mockResolvedValue({});
    const fakeDb = { auditLog: { create } } as unknown as PrismaClient;
    const precomputed = hashIp("198.51.100.7", { secret });

    await writeAuditLog(
      {
        workspaceId: randomUUID(),
        action: AUDIT_ACTIONS.WORKSPACE_SETTINGS_UPDATED,
        entityType: "workspace",
        ipHash: precomputed,
      },
      { db: fakeDb, hashSecret: secret },
    );
    expect((create.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data.ipHash).toBe(
      precomputed,
    );

    await expect(
      writeAuditLog(
        {
          workspaceId: randomUUID(),
          action: AUDIT_ACTIONS.WORKSPACE_SETTINGS_UPDATED,
          entityType: "workspace",
          ipHash: "198.51.100.7",
        },
        { db: fakeDb, hashSecret: secret },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", httpStatus: 400 });
  });
});

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeDb = hasDatabase ? describe : describe.skip;

describeDb("RBAC & audit log (Postgres nyata)", () => {
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  async function loadDb() {
    const { getPrisma } = await import("@autoposter/db");
    return getPrisma();
  }

  afterAll(async () => {
    if (createdUserIds.length === 0 && createdWorkspaceIds.length === 0) return;
    const db = await loadDb();
    await db.workspace.deleteMany({ where: { id: { in: createdWorkspaceIds } } });
    await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  });

  async function createUser(db: PrismaClient, label: string) {
    const suffix = randomUUID().slice(0, 8);
    const user = await db.user.create({
      data: {
        name: `User ${label} ${suffix}`,
        email: `rbac-${label.toLowerCase()}-${suffix}@example.test`,
        emailVerified: true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createWorkspaceWithMember(
    db: PrismaClient,
    label: string,
    role: WorkspaceRole = "OWNER",
  ) {
    const user = await createUser(db, label);
    const workspace = await db.workspace.create({
      data: {
        name: `Workspace ${label}`,
        members: { create: { userId: user.id, role } },
      },
    });
    createdWorkspaceIds.push(workspace.id);
    return { user, workspace };
  }

  async function addMember(db: PrismaClient, workspaceId: string, role: WorkspaceRole, label: string) {
    const user = await createUser(db, label);
    const membership = await db.workspaceMember.create({
      data: { workspaceId, userId: user.id, role },
    });
    return { user, membership };
  }

  it("lintas workspace: user A ditolak untuk semua aksi di workspace B tanpa bocor data", async () => {
    const db = await loadDb();
    const { user: ownerA, workspace: workspaceA } = await createWorkspaceWithMember(db, "A");
    const { user: ownerB, workspace: workspaceB } = await createWorkspaceWithMember(db, "B");
    const authA = authFor(makeSession(ownerA.id));

    for (const action of PERMISSION_ACTIONS) {
      await expect(
        requirePermission(action, {
          headers: new Headers(),
          workspaceId: workspaceB.id,
          authApi: authA,
          prisma: db,
          now,
        }),
        `A -> B ${action}`,
      ).rejects.toMatchObject({ code: "FORBIDDEN", httpStatus: 403 });
    }

    // Tetap bisa bekerja di workspace sendiri.
    const own = await requirePermission("content.update", {
      headers: new Headers(),
      workspaceId: workspaceA.id,
      authApi: authA,
      prisma: db,
      now,
    });
    expect(own.activeWorkspaceId).toBe(workspaceA.id);
    expect(own.membership.userId).toBe(ownerA.id);

    // Resource B tetap utuh.
    const membershipB = await db.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: workspaceB.id, userId: ownerB.id } },
    });
    expect(membershipB?.role).toBe("OWNER");
  });

  it("record milik workspace B ditolak 404 dan tidak bisa dibaca/diubah lewat konteks workspace A", async () => {
    const db = await loadDb();
    const { user: ownerA, workspace: workspaceA } = await createWorkspaceWithMember(db, "IsoA");
    const { user: ownerB, workspace: workspaceB } = await createWorkspaceWithMember(db, "IsoB");
    const authA = authFor(makeSession(ownerA.id));
    const contextA = await requirePermission("content.view", {
      headers: new Headers(),
      workspaceId: workspaceA.id,
      authApi: authA,
      prisma: db,
      now,
    });
    const suffix = randomUUID().slice(0, 8);

    const metaAccountB = await db.metaAccount.create({
      data: {
        workspaceId: workspaceB.id,
        fbUserId: `fb-${suffix}`,
        fbUserName: "FB B",
        userTokenCiphertext: "cipher",
        userTokenIv: "iv",
        userTokenTag: "tag",
      },
    });
    const pageB = await db.facebookPage.create({
      data: {
        workspaceId: workspaceB.id,
        metaAccountId: metaAccountB.id,
        fbPageId: `page-${suffix}`,
        name: "Halaman B",
        pageTokenCiphertext: "cipher",
        pageTokenIv: "iv",
        pageTokenTag: "tag",
      },
    });
    const contentB = await db.content.create({
      data: {
        workspaceId: workspaceB.id,
        authorId: ownerB.id,
        kind: "PAGE_POST",
        title: "Konten Rahasia B",
        caption: "caption B",
      },
    });
    const scheduleB = await db.pageSchedule.create({
      data: {
        workspaceId: workspaceB.id,
        contentId: contentB.id,
        pageId: pageB.id,
        scheduledFor: new Date(now.getTime() + 60 * 60 * 1000),
        createdById: ownerB.id,
      },
    });
    const invitationB = await db.workspaceInvitation.create({
      data: {
        workspaceId: workspaceB.id,
        email: `undang-${suffix}@example.test`,
        role: "EDITOR",
        tokenHash: `hash-${randomUUID()}`,
        expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
        invitedById: ownerB.id,
      },
    });
    const notificationB = await db.notification.create({
      data: {
        workspaceId: workspaceB.id,
        userId: ownerB.id,
        type: "PUBLISH_SUCCESS",
        title: "Notif B",
        body: "Rahasia B",
      },
    });

    for (const resource of [pageB, contentB, scheduleB, invitationB, notificationB]) {
      expect(() => assertResourceInWorkspace(contextA, resource)).toThrowError(
        expect.objectContaining({ code: "NOT_FOUND", httpStatus: 404 }),
      );
    }
    expect(() => assertResourceInWorkspace(contextA, null)).toThrowError(
      expect.objectContaining({ code: "NOT_FOUND", httpStatus: 404 }),
    );

    const scopeA = contextA.activeWorkspaceId;
    const cancelledAt = new Date();

    // Baca: query yang di-scope workspaceId A tidak pernah mengembalikan record B.
    expect(
      await db.content.findFirst({ where: { id: contentB.id, workspaceId: scopeA } }),
    ).toBeNull();
    expect(
      await db.facebookPage.findFirst({ where: { id: pageB.id, workspaceId: scopeA } }),
    ).toBeNull();
    expect(
      await db.pageSchedule.findFirst({ where: { id: scheduleB.id, workspaceId: scopeA } }),
    ).toBeNull();
    expect(
      await db.workspaceInvitation.findFirst({
        where: { id: invitationB.id, workspaceId: scopeA },
      }),
    ).toBeNull();
    expect(
      await db.notification.findFirst({
        where: { id: notificationB.id, workspaceId: scopeA },
      }),
    ).toBeNull();

    // Ubah: updateMany yang di-scope workspaceId A mengenai 0 baris.
    expect(
      (
        await db.content.updateMany({
          where: { id: contentB.id, workspaceId: scopeA },
          data: { title: "Diretas" },
        })
      ).count,
    ).toBe(0);
    expect(
      (
        await db.facebookPage.updateMany({
          where: { id: pageB.id, workspaceId: scopeA },
          data: { name: "Diretas" },
        })
      ).count,
    ).toBe(0);
    expect(
      (
        await db.pageSchedule.updateMany({
          where: { id: scheduleB.id, workspaceId: scopeA },
          data: { status: "CANCELLED", cancelledAt },
        })
      ).count,
    ).toBe(0);
    expect(
      (
        await db.workspaceInvitation.updateMany({
          where: { id: invitationB.id, workspaceId: scopeA },
          data: { status: "REVOKED" },
        })
      ).count,
    ).toBe(0);
    expect(
      (
        await db.notification.updateMany({
          where: { id: notificationB.id, workspaceId: scopeA },
          data: { readAt: new Date() },
        })
      ).count,
    ).toBe(0);

    expect(await db.content.findUnique({ where: { id: contentB.id } })).toMatchObject({
      title: "Konten Rahasia B",
    });
    expect(await db.facebookPage.findUnique({ where: { id: pageB.id } })).toMatchObject({
      name: "Halaman B",
    });
    expect(await db.pageSchedule.findUnique({ where: { id: scheduleB.id } })).toMatchObject({
      status: "SCHEDULED",
    });
    expect(
      await db.workspaceInvitation.findUnique({ where: { id: invitationB.id } }),
    ).toMatchObject({ status: "PENDING" });
    expect(await db.notification.findUnique({ where: { id: notificationB.id } })).toMatchObject({
      readAt: null,
    });
  });

  it("peran di workspace sendiri ditegakkan lewat wrapper", async () => {
    const db = await loadDb();
    const { workspace } = await createWorkspaceWithMember(db, "RoleOwner");
    const { user: editor } = await addMember(db, workspace.id, "EDITOR", "RoleEditor");
    const { user: approver } = await addMember(db, workspace.id, "APPROVER", "RoleApprover");

    const editorCtx = await requirePermission("content.update", {
      headers: new Headers(),
      workspaceId: workspace.id,
      authApi: authFor(makeSession(editor.id)),
      prisma: db,
      now,
    });
    expect(editorCtx.membership.role).toBe("EDITOR");

    await expect(
      requirePermission("approval.approve", {
        headers: new Headers(),
        workspaceId: workspace.id,
        authApi: authFor(makeSession(editor.id)),
        prisma: db,
        now,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", httpStatus: 403 });

    await expect(
      requirePermission("approval.approve", {
        headers: new Headers(),
        workspaceId: workspace.id,
        authApi: authFor(makeSession(approver.id)),
        prisma: db,
        now,
      }),
    ).resolves.toMatchObject({ membership: { role: "APPROVER" } });

    await expect(
      requirePermission("workspace.settings.update", {
        headers: new Headers(),
        workspaceId: workspace.id,
        authApi: authFor(makeSession(approver.id)),
        prisma: db,
        now,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", httpStatus: 403 });
  });

  it("writeAuditLog menyimpan ipHash (bukan IP mentah) dan metadata teredaksi di DB", async () => {
    const db = await loadDb();
    const { user, workspace } = await createWorkspaceWithMember(db, "Audit");
    const entityId = randomUUID();
    const rawIp = "203.0.113.77";

    await writeAuditLog(
      {
        workspaceId: workspace.id,
        actorUserId: user.id,
        action: AUDIT_ACTIONS.CONTENT_CREATED,
        entityType: "content",
        entityId,
        metadata: {
          title: "Promo",
          password: "super-secret-password",
          accessToken: "EAAexampletoken123456",
          nested: { pageToken: "page-token-secret", safe: "ok" },
          headers: { authorization: "Bearer abc.def.ghi", cookie: "sid=123" },
          note: "https://example.test/cb?code=abcdef&state=xyz",
        },
        ip: rawIp,
      },
      { db },
    );

    const log = await db.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: AUDIT_ACTIONS.CONTENT_CREATED, entityId },
    });

    expect(log).not.toBeNull();
    expect(log?.actorUserId).toBe(user.id);
    expect(log?.ipHash).toBe(hashIp(rawIp));
    expect(log?.ipHash).not.toBe(rawIp);
    expect(log?.ipHash).toMatch(/^[a-f0-9]{64}$/);

    const serialized = JSON.stringify(log?.metadata);
    expect(serialized).not.toContain(rawIp);
    expect(serialized).not.toContain("super-secret-password");
    expect(serialized).not.toContain("EAAexampletoken123456");
    expect(serialized).not.toContain("page-token-secret");
    expect(serialized).not.toContain("Bearer abc.def.ghi");
    expect(serialized).not.toContain("sid=123");
    expect(serialized).not.toContain("code=abcdef");
    expect(log?.metadata).toMatchObject({
      title: "Promo",
      password: AUDIT_REDACTED,
      accessToken: AUDIT_REDACTED,
      nested: { pageToken: AUDIT_REDACTED, safe: "ok" },
      headers: { authorization: AUDIT_REDACTED, cookie: AUDIT_REDACTED },
    });
    expect(serialized).toContain("state=xyz");
  });
});
