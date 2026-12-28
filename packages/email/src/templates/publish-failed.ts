import { escapeHtml, renderLayout, type EmailTemplate } from "./shared";

export interface PublishFailedInput {
  contentTitle: string;
  pageName?: string | null;
  errorMessage?: string | null;
  workspaceName?: string | null;
  url: string;
}

export function publishFailedTemplate(input: PublishFailedInput): EmailTemplate {
  const title = escapeHtml(input.contentTitle || "Konten tanpa judul");
  const page = input.pageName ? ` ke Halaman ${escapeHtml(input.pageName)}` : "";
  const pageText = input.pageName ? ` ke Halaman ${input.pageName}` : "";
  const reason = input.errorMessage?.trim();
  const reasonHtml = reason ? `<p>Alasan: ${escapeHtml(reason)}</p>` : "";
  const reasonText = reason ? `Alasan: ${reason}` : "";
  const workspace = escapeHtml(input.workspaceName || "Workspace");
  const url = escapeHtml(input.url);

  const subject = `Publikasi gagal: ${input.contentTitle || "Konten tanpa judul"}`;
  const html = renderLayout({
    heading: "Publikasi gagal",
    body: `<p>Konten <strong>${title}</strong> di workspace ${workspace} gagal dipublikasikan${page}.</p>${reasonHtml}<p>Buka detail konten untuk memeriksa jadwal dan mencoba lagi.</p><p>Jika tombol tidak berfungsi, salin dan buka URL berikut:<br><a href="${url}">${url}</a></p>`,
    ctaLabel: "Lihat Konten",
    ctaUrl: input.url,
  });
  const text = [
    `Konten "${input.contentTitle || "Konten tanpa judul"}" di workspace ${input.workspaceName || "Workspace"} gagal dipublikasikan${pageText}.`,
    ...(reasonText ? ["", reasonText] : []),
    "",
    "Buka detail konten untuk memeriksa jadwal dan mencoba lagi:",
    input.url,
  ].join("\n");
  return { subject, html, text };
}
