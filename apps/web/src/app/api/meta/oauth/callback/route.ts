import { NextResponse } from "next/server";
import { AppError, MAX_ACTIVE_META_ACCOUNTS, encryptToken } from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import {
  classifyMetaError,
  exchangeCodeForLongLivedUserToken,
  getMe,
  listManagedPages,
} from "@autoposter/meta";
import { AUDIT_ACTIONS, writeAuditLog } from "@/server/audit/write-audit-log";
import { getSession, requireWorkspaceMember } from "@/server/auth/guards";
import {
  META_OAUTH_STATE_COOKIE,
  META_OAUTH_STATE_COOKIE_PATH,
  readCookieValue,
  verifyMetaOAuthState,
} from "@/server/meta/oauth-state";
import { savePageCandidates } from "@/server/meta/page-candidates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIVE_META_ACCOUNT_STATUSES = ["CONNECTED", "NEEDS_RECONNECT"] as const;

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function isActiveStatus(status: string | undefined): boolean {
  return status !== undefined && ACTIVE_META_ACCOUNT_STATUSES.some((item) => item === status);
}

/** Semua respons callback selalu menghapus cookie state. */
function pagesRedirect(request: Request, query: string): NextResponse {
  const response = NextResponse.redirect(new URL(`/pages?${query}`, request.url), 302);
  response.cookies.set(META_OAUTH_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction(),
    path: META_OAUTH_STATE_COOKIE_PATH,
    maxAge: 0,
  });
  return response;
}

function errorReason(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === "META_ACCOUNT_LIMIT_REACHED") return "meta_account_limit";
    if (error.code === "FORBIDDEN" || error.code === "UNAUTHENTICATED") return "forbidden";
  }
  return "meta_error";
}

function clientIp(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  return headers.get("x-real-ip")?.trim() || null;
}

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const headers = request.headers;
  const cookieValue = readCookieValue(headers.get("cookie"), META_OAUTH_STATE_COOKIE);
  const returnedState = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error")?.trim();

  try {
    const session = await getSession({ headers });
    const state = verifyMetaOAuthState({
      cookieValue,
      returnedState,
      userId: session?.user.id ?? null,
    });
    if (!state) {
      return pagesRedirect(request, "connect=error&reason=invalid_state");
    }

    if (oauthError) {
      const reason = oauthError === "access_denied" ? "access_denied" : "oauth_error";
      return pagesRedirect(request, `connect=error&reason=${reason}`);
    }

    const code = url.searchParams.get("code")?.trim() ?? "";
    if (!code) {
      return pagesRedirect(request, "connect=error&reason=missing_code");
    }

    await requireWorkspaceMember(["OWNER", "ADMIN"], {
      headers,
      workspaceId: state.workspaceId,
    });

    const db = getPrisma();
    const workspaceId = state.workspaceId;

    const token = await exchangeCodeForLongLivedUserToken({ code });
    const me = await getMe(token.accessToken);

    const existing = await db.metaAccount.findUnique({
      where: { workspaceId_fbUserId: { workspaceId, fbUserId: me.fbUserId } },
      select: { status: true },
    });
    if (!existing || !isActiveStatus(existing.status)) {
      const activeCount = await db.metaAccount.count({
        where: {
          workspaceId,
          status: { in: ["CONNECTED", "NEEDS_RECONNECT"] },
        },
      });
      if (activeCount >= MAX_ACTIVE_META_ACCOUNTS) {
        throw new AppError("META_ACCOUNT_LIMIT_REACHED");
      }
    }

    const pages = await listManagedPages(token.accessToken);
    const encryptedUserToken = encryptToken(token.accessToken);
    const now = new Date();

    const account = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;

      const current = await tx.metaAccount.findUnique({
        where: { workspaceId_fbUserId: { workspaceId, fbUserId: me.fbUserId } },
        select: { status: true },
      });
      if (!current || !isActiveStatus(current.status)) {
        const activeCount = await tx.metaAccount.count({
          where: {
            workspaceId,
            status: { in: ["CONNECTED", "NEEDS_RECONNECT"] },
          },
        });
        if (activeCount >= MAX_ACTIVE_META_ACCOUNTS) {
          throw new AppError("META_ACCOUNT_LIMIT_REACHED");
        }
      }

      const data = {
        fbUserName: me.name,
        userTokenCiphertext: encryptedUserToken.ciphertext,
        userTokenIv: encryptedUserToken.iv,
        userTokenTag: encryptedUserToken.authTag,
        tokenKeyVersion: encryptedUserToken.keyVersion,
        tokenExpiresAt: token.expiresAt,
        status: "CONNECTED" as const,
        connectedById: state.userId,
        lastCheckedAt: now,
      };
      return tx.metaAccount.upsert({
        where: { workspaceId_fbUserId: { workspaceId, fbUserId: me.fbUserId } },
        update: data,
        create: { workspaceId, fbUserId: me.fbUserId, ...data },
      });
    });

    try {
      await savePageCandidates(workspaceId, account.id, pages);
    } catch {
      // Kandidat hanya cache; T-32 akan mengambil ulang daftar Halaman bila cache hilang.
      console.error(
        JSON.stringify({
          level: "error",
          msg: "meta_oauth_page_candidates_save_failed",
          metaAccountId: account.id,
        }),
      );
    }

    await writeAuditLog({
      workspaceId,
      actorUserId: state.userId,
      action: AUDIT_ACTIONS.META_CONNECTED,
      entityType: "meta_account",
      entityId: account.id,
      metadata: {
        fbUserId: me.fbUserId,
        fbUserName: me.name,
        pagesFound: pages.length,
      },
      ip: clientIp(headers),
    });

    return pagesRedirect(request, `connect=1&account=${encodeURIComponent(account.id)}`);
  } catch (error) {
    if (!(error instanceof AppError) && classifyMetaError(error) === "AUTH") {
      return pagesRedirect(request, "connect=error&reason=auth");
    }
    return pagesRedirect(request, `connect=error&reason=${errorReason(error)}`);
  }
}
