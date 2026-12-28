import { escapeHtml, renderLayout, type EmailTemplate } from "./shared";

export interface VerifyEmailInput {
  name: string;
  url: string;
}

export function verifyEmailTemplate(input: VerifyEmailInput): EmailTemplate {
  const name = escapeHtml(input.name || "Pengguna");
  const url = escapeHtml(input.url);
  const subject = "Verifikasi email AutoPoster FB";
  const html = renderLayout({
    heading: "Verifikasi email kamu",
    body: `<p>Halo ${name},</p><p>Klik tombol di bawah untuk memverifikasi alamat email kamu. Tautan ini berlaku selama 1 jam.</p><p>Jika tombol tidak berfungsi, salin dan buka URL berikut:<br><a href="${url}">${url}</a></p>`,
    ctaLabel: "Verifikasi Email",
    ctaUrl: input.url,
  });
  const text = [
    `Halo ${input.name || "Pengguna"},`,
    "",
    "Buka tautan berikut untuk memverifikasi email kamu (berlaku 1 jam):",
    input.url,
    "",
    "Abaikan email ini jika kamu tidak merasa mendaftar di AutoPoster FB.",
  ].join("\n");
  return { subject, html, text };
}
