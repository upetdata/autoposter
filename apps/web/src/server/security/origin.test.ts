import { describe, expect, it } from "vitest";
import { AppError } from "@autoposter/core";
import { assertTrustedOrigin } from "./origin";

function req(headers: Record<string, string>, url = "http://localhost:3000/api/x") {
  return new Request(url, { method: "POST", headers });
}

describe("assertTrustedOrigin T-63", () => {
  it("meloloskan request tanpa Origin (server-to-server/cron)", () => {
    expect(() => assertTrustedOrigin(req({}))).not.toThrow();
  });

  it("meloloskan origin APP_URL dan same-origin", () => {
    expect(() =>
      assertTrustedOrigin(
        req({ origin: "https://app.example.com" }, "https://app.example.com/api/x"),
        { appUrl: "https://app.example.com/" },
      ),
    ).not.toThrow();
    expect(() =>
      assertTrustedOrigin(req({ origin: "http://localhost:3000" }), {
        appUrl: "https://app.example.com",
      }),
    ).not.toThrow();
  });

  it("menolak origin asing dengan 403 FORBIDDEN", () => {
    expect(() =>
      assertTrustedOrigin(
        req({ origin: "https://evil.example" }, "https://app.example.com/api/x"),
        { appUrl: "https://app.example.com" },
      ),
    ).toThrowError(AppError);
    try {
      assertTrustedOrigin(
        req({ origin: "https://evil.example" }, "https://app.example.com/api/x"),
        { appUrl: "https://app.example.com" },
      );
    } catch (error) {
      expect((error as AppError).code).toBe("FORBIDDEN");
      expect((error as AppError).httpStatus).toBe(403);
    }
  });

  it("menolak Sec-Fetch-Site cross-site dan Origin null", () => {
    expect(() =>
      assertTrustedOrigin(
        req(
          { origin: "https://app.example.com", "sec-fetch-site": "cross-site" },
          "https://app.example.com/api/x",
        ),
        { appUrl: "https://app.example.com" },
      ),
    ).toThrowError(AppError);
    expect(() =>
      assertTrustedOrigin(req({ origin: "null" }), { appUrl: "https://app.example.com" }),
    ).toThrowError(AppError);
  });
});
