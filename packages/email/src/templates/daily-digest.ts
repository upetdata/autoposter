import { escapeHtml, renderLayout, type EmailTemplate } from "./shared";

export interface DailyDigestInput {
  userName: string;
  workspaceName: string;
  localDate: string;
  publishedCount: number;
  failedCount: number;
  upcomingSchedules: number;
  pendingApprovals: number;
  needsReconnectPages: number;
  url: string;
}

export function dailyDigestTemplate(input: DailyDigestInput): EmailTemplate {
  const userName = escapeHtml(input.userName || "Tim");
  const workspace = escapeHtml(input.workspaceName || "Workspace");
  const url = escapeHtml(input.url);

  const subject = `Ringkasan harian ${input.workspaceName || "Workspace"} - ${input.localDate}`;
  const rows: Array<[string, string, string]> = [
    ["Konten terbit (24 jam)", String(input.publishedCount), `${input.publishedCount} konten terbit dalam 24 jam terakhir.`],
    ["Konten gagal (24 jam)", String(input.failedCount), `${input.failedCount} konten gagal dalam 24 jam terakhir.`],
    ["Jadwal 24 jam ke depan", String(input.upcomingSchedules), `${input.upcomingSchedules} jadwal dalam 24 jam ke depan.`],
    ["Approval tertunda", String(input.pendingApprovals), `${input.pendingApprovals} approval menunggu persetujuan.`],
    ["Halaman perlu reconnect", String(input.needsReconnectPages), `${input.needsReconnectPages} Halaman perlu dihubungkan ulang.`],
  ];

  const listHtml = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:6px 0;color:#334155">${escapeHtml(label)}</td><td style="padding:6px 0;text-align:right;font-weight:600">${escapeHtml(value)}</td></tr>`,
    )
    .join("");

  const html = renderLayout({
    heading: "Ringkasan harian AutoPoster",
    body: `<p>Halo ${userName}, berikut ringkasan workspace ${workspace} untuk ${escapeHtml(input.localDate)}.</p><table style="width:100%;border-collapse:collapse">${listHtml}</table><p>Jika tombol tidak berfungsi, salin dan buka URL berikut:<br><a href="${url}">${url}</a></p>`,
    ctaLabel: "Buka Dashboard",
    ctaUrl: input.url,
  });

  const text = [
    `Halo ${input.userName || "Tim"}, berikut ringkasan workspace ${input.workspaceName || "Workspace"} untuk ${input.localDate}.`,
    "",
    ...rows.map(([, , line]) => `- ${line}`),
    "",
    "Buka dashboard:",
    input.url,
  ].join("\n");

  return { subject, html, text };
}
