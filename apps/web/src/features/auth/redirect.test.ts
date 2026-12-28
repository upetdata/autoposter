import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "./redirect";

describe("safeRedirectPath", () => {
  it("menerima path internal relatif", () => {
    expect(safeRedirectPath("/settings?tab=akun")).toBe("/settings?tab=akun");
  });

  it("menolak URL eksternal, protocol-relative, dan /api", () => {
    expect(safeRedirectPath("https://evil.example")).toBe("/dashboard");
    expect(safeRedirectPath("//evil.example")).toBe("/dashboard");
    expect(safeRedirectPath("/api/auth/sign-out")).toBe("/dashboard");
    expect(safeRedirectPath(null)).toBe("/dashboard");
  });
});
