import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "./proxy";

describe("proxy optimistic auth guard", () => {
  it("mengarahkan pengguna tanpa cookie sesi dari rute dashboard ke /login?next=...", () => {
    const response = proxy(new NextRequest("http://localhost:3000/dashboard?tab=1"));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/dashboard?tab=1");
  });

  it("mengarahkan pengguna dengan cookie sesi dari /login ke /dashboard", () => {
    const request = new NextRequest("http://localhost:3000/login", {
      headers: { cookie: "better-auth.session_token=abc" },
    });
    const response = proxy(request);
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/dashboard");
  });

  it("meloloskan rute terproteksi bila cookie sesi ada", () => {
    const request = new NextRequest("http://localhost:3000/settings", {
      headers: { cookie: "better-auth.session_token=abc" },
    });
    const response = proxy(request);
    expect(response.headers.get("location")).toBeNull();
  });

  it("meneruskan x-correlation-id valid ke request dan mengembalikannya di respons", () => {
    const correlationId = "req_0123456789abcdef0123456789abcdef";
    const request = new NextRequest("http://localhost:3000/settings", {
      headers: {
        cookie: "better-auth.session_token=abc",
        "x-correlation-id": correlationId,
      },
    });
    const response = proxy(request);
    expect(response.headers.get("x-correlation-id")).toBe(correlationId);
    expect(response.headers.get("x-middleware-request-x-correlation-id")).toBe(correlationId);
    const csp = response.headers.get("content-security-policy");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(response.headers.get("x-middleware-request-content-security-policy")).toContain(
      "default-src 'self'",
    );
  });

  it("membuat x-correlation-id baru bila header klien tidak valid dan tetap mengembalikannya", () => {
    const request = new NextRequest("http://localhost:3000/settings", {
      headers: { cookie: "better-auth.session_token=abc" },
    });
    const response = proxy(request);
    const correlationId = response.headers.get("x-correlation-id");
    expect(correlationId).toMatch(/^req_[a-f0-9]{32}$/);
    expect(response.headers.get("x-middleware-request-x-correlation-id")).toBe(correlationId);
  });
});
