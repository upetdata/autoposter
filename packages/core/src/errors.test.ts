import { describe, expect, it, vi } from "vitest";
import { AppError, ERROR_DEFINITIONS, isAppError } from "./errors";
import { actionError, actionOk, toErrorResponse } from "./response";
import { createCorrelationId, createJobCorrelationId, createRequestCorrelationId, isCorrelationId, resolveCorrelationId } from "./correlation";

describe("AppError", () => {
  it("memakai status & pesan default dari registry", () => {
    const err = new AppError("SCHEDULE_TOO_SOON");
    expect(err.httpStatus).toBe(422);
    expect(err.message).toBe(ERROR_DEFINITIONS.SCHEDULE_TOO_SOON.message);
    expect(err.code).toBe("SCHEDULE_TOO_SOON");
  });

  it("mendukung override pesan, details, dan status", () => {
    const err = new AppError("RATE_LIMITED", {
      details: { retryAfterSeconds: 30 },
      httpStatus: 429,
    });
    expect(err.details).toEqual({ retryAfterSeconds: 30 });
    expect(err.httpStatus).toBe(429);
    expect(err.message).toBe(ERROR_DEFINITIONS.RATE_LIMITED.message);
  });

  it("setiap kode memiliki status HTTP valid dan pesan", () => {
    for (const [code, def] of Object.entries(ERROR_DEFINITIONS)) {
      const err = new AppError(code as AppError["code"]);
      expect(def.httpStatus).toBeGreaterThanOrEqual(400);
      expect(def.httpStatus).toBeLessThan(600);
      expect(err.message.length).toBeGreaterThan(0);
      expect(isAppError(err)).toBe(true);
    }
  });
});

describe("toErrorResponse", () => {
  it("AppError menghasilkan status & body standar", () => {
    const result = toErrorResponse(new AppError("PAGE_NEEDS_RECONNECT"), "req_abc");
    expect(result).toEqual({
      status: 409,
      body: {
        error: {
          code: "PAGE_NEEDS_RECONNECT",
          message: ERROR_DEFINITIONS.PAGE_NEEDS_RECONNECT.message,
          correlationId: "req_abc",
        },
      },
    });
  });

  it("menyertakan details bila ada", () => {
    const result = toErrorResponse(
      new AppError("RATE_LIMITED", { details: { retryAfterSeconds: 15 } }),
      "req_abc",
    );
    expect(result.body.error.details).toEqual({ retryAfterSeconds: 15 });
  });

  it("error tak dikenal menjadi 500 generik dan detail hanya dikirim ke logger", () => {
    const log = vi.fn();
    const secretError = new Error("koneksi database gagal: password=rahasia");
    const result = toErrorResponse(secretError, "req_xyz", log);
    expect(result.status).toBe(500);
    expect(result.body.error.code).toBe("INTERNAL_ERROR");
    expect(result.body.error.message).toBe(ERROR_DEFINITIONS.INTERNAL_ERROR.message);
    expect(result.body.error.correlationId).toBe("req_xyz");
    expect(JSON.stringify(result.body)).not.toContain("rahasia");
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]?.[0]).toMatchObject({ correlationId: "req_xyz", error: secretError });
  });

  it("tidak menganggap objek mirip AppError sebagai AppError", () => {
    const result = toErrorResponse({ code: "RATE_LIMITED", message: "x" }, "req_1", vi.fn());
    expect(result.status).toBe(500);
    expect(result.body.error.code).toBe("INTERNAL_ERROR");
  });
});

describe("ActionResult", () => {
  it("actionOk & actionError membentuk union standar", () => {
    expect(actionOk({ id: 1 })).toEqual({ ok: true, data: { id: 1 } });
    expect(actionError(new AppError("NO_ELIGIBLE_APPROVER"), "req_1")).toEqual({
      ok: false,
      error: {
        code: "NO_ELIGIBLE_APPROVER",
        message: ERROR_DEFINITIONS.NO_ELIGIBLE_APPROVER.message,
        correlationId: "req_1",
      },
    });
  });

  it("actionError tak dikenal tidak membocorkan detail", () => {
    const log = vi.fn();
    const result = actionError(new Error("token=secret"), "req_2", log);
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(log).toHaveBeenCalledOnce();
  });
});

describe("correlationId", () => {
  it("membuat prefix req_ dan job_", () => {
    expect(createRequestCorrelationId()).toMatch(/^req_[a-f0-9]{32}$/);
    expect(createJobCorrelationId()).toMatch(/^job_[a-f0-9]{32}$/);
    expect(isCorrelationId(createCorrelationId("req"))).toBe(true);
    expect(isCorrelationId("req_invalid")).toBe(false);
  });

  it("resolveCorrelationId mempertahankan nilai valid dan mengganti yang tidak valid", () => {
    const valid = createRequestCorrelationId();
    expect(resolveCorrelationId(valid)).toBe(valid);
    expect(isCorrelationId(resolveCorrelationId("x"))).toBe(true);
  });
});
