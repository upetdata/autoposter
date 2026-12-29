import { describe, expect, it } from "vitest";
import { buildCspHeader } from "./csp";
import { buildSecurityHeaders } from "./headers";
import nextConfig from "../../../next.config";

function directive(header: string, name: string): string {
  return (
    header
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name} `)) ?? ""
  );
}

describe("security headers & CSP T-63", () => {
  it("CSP production ketat: ada nonce, tanpa unsafe-inline/unsafe-eval di script-src", () => {
    const csp = buildCspHeader({
      isProduction: true,
      nonce: "abc123",
      r2Endpoint: "https://acc.r2.cloudflarestorage.com",
    });
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    const script = directive(csp, "script-src");
    expect(script).toContain("'nonce-abc123'");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("unsafe-inline");
    expect(script).not.toContain("unsafe-eval");
    const connect = directive(csp, "connect-src");
    expect(connect).toContain("https://acc.r2.cloudflarestorage.com");
    expect(connect).toContain("https://*.sentry.io");
  });

  it("CSP development mengizinkan HMR", () => {
    const csp = buildCspHeader({ isProduction: false, nonce: "abc123" });
    const script = directive(csp, "script-src");
    expect(script).toContain("'unsafe-eval'");
    const connect = directive(csp, "connect-src");
    expect(connect).toContain("ws:");
    expect(connect).toContain("https://*.r2.cloudflarestorage.com");
  });

  it("next.config: header keamanan dasar, poweredByHeader false, allowedOrigins", async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    expect(Array.isArray(nextConfig.experimental?.serverActions?.allowedOrigins)).toBe(true);
    const rules = await nextConfig.headers!();
    const headers = rules[0]?.headers ?? [];
    const map = Object.fromEntries(headers.map((h) => [h.key, h.value]));
    expect(map["X-Content-Type-Options"]).toBe("nosniff");
    expect(map["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(map["X-Frame-Options"]).toBe("DENY");
    expect(map["Permissions-Policy"]).toContain("camera=()");
    expect(map["Strict-Transport-Security"]).toBeUndefined();
  });

  it("HSTS hanya aktif di production", () => {
    const prod = Object.fromEntries(
      buildSecurityHeaders(true).map((header) => [header.key, header.value]),
    );
    expect(prod["Strict-Transport-Security"]).toBe(
      "max-age=31536000; includeSubDomains; preload",
    );
    const dev = Object.fromEntries(
      buildSecurityHeaders(false).map((header) => [header.key, header.value]),
    );
    expect(dev["Strict-Transport-Security"]).toBeUndefined();
  });
});
