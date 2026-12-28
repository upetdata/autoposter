import { escapeHtml, renderLayout, type EmailTemplate } from "./shared";

export interface ApprovalDecidedInput {
  contentTitle: string;
  decision: "APPROVED" | "REJECTED";
  reviewerName?: string | null;
  note?: string | null;
  workspaceName?: string | null;
  url: string;
}

export function approvalDecidedTemplate(input: ApprovalDecidedInput): EmailTemplate {
  const title = escapeHtml(input.contentTitle || "Konten tanpa judul");
  const reviewer = escapeHtml(input.reviewerName || "Reviewer");
  const approved = input.decision === "APPROVED";
  const decisionLabel = approved ? "disetujui" : "ditolak";
  const note = input.note?.trim();
  const noteHtml = note ? `<p>Catatan reviewer: ${escapeHtml(note)}</p>` : "";
  const noteText = note ? `Catatan reviewer: ${note}` : "";
  const workspace = escapeHtml(input.workspaceName || "Workspace");

  const subject = approved
    ? `Konten disetujui: ${input.contentTitle || "Konten tanpa judul"}`
    : `Konten ditolak: ${input.contentTitle || "Konten tanpa judul"}`;
  const html = renderLayout({
    heading: approved ? "Konten disetujui" : "Konten ditolak",
    body: `<p>Konten <strong>${title}</strong> di workspace ${workspace} ${decisionLabel} oleh ${reviewer}.</p>${noteHtml}<p>${approved ? "Konten sudah dapat dijadwalkan." : "Silakan perbaiki konten lalu ajukan kembali untuk persetujuan."}</p><p>Jika tombol tidak berfungsi, salin dan buka URL berikut:<br><a href="${escapeHtml(input.url)}">${escapeHtml(input.url)}</a></p>`,
    ctaLabel: "Buka Konten",
    ctaUrl: input.url,
  });
  const text = [
    `Konten "${input.contentTitle || "Konten tanpa judul"}" di workspace ${input.workspaceName || "Workspace"} ${decisionLabel} oleh ${input.reviewerName || "Reviewer"}.`,
    ...(noteText ? ["", noteText] : []),
    "",
    approved ? "Konten sudah dapat dijadwalkan." : "Silakan perbaiki konten lalu ajukan kembali untuk persetujuan.",
    "",
    input.url,
  ].join("\n");
  return { subject, html, text };
}
