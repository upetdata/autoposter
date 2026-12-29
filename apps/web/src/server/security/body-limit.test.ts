import { describe, expect, it } from "vitest";
import { AppError } from "@autoposter/core";
import { MAX_JSON_BODY_BYTES, readJsonBody } from "./body-limit";

async function expectAppError(promise: Promise<unknown>, code: string, status: number) {
  try {
    await promise;
    throw new Error("expected error");
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    expect((error as AppError).httpStatus).toBe(status);
  }
}

describe("readJsonBody T-63", () => {
  it("mem-parsing JSON valid", async () => {
    const request = new Request("http://localhost/api", {
      method: "POST",
      body: JSON.stringify({ ok: true }),
    });
    await expect(readJsonBody(request)).resolves.toEqual({ ok: true });
  });

  it("menolak content-length > 1 MB dengan 413 sebelum membaca body", async () => {
    const request = new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-length": String(MAX_JSON_BODY_BYTES + 1) },
      body: "{}",
    });
    await expectAppError(readJsonBody(request), "PAYLOAD_TOO_LARGE", 413);
  });

  it("menolak body aktual > 1 MB dengan 413", async () => {
    const huge = `{"x":"${"a".repeat(MAX_JSON_BODY_BYTES)}"}`;
    const request = new Request("http://localhost/api", { method: "POST", body: huge });
    await expectAppError(readJsonBody(request), "PAYLOAD_TOO_LARGE", 413);
  });

  it("menolak JSON tidak valid dengan 400", async () => {
    const request = new Request("http://localhost/api", { method: "POST", body: "{" });
    await expectAppError(readJsonBody(request), "VALIDATION_ERROR", 400);
  });

  it("allowEmpty mengembalikan objek kosong", async () => {
    const request = new Request("http://localhost/api", { method: "POST", body: "" });
    await expect(readJsonBody(request, { allowEmpty: true })).resolves.toEqual({});
  });
});
