import { escapeHtml, renderLayout, type EmailTemplate } from "./shared";

export interface NeedsReconnectInput {
  workspaceName?: string | null;
  pageName?: string | null;
  accountName?: string | null;
  url: string;
}

export function needsReconnectTemplate(input: NeedsReconnectInput): EmailTemplate {
  const workspace = escapeHtml(input.workspaceName || "Workspace");
  const targetName = input.pageName || input.accountName;
  const target = input.pageName
    ? `Halaman ${escapeHtml(input.pageName)}`
    : input.accountName
      ? `akun Meta ${escapeHtml(input.accountName)}`
      : "Halaman atau akun Meta";
  const targetText = input.pageName
    ? `Halaman ${input.pageName}`
    : input.accountName
      ? `akun Meta ${input.accountName}`
      : "Halaman atau akun Meta";
  const url = escapeHtml(input.url);

  const subject = targetName
    ? `Perlu hubungkan ulang: ${targetName}`
    : "Perlu hubungkan ulang akun Facebook";
  const html = renderLayout({
    heading: "Koneksi Facebook perlu dihubungkan ulang",
    body: `<p>${target} di workspace ${workspace} membutuhkan tindakan. Token atau izin aksesnya tidak lagi valid sehingga jadwal yang belum terbit ditahan.</p><p>Hubungkan ulang Halaman agar jadwal dapat dilanjutkan sebelum batas toleransi 60 menit berakhir.</p><p>Jika tombol tidak berfungsi, salin dan buka URL berikut:<br><a href="${url}">${url}</a></p>`,
    ctaLabel: "Hubungkan Ulang",
    ctaUrl: input.url,
  });
  const text = [
    `${targetText} di workspace ${input.workspaceName || "Workspace"} membutuhkan tindakan. Token atau izin aksesnya tidak lagi valid sehingga jadwal yang belum terbit ditahan.`,
    "",
    "Hubungkan ulang Halaman agar jadwal dapat dilanjutkan sebelum batas toleransi 60 menit berakhir:",
    input.url,
  ].join("\n");
  return { subject, html, text };
}
