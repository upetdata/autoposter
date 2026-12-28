import { escapeHtml, renderLayout, type EmailTemplate } from "./shared";

export interface ProfileReminderInput {
  contentTitle: string;
  caption?: string | null;
  phase?: "FIRST" | "SECOND";
  url: string;
}

export function profileReminderTemplate(input: ProfileReminderInput): EmailTemplate {
  const second = input.phase === "SECOND";
  const title = escapeHtml(input.contentTitle || "Konten tanpa judul");
  const caption = input.caption?.trim();
  const captionHtml = caption
    ? `<p><strong>Caption:</strong></p><p>${escapeHtml(caption)}</p>`
    : "";
  const captionText = caption ? ["", "Caption:", caption] : [];
  const url = escapeHtml(input.url);

  const subject = second
    ? `Pengingat ulang: posting "${input.contentTitle || "Konten tanpa judul"}" ke profil pribadi`
    : `Pengingat: posting "${input.contentTitle || "Konten tanpa judul"}" ke profil pribadi`;
  const html = renderLayout({
    heading: second ? "Pengingat ulang posting profil" : "Waktunya posting ke profil pribadi",
    body: `<p>Konten <strong>${title}</strong> siap diposting manual ke profil Facebook pribadi kamu. AutoPoster FB tidak mempublikasikan ke profil pribadi secara otomatis.</p>${captionHtml}<p>Buka konten untuk menyalin caption dan mengunduh media, lalu tandai sudah diposting.</p><p>Jika tombol tidak berfungsi, salin dan buka URL berikut:<br><a href="${url}">${url}</a></p>`,
    ctaLabel: "Buka Konten",
    ctaUrl: input.url,
  });
  const text = [
    `Konten "${input.contentTitle || "Konten tanpa judul"}" siap diposting manual ke profil Facebook pribadi kamu. AutoPoster FB tidak mempublikasikan ke profil pribadi secara otomatis.`,
    ...captionText,
    "",
    "Buka konten untuk menyalin caption dan mengunduh media, lalu tandai sudah diposting:",
    input.url,
  ].join("\n");
  return { subject, html, text };
}
