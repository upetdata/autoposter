import { NextResponse } from "next/server";
import { AppError, MAX_ACTIVE_META_ACCOUNTS } from "@autoposter/core";
import { getPrisma } from "@autoposter/db";
import { buildLoginUrl } from "@autoposter/meta";
import { requireVerifiedEmail, requireWorkspaceMember } from "@/server/auth/guards";
import {
  META_OAUTH_STATE_COOKIE,
  META_OAUTH_STATE_COOKIE_PATH,
  META_OAUTH_STATE_TTL_SECONDS,
  createMetaOAuthState,
} from "@/server/meta/oauth-state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function pagesRedirect(request: Request, query: string): NextResponse {
  return NextResponse.redirect(new URL(`/pages?${query}`, request.url), 302);
}

function errorRedirect(request: Request, error: unknown): NextResponse {
  if (!(error instanceof AppError)) {
    return pagesRedirect(request, "error=oauth_start_failed");
  }
  switch (error.code) {
    case "UNAUTHENTICATED":
      return NextResponse.redirect(new URL("/login?next=%2Fpages", request.url), 302);
    case "EMAIL_NOT_VERIFIED":
      return pagesRedirect(request, "error=email_not_verified");
    case "FORBIDDEN":
      return pagesRedirect(request, "error=forbidden");
    default:
      return pagesRedirect(request, "error=oauth_start_failed");
  }
}

export async function GET(request: Request): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const headers = request.headers;
    const context = await requireWorkspaceMember(["OWNER", "ADMIN"], { headers });
    await requireVerifiedEmail({ headers });

    const requestedWorkspaceId = url.searchParams.get("workspaceId")?.trim() ?? "";
    if (!requestedWorkspaceId || requestedWorkspaceId !== context.activeWorkspaceId) {
      return pagesRedirect(request, "error=invalid_workspace");
    }

    const activeAccounts = await getPrisma().metaAccount.count({
      where: {
        workspaceId: context.activeWorkspaceId,
        status: { in: ["CONNECTED", "NEEDS_RECONNECT"] },
      },
    });
    if (activeAccounts >= MAX_ACTIVE_META_ACCOUNTS) {
      return pagesRedirect(request, "error=meta_account_limit");
    }

    const { state, cookieValue } = createMetaOAuthState({
      workspaceId: context.activeWorkspaceId,
      userId: context.session.user.id,
    });
    const loginUrl = buildLoginUrl({ state: state.nonce });
    const response = NextResponse.redirect(loginUrl, 302);
    response.cookies.set(META_OAUTH_STATE_COOKIE, cookieValue, {
      httpOnly: true,
      sameSite: "lax",
      secure: isProduction(),
      path: META_OAUTH_STATE_COOKIE_PATH,
      maxAge: META_OAUTH_STATE_TTL_SECONDS,
    });
    return response;
  } catch (error) {
    return errorRedirect(request, error);
  }
}
