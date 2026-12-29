import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/content",
  "/calendar",
  "/pages",
  "/approvals",
  "/team",
  "/notifications",
  "/settings",
];

const AUTH_ENTRY_PATHS = ["/login", "/register", "/forgot-password"];
const CORRELATION_ID_PATTERN = /^(req|job)_[a-f0-9]{32}$/;

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function resolveCorrelationId(request: NextRequest): string {
  const incoming = request.headers.get("x-correlation-id");
  if (incoming && CORRELATION_ID_PATTERN.test(incoming)) return incoming;
  return `req_${crypto.randomUUID().replace(/-/g, "")}`;
}

function withCorrelation(response: NextResponse, correlationId: string): NextResponse {
  response.headers.set("x-correlation-id", correlationId);
  return response;
}

/** Optimistic guard: hanya cek keberadaan cookie sesi, tanpa database. */
export function proxy(request: NextRequest): NextResponse {
  const correlationId = resolveCorrelationId(request);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-correlation-id", correlationId);

  const { pathname, search } = request.nextUrl;
  const hasSessionCookie = Boolean(getSessionCookie(request));

  if (!hasSessionCookie && isProtectedPath(pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/login";
    redirectUrl.search = "";
    redirectUrl.searchParams.set("next", `${pathname}${search}`);
    return withCorrelation(NextResponse.redirect(redirectUrl), correlationId);
  }

  if (hasSessionCookie && AUTH_ENTRY_PATHS.includes(pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/dashboard";
    redirectUrl.search = "";
    return withCorrelation(NextResponse.redirect(redirectUrl), correlationId);
  }

  return withCorrelation(
    NextResponse.next({ request: { headers: requestHeaders } }),
    correlationId,
  );
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/content/:path*",
    "/calendar/:path*",
    "/pages/:path*",
    "/approvals/:path*",
    "/team/:path*",
    "/notifications/:path*",
    "/settings/:path*",
    "/login",
    "/register",
    "/forgot-password",
  ],
};
