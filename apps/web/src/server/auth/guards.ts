import { headers as nextHeaders } from "next/headers";
import { AppError, type WorkspaceRole } from "@autoposter/core";
import { getPrisma, type PrismaClient } from "@autoposter/db";
import { getAuth, SESSION_ABSOLUTE_DAYS } from "@/lib/auth";

export const ACTIVE_WORKSPACE_COOKIE = "autoposter.workspace";
export const SESSION_ABSOLUTE_MAX_MS = SESSION_ABSOLUTE_DAYS * 24 * 60 * 60 * 1000;

export interface AuthSessionData {
  session: {
    id: string;
    token: string;
    userId: string;
    createdAt: Date | string;
    expiresAt: Date | string;
    ipAddress?: string | null;
    userAgent?: string | null;
  };
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    image?: string | null;
    timezone?: string;
  };
}

export interface AuthApiLike {
  getSession(input: { headers: Headers }): Promise<AuthSessionData | null>;
  signOut?(input: { headers: Headers }): Promise<unknown>;
}

export interface GuardOptions {
  headers?: Headers;
  workspaceId?: string;
  now?: Date;
  authApi?: AuthApiLike;
  prisma?: PrismaClient;
}

export interface WorkspaceAuthContext {
  session: AuthSessionData;
  membership: {
    id: string;
    workspaceId: string;
    userId: string;
    role: WorkspaceRole;
    createdAt: Date;
  };
  workspace: {
    id: string;
    name: string;
    timezone: string;
    approvalRequired: boolean;
    deletedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  };
  activeWorkspaceId: string;
}

export function isBeyondAbsoluteSessionLimit(
  createdAt: Date | string,
  now: Date = new Date(),
): boolean {
  const created = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(created.getTime())) return true;
  return now.getTime() - created.getTime() > SESSION_ABSOLUTE_MAX_MS;
}

async function resolveHeaders(options: GuardOptions): Promise<Headers> {
  if (options.headers) return options.headers;
  const incoming = await nextHeaders();
  return new Headers(incoming as unknown as HeadersInit);
}

function readCookie(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName === name) {
      const value = rawValue.join("=");
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return undefined;
}

async function revokeTooOldSession(
  session: AuthSessionData,
  requestHeaders: Headers,
  options: GuardOptions,
): Promise<void> {
  const authApi = options.authApi ?? (getAuth().api as unknown as AuthApiLike);
  try {
    await authApi.signOut?.({ headers: requestHeaders });
  } catch {
    // Best effort; fallback hapus baris DB di bawah.
  }
  try {
    await (options.prisma ?? getPrisma()).session.deleteMany({
      where: { id: session.session.id },
    });
  } catch {
    // Sesi tetap ditolak meski pembersihan gagal.
  }
}

/** Ambil sesi valid dari Better Auth + tolak sesi yang melewati batas absolut 30 hari. */
export async function getSession(options: GuardOptions = {}): Promise<AuthSessionData | null> {
  const requestHeaders = await resolveHeaders(options);
  const authApi = options.authApi ?? (getAuth().api as unknown as AuthApiLike);
  const result = await authApi.getSession({ headers: requestHeaders });
  if (!result) return null;

  if (isBeyondAbsoluteSessionLimit(result.session.createdAt, options.now ?? new Date())) {
    await revokeTooOldSession(result, requestHeaders, options);
    return null;
  }

  return result;
}

export async function requireSession(options: GuardOptions = {}): Promise<AuthSessionData> {
  const session = await getSession(options);
  if (!session) throw new AppError("UNAUTHENTICATED");
  return session;
}

/**
 * Verifikasi keanggotaan workspace & role langsung ke DB.
 * `workspaceId` yang dipakai berasal dari opsi internal/cookie aktif, bukan input klien mentah.
 */
export async function requireWorkspaceMember(
  roles: readonly WorkspaceRole[] = [],
  options: GuardOptions = {},
): Promise<WorkspaceAuthContext> {
  const session = await requireSession(options);
  const db = options.prisma ?? getPrisma();
  const requestHeaders = await resolveHeaders(options);
  const requestedWorkspaceId =
    options.workspaceId ?? readCookie(requestHeaders.get("cookie"), ACTIVE_WORKSPACE_COOKIE);

  const found = requestedWorkspaceId
    ? await db.workspaceMember.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: requestedWorkspaceId,
            userId: session.user.id,
          },
        },
        include: { workspace: true },
      })
    : await db.workspaceMember.findFirst({
        where: { userId: session.user.id, workspace: { deletedAt: null } },
        include: { workspace: true },
        orderBy: { createdAt: "asc" },
      });

  if (!found || found.workspace.deletedAt) {
    throw new AppError("FORBIDDEN");
  }

  const role = found.role as WorkspaceRole;
  if (roles.length > 0 && !roles.includes(role)) {
    throw new AppError("FORBIDDEN");
  }

  const { workspace, ...membership } = found;
  return {
    session,
    membership: { ...membership, role },
    workspace,
    activeWorkspaceId: workspace.id,
  };
}

export async function requireVerifiedEmail(
  options: GuardOptions = {},
): Promise<AuthSessionData> {
  const session = await requireSession(options);
  if (!session.user.emailVerified) throw new AppError("EMAIL_NOT_VERIFIED");
  return session;
}
