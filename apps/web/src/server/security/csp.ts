const SENTRY_CONNECT = [
  "https://*.sentry.io",
  "https://*.ingest.sentry.io",
  "https://*.ingest.us.sentry.io",
];

export interface CspOptions {
  nonce?: string;
  isProduction?: boolean;
  r2Endpoint?: string;
}

function resolveR2Origin(r2Endpoint?: string): string {
  if (r2Endpoint) {
    try {
      return new URL(r2Endpoint).origin;
    } catch {
      // jatuh ke wildcard R2
    }
  }
  return "https://*.r2.cloudflarestorage.com";
}

export function buildCspHeader(options: CspOptions = {}): string {
  const isProduction = options.isProduction ?? process.env.NODE_ENV === "production";
  const nonce = options.nonce;
  const r2Origin = resolveR2Origin(options.r2Endpoint ?? process.env.R2_ENDPOINT);

  const scriptSrc = isProduction
    ? `script-src 'self'${nonce ? ` 'nonce-${nonce}'` : ""} 'strict-dynamic'`
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";

  const connectSrc = [
    "'self'",
    r2Origin,
    ...SENTRY_CONNECT,
    ...(isProduction ? [] : ["ws:", "wss:", "http://localhost:*", "http://127.0.0.1:*"]),
  ].join(" ");

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "media-src 'self' blob: data:",
    `connect-src ${connectSrc}`,
    "worker-src 'self' blob:",
  ].join("; ");
}
