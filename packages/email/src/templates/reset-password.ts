import { escapeHtml, renderLayout, type EmailTemplate } from "./shared";

export interface ResetPasswordInput {
  name: string;
  url: string;
}

export function resetPasswordTemplate(input: ResetPasswordInput): EmailTemplate {
  const name = escapeHtml(input.name || "Pengguna");
  const url = escapeHtml(input.url);
  const subject = "Reset password AutoPoster FB";
  const html = renderLayout({
    heading: "Reset password",
    body: `<p>Halo ${name},</p><p>Kami menerima permintaan untuk mereset password akun kamu. Tautan ini berlaku selama 30 menit dan hanya bisa dipakai sekali.</p><p>Jika tombol tidak berfungsi, salin dan buka URL berikut:<br><a href="${url}">${url}</a></p><p>Abaikan email ini jika kamu tidak meminta reset password.</p>`,
    ctaLabel: "Atur Password Baru",
    ctaUrl: input.url,
  });
  const text = [
    `Halo ${input.name || "Pengguna"},`,
    "",
    "Buka tautan berikut untuk mereset password (berlaku 30 menit, sekali pakai):",
    input.url,
    "",
    "Abaikan email ini jika kamu tidak meminta reset password.",
  ].join("\n");
  return { subject, html, text };
}
