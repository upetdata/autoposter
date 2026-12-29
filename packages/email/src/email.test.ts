import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMock = vi.fn();

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

vi.mock("@autoposter/config", () => ({
  getEnv: () => ({
    RESEND_API_KEY: "re_test_key",
    EMAIL_FROM: "AutoPoster <no-reply@example.com>",
  }),
}));

const {
  dailyDigestTemplate,
  passwordChangedTemplate,
  resetPasswordTemplate,
  sendEmail,
  verifyEmailTemplate,
} = await import("./index");

describe("sendEmail", () => {
  beforeEach(() => {
    sendMock.mockReset();
    sendMock.mockResolvedValue({ data: { id: "email_123" }, error: null });
  });

  it("meneruskan idempotencyKey ke Resend", async () => {
    const result = await sendEmail({
      to: "user@example.com",
      subject: "Halo",
      html: "<p>Halo</p>",
      text: "Halo",
      idempotencyKey: "verify-email/user-1/token-abc",
    });

    expect(result).toEqual({ id: "email_123" });
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "AutoPoster <no-reply@example.com>",
        to: "user@example.com",
        subject: "Halo",
      }),
      { idempotencyKey: "verify-email/user-1/token-abc" },
    );
  });

  it("menolak idempotencyKey yang tidak berformat <event-type>/<entity-id>", async () => {
    await expect(
      sendEmail({
        to: "user@example.com",
        subject: "Halo",
        html: "<p>Halo</p>",
        text: "Halo",
        idempotencyKey: "tanpa-slash",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("melempar UPSTREAM_ERROR saat Resend mengembalikan error", async () => {
    sendMock.mockResolvedValue({ data: null, error: { message: "boom" } });
    await expect(
      sendEmail({ to: "user@example.com", subject: "Halo", html: "<p>x</p>", text: "x" }),
    ).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });
  });
});

describe("template email", () => {
  it("semua template punya versi teks biasa dan meng-escape nama", () => {
    const verify = verifyEmailTemplate({
      name: "<script>alert(1)</script>",
      url: "https://app.example.com/api/auth/verify-email?token=abc",
    });
    expect(verify.text).toContain("https://app.example.com/api/auth/verify-email?token=abc");
    expect(verify.html).not.toContain("<script>");
    expect(verify.html).toContain("&lt;script&gt;");

    const reset = resetPasswordTemplate({
      name: "Budi",
      url: "https://app.example.com/reset-password?token=abc",
    });
    expect(reset.text).toContain("30 menit");
    expect(reset.text).toContain("https://app.example.com/reset-password?token=abc");

    const changed = passwordChangedTemplate({ name: "Budi" });
    expect(changed.text.length).toBeGreaterThan(20);
    expect(changed.subject.toLowerCase()).toContain("password");

    const digest = dailyDigestTemplate({
      userName: "Budi",
      workspaceName: "Toko <Budi>",
      localDate: "2026-12-29",
      publishedCount: 2,
      failedCount: 1,
      upcomingSchedules: 3,
      pendingApprovals: 4,
      needsReconnectPages: 5,
      url: "https://app.example.com/dashboard",
    });
    expect(digest.text).toContain("2 konten terbit");
    expect(digest.text).toContain("5 Halaman perlu");
    expect(digest.html).not.toContain("<Budi>");
    expect(digest.html).toContain("&lt;Budi&gt;");
  });
});
