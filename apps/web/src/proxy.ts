import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { buildCspHeader } from "./server/security/csp";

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

function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Optimistic guard: hanya cek keberadaan cookie sesi, tanpa database. */
export function proxy(request: NextRequest): NextResponse {
  const correlationId = resolveCorrelationId(request);
  const nonce = createNonce();
  const isProduction = process.env.NODE_ENV === "production";
  const csp = buildCspHeader({ nonce, isProduction });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-correlation-id", correlationId);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);

  const { pathname, search } = request.nextUrl;
  const hasSessionCookie = Boolean(getSessionCookie(request));

  const finalize = (response: NextResponse): NextResponse => {
    response.headers.set("x-correlation-id", correlationId);
    response.headers.set("content-security-policy", csp);
    return response;
  };

  if (!hasSessionCookie && isProtectedPath(pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/login";
    redirectUrl.search = "";
    redirectUrl.searchParams.set("next", `${pathname}${search}`);
    return finalize(NextResponse.redirect(redirectUrl));
  }

  if (hasSessionCookie && AUTH_ENTRY_PATHS.includes(pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/dashboard";
    redirectUrl.search = "";
    return finalize(NextResponse.redirect(redirectUrl));
  }

  return finalize(NextResponse.next({ request: { headers: requestHeaders } }));
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff|woff2)$).*)",
  ],
};
