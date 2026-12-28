import { escapeHtml, renderLayout, type EmailTemplate } from "./shared";

export interface ApprovalRequestedInput {
  contentTitle: string;
  submitterName?: string | null;
  workspaceName?: string | null;
  url: string;
}

export function approvalRequestedTemplate(input: ApprovalRequestedInput): EmailTemplate {
  const title = escapeHtml(input.contentTitle || "Konten tanpa judul");
  const submitter = escapeHtml(input.submitterName || "Anggota workspace");
  const workspace = escapeHtml(input.workspaceName || "Workspace");
  const url = escapeHtml(input.url);
  const subject = `Persetujuan dibutuhkan: ${input.contentTitle || "Konten tanpa judul"}`;
  const html = renderLayout({
    heading: "Permintaan persetujuan konten",
    body: `<p>${submitter} mengajukan konten <strong>${title}</strong> di workspace ${workspace} untuk disetujui.</p><p>Buka halaman persetujuan untuk meninjau konten dan memberikan keputusan.</p><p>Jika tombol tidak berfungsi, salin dan buka URL berikut:<br><a href="${url}">${url}</a></p>`,
    ctaLabel: "Tinjau Konten",
    ctaUrl: input.url,
  });
  const text = [
    `${input.submitterName || "Anggota workspace"} mengajukan konten "${input.contentTitle || "Konten tanpa judul"}" di workspace ${input.workspaceName || "Workspace"} untuk disetujui.`,
    "",
    "Buka halaman persetujuan:",
    input.url,
  ].join("\n");
  return { subject, html, text };
}
