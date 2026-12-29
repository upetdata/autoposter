import { MAX_AUTO_RETRIES, RETRY_BACKOFF_MINUTES } from "@autoposter/core";

export function canAutoRetry(autoRetryCount: number): boolean {
  return autoRetryCount < MAX_AUTO_RETRIES;
}

/**
 * Delay retry ke-n (1..3) memakai backoff 1, 5, 15 menit; Retry-After Meta dipakai
 * bila lebih lama dari backoff bawaan.
 */
export function computeRetryDelayMs(retryNumber: number, retryAfterSeconds?: number): number {
  const index = Math.min(Math.max(retryNumber, 1), RETRY_BACKOFF_MINUTES.length) - 1;
  const backoffMs = RETRY_BACKOFF_MINUTES[index]! * 60_000;
  const retryAfterMs =
    retryAfterSeconds !== undefined && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : 0;
  return Math.max(backoffMs, retryAfterMs);
}

/** Heuristik error token level akun (bukan sekadar token Halaman). */
export function isUserTokenAuthError(error: { code?: number; message: string }): boolean {
  if (error.code === 102) return true;
  return /user\s+(access\s+)?token/i.test(error.message);
}
