import { AppError } from "@autoposter/core";

export interface TrustedOriginOptions {
  appUrl?: string;
}

function forbidden(): AppError {
  return new AppError("FORBIDDEN", {
    httpStatus: 403,
    message: "Origin permintaan tidak diizinkan.",
  });
}

/**
 * Tolak request lintas origin untuk Route Handler yang mengubah state.
 * Request tanpa header Origin (mis. server-to-server/cron) diloloskan selama
 * bukan cross-site menurut Sec-Fetch-Site.
 */
export function assertTrustedOrigin(
  request: Request,
  options: TrustedOriginOptions = {},
): void {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite.toLowerCase() === "cross-site") {
    throw forbidden();
  }

  const originHeader = request.headers.get("origin");
  if (originHeader === null) return;
  if (originHeader.trim() === "" || originHeader.toLowerCase() === "null") {
    throw forbidden();
  }

  let origin: string;
  try {
    origin = new URL(originHeader).origin;
  } catch {
    throw forbidden();
  }

  const trusted = new Set<string>();
  const appUrl = options.appUrl ?? process.env.APP_URL;
  if (appUrl) {
    try {
      trusted.add(new URL(appUrl).origin);
    } catch {
      // APP_URL tidak valid: tetap gunakan origin request sebagai fallback.
    }
  }
  try {
    trusted.add(new URL(request.url).origin);
  } catch {
    // request.url relatif/rusak: jangan tambahkan apa pun.
  }

  if (!trusted.has(origin)) throw forbidden();
}
