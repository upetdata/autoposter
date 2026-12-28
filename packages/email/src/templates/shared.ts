export interface EmailTemplate {
  subject: string;
  html: string;
  text: string;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderLayout(options: {
  heading: string;
  body: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footer?: string;
}): string {
  const cta =
    options.ctaLabel && options.ctaUrl
      ? `<p style="margin:24px 0"><a href="${escapeHtml(options.ctaUrl)}" style="display:inline-block;padding:12px 20px;border-radius:6px;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:600">${escapeHtml(options.ctaLabel)}</a></p>`
      : "";
  return `<!doctype html>
<html lang="id">
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:32px">
      <h1 style="margin:0 0 16px;font-size:20px">${escapeHtml(options.heading)}</h1>
      <div style="font-size:14px;line-height:1.6">${options.body}</div>
      ${cta}
      <p style="margin:24px 0 0;font-size:12px;color:#64748b">${escapeHtml(
        options.footer ?? "AutoPoster FB — autoposter Halaman Facebook untuk UMKM.",
      )}</p>
    </div>
  </body>
</html>`;
}
