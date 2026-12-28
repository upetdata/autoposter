import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@autoposter/db";
import type { AuthApiLike, AuthSessionData } from "./guards";
import {
  SESSION_ABSOLUTE_MAX_MS,
  getSession,
  isBeyondAbsoluteSessionLimit,
  requireSession,
  requireVerifiedEmail,
  requireWorkspaceMember,
} from "./guards";

const now = new Date("2026-12-28T12:00:00.000Z");

function makeSession(overrides: Partial<AuthSessionData> = {}): AuthSessionData {
  const userId = randomUUID();
  return {
    session: {
      id: randomUUID(),
      token: "token-abc",
      userId,
      createdAt: new Date(now.getTime() - 60_000),
      expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
    },
    user: {
      id: userId,
      name: "Budi",
      email: "budi@example.test",
      emailVerified: false,
    },
    ...overrides,
  };
}

function makeWorkspace(id = randomUUID()) {
  return {
    id,
    name: "Budi's Workspace",
    timezone: "Asia/Jakarta",
    approvalRequired: false,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe("guards", () => {
  const headers = new Headers();

  it("batas absolut sesi 30 hari terdeteksi", () => {
    expect(isBeyondAbsoluteSessionLimit(new Date(now.getTime() - SESSION_ABSOLUTE_MAX_MS), now)).toBe(false);
    expect(
      isBeyondAbsoluteSessionLimit(new Date(now.getTime() - SESSION_ABSOLUTE_MAX_MS - 1), now),
    ).toBe(true);
  });

  it("sesi > 30 hari ditolak 401 dan sesinya dicabut", async () => {
    const oldSession = makeSession({
      session: {
        id: randomUUID(),
        token: "old-token",
        userId: randomUUID(),
        createdAt: new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000),
        expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    const signOut = vi.fn().mockResolvedValue(undefined);
    const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
    const authApi: AuthApiLike = {
      getSession: vi.fn().mockResolvedValue(oldSession),
      signOut,
    };
    const prisma = { session: { deleteMany } } as unknown as PrismaClient;

    expect(await getSession({ headers, authApi, prisma, now })).toBeNull();
    expect(signOut).toHaveBeenCalled();
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: oldSession.session.id } });

    await expect(requireSession({ headers, authApi, prisma, now })).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
      httpStatus: 401,
    });
  });

  it("non-anggota workspace ditolak 403", async () => {
    const session = makeSession();
    const findUnique = vi.fn().mockResolvedValue(null);
    const prisma = {
      session: { deleteMany: vi.fn() },
      workspaceMember: { findUnique },
    } as unknown as PrismaClient;
    const authApi: AuthApiLike = { getSession: vi.fn().mockResolvedValue(session) };

    await expect(
      requireWorkspaceMember(["OWNER"], {
        headers,
        workspaceId: randomUUID(),
        authApi,
        prisma,
        now,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", httpStatus: 403 });
    expect(findUnique).toHaveBeenCalled();
  });

  it("role tidak sesuai ditolak 403", async () => {
    const session = makeSession();
    const workspace = makeWorkspace();
    const membership = {
      id: randomUUID(),
      workspaceId: workspace.id,
      userId: session.user.id,
      role: "EDITOR",
      createdAt: now,
    };
    const prisma = {
      workspaceMember: {
        findUnique: vi.fn().mockResolvedValue({ ...membership, workspace }),
      },
    } as unknown as PrismaClient;
    const authApi: AuthApiLike = { getSession: vi.fn().mockResolvedValue(session) };

    await expect(
      requireWorkspaceMember(["OWNER", "ADMIN"], {
        headers,
        workspaceId: workspace.id,
        authApi,
        prisma,
        now,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", httpStatus: 403 });
  });

  it("mengembalikan membership, workspace, dan activeWorkspaceId untuk role yang cocok", async () => {
    const session = makeSession();
    const workspace = makeWorkspace();
    const membership = {
      id: randomUUID(),
      workspaceId: workspace.id,
      userId: session.user.id,
      role: "OWNER",
      createdAt: now,
    };
    const prisma = {
      workspaceMember: {
        findUnique: vi.fn().mockResolvedValue({ ...membership, workspace }),
      },
    } as unknown as PrismaClient;
    const authApi: AuthApiLike = { getSession: vi.fn().mockResolvedValue(session) };

    const result = await requireWorkspaceMember(["OWNER"], {
      headers,
      workspaceId: workspace.id,
      authApi,
      prisma,
      now,
    });

    expect(result.activeWorkspaceId).toBe(workspace.id);
    expect(result.membership.role).toBe("OWNER");
    expect(result.workspace).toEqual(workspace);
    expect(result.session.user.emailVerified).toBe(false);
  });

  it("requireVerifiedEmail menolak email belum terverifikasi 403", async () => {
    const session = makeSession();
    const authApi: AuthApiLike = { getSession: vi.fn().mockResolvedValue(session) };

    await expect(requireVerifiedEmail({ headers, authApi, now })).rejects.toMatchObject({
      code: "EMAIL_NOT_VERIFIED",
      httpStatus: 403,
    });

    const verified = makeSession({
      user: { ...session.user, emailVerified: true },
    });
    const verifiedAuth: AuthApiLike = { getSession: vi.fn().mockResolvedValue(verified) };
    const result = await requireVerifiedEmail({ headers, authApi: verifiedAuth, now });
    expect(result.user.emailVerified).toBe(true);
  });
});
