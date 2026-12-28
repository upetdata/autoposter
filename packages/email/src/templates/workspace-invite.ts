import { escapeHtml, renderLayout, type EmailTemplate } from "./shared";

export interface WorkspaceInviteInput {
  workspaceName: string;
  inviterName?: string | null;
  role: string;
  url: string;
  expiresAt?: Date | string | null;
}

function formatExpiry(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

export function workspaceInviteTemplate(input: WorkspaceInviteInput): EmailTemplate {
  const workspace = escapeHtml(input.workspaceName || "Workspace");
  const inviter = escapeHtml(input.inviterName || "Admin workspace");
  const role = escapeHtml(input.role);
  const url = escapeHtml(input.url);
  const expiry = formatExpiry(input.expiresAt);
  const expiryHtml = expiry ? ` Tautan berlaku hingga ${escapeHtml(expiry)}.` : " Tautan berlaku selama 7 hari.";
  const expiryText = expiry ? ` Tautan berlaku hingga ${expiry}.` : " Tautan berlaku selama 7 hari.";

  const subject = `Undangan bergabung ke ${input.workspaceName || "Workspace"} di AutoPoster FB`;
  const html = renderLayout({
    heading: "Undangan bergabung ke workspace",
    body: `<p>Halo,</p><p>${inviter} mengundang kamu bergabung ke workspace <strong>${workspace}</strong> dengan peran <strong>${role}</strong>.${expiryHtml}</p><p>Jika tombol tidak berfungsi, salin dan buka URL berikut:<br><a href="${url}">${url}</a></p>`,
    ctaLabel: "Terima Undangan",
    ctaUrl: input.url,
  });
  const text = [
    "Halo,",
    "",
    `${input.inviterName || "Admin workspace"} mengundang kamu bergabung ke workspace ${input.workspaceName || "Workspace"} dengan peran ${input.role}.${expiryText}`,
    "",
    "Buka tautan berikut untuk menerima undangan:",
    input.url,
    "",
    "Abaikan email ini jika kamu tidak merasa diundang.",
  ].join("\n");
  return { subject, html, text };
}
