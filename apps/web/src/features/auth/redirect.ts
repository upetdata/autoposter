/** Hanya izinkan path internal relatif (cegah open redirect). */
export function safeRedirectPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next) return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("://")) return fallback;
  if (next.startsWith("/api/")) return fallback;
  return next;
}
