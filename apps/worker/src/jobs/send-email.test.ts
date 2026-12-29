import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnrecoverableError } from "bullmq";
import { workerLogger } from "../telemetry";
import { maskEmail, runSendEmail } from "./send-email";

interface EmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey?: string;
}

const emailState = vi.hoisted(() => ({
  error: null as unknown,
  lastInput: null as EmailInput | null,
}));

vi.mock("@autoposter/email", () => ({
  sendEmail: async (input: EmailInput) => {
    emailState.lastInput = input;
    if (emailState.error) throw emailState.error;
    return { id: "resend-123" };
  },
}));

describe("send-email worker job", () => {
  beforeEach(() => {
    emailState.error = null;
    emailState.lastInput = null;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("menolak payload tidak valid dengan UnrecoverableError", async () => {
    await expect(runSendEmail({ to: "invalid" })).rejects.toThrow(UnrecoverableError);
  });

  it("mengirim email sukses, meneruskan idempotencyKey, dan logs ter-masking", async () => {
    const logs: unknown[][] = [];
    const infoSpy = vi
      .spyOn(workerLogger, "info")
      .mockImplementation((...args: unknown[]) => {
        logs.push(args);
        return undefined as never;
      });
    try {
      await runSendEmail({
        to: "user.test@example.com",
        subject: "Test Subject",
        html: "<p>Hello</p>",
        idempotencyKey: "daily-digest/ws/usr/2026-12-29",
      });
    } finally {
      infoSpy.mockRestore();
    }
    expect(emailState.lastInput?.to).toBe("user.test@example.com");
    expect(emailState.lastInput?.idempotencyKey).toBe("daily-digest/ws/usr/2026-12-29");
    expect(emailState.lastInput?.text).toBe("Hello");
    expect(JSON.stringify(logs)).not.toContain("user.test@example.com");
    expect(JSON.stringify(logs)).toContain("us***@example.com");
    expect(maskEmail("user.test@example.com")).toBe("us***@example.com");
  });

  it("melempar UnrecoverableError untuk error 4xx permanen", async () => {
    emailState.error = Object.assign(new Error("bad request"), { statusCode: 422 });
    await expect(
      runSendEmail({ to: "user@example.com", subject: "Fail", html: "Fail" }),
    ).rejects.toThrow(UnrecoverableError);
  });

  it("melempar error biasa (retry) untuk 429 dan 5xx", async () => {
    emailState.error = Object.assign(new Error("rate limited"), { statusCode: 429 });
    await expect(
      runSendEmail({ to: "user@example.com", subject: "Retry", html: "Retry" }),
    ).rejects.not.toThrow(UnrecoverableError);

    emailState.error = Object.assign(new Error("server"), { statusCode: 503 });
    await expect(
      runSendEmail({ to: "user@example.com", subject: "Retry", html: "Retry" }),
    ).rejects.not.toThrow(UnrecoverableError);
  });

  it("error validasi idempotencyKey dianggap permanen", async () => {
    emailState.error = Object.assign(new Error("invalid key"), { code: "VALIDATION_ERROR" });
    await expect(
      runSendEmail({ to: "user@example.com", subject: "Fail", html: "Fail" }),
    ).rejects.toThrow(UnrecoverableError);
  });
});
