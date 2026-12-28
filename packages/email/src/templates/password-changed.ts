import { escapeHtml, renderLayout, type EmailTemplate } from "./shared";

export interface PasswordChangedInput {
  name: string;
}

export function passwordChangedTemplate(input: PasswordChangedInput): EmailTemplate {
  const name = escapeHtml(input.name || "Pengguna");
  const subject = "Password AutoPoster FB berhasil diubah";
  const html = renderLayout({
    heading: "Password berhasil diubah",
    body: `<p>Halo ${name},</p><p>Password akun kamu baru saja diubah. Semua sesi lain di perangkat lain sudah dicabut.</p><p>Jika ini bukan kamu, segera reset password dan hubungi admin.</p>`,
  });
  const text = [
    `Halo ${input.name || "Pengguna"},`,
    "",
    "Password akun kamu baru saja diubah. Semua sesi lain di perangkat lain sudah dicabut.",
    "",
    "Jika ini bukan kamu, segera reset password dan hubungi admin.",
  ].join("\n");
  return { subject, html, text };
}
