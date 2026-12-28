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
});
