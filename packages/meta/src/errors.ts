import type { MetaErrorCategory, MetaGraphErrorDetail } from "./types";

const AUTH_CODES = new Set([10, 102, 190, 200]);
const RATE_LIMIT_CODES = new Set([
  4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80007, 80008, 80009, 80010,
  80011, 80012, 80013, 80014,
]);

export interface MetaApiErrorOptions {
  httpStatus?: number | null;
  code?: number;
  subcode?: number;
  type?: string;
  fbtraceId?: string;
  retryAfterSeconds?: number;
  requestSent: boolean;
  cause?: unknown;
}

/**
 * Error dari Graph API atau kegagalan jaringan saat memanggil Meta.
 * Sengaja tidak menyimpan URL, header, token, maupun app secret.
 */
export class MetaApiError extends Error {
  readonly httpStatus: number | null;
  readonly code?: number;
  readonly subcode?: number;
  readonly type?: string;
  readonly fbtraceId?: string;
  readonly retryAfterSeconds?: number;
  /** true bila request mungkin sudah diterima Meta (penting untuk kategori UNCERTAIN). */
  readonly requestSent: boolean;

  constructor(message: string, options: MetaApiErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "MetaApiError";
    this.httpStatus = options.httpStatus ?? null;
    this.code = options.code;
    this.subcode = options.subcode;
    this.type = options.type;
    this.fbtraceId = options.fbtraceId;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.requestSent = options.requestSent;
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      message: this.message,
      httpStatus: this.httpStatus,
      code: this.code,
      subcode: this.subcode,
      type: this.type,
      fbtraceId: this.fbtraceId,
      retryAfterSeconds: this.retryAfterSeconds,
      requestSent: this.requestSent,
    };
  }
}

export function createMetaApiError(
  message: string,
  detail: Partial<MetaGraphErrorDetail> | undefined,
  extras: Pick<MetaApiErrorOptions, "httpStatus" | "retryAfterSeconds" | "requestSent" | "cause">,
): MetaApiError {
  return new MetaApiError(message, {
    ...extras,
    code: typeof detail?.code === "number" ? detail.code : undefined,
    subcode: typeof detail?.error_subcode === "number" ? detail.error_subcode : undefined,
    type: typeof detail?.type === "string" ? detail.type : undefined,
    fbtraceId: typeof detail?.fbtrace_id === "string" ? detail.fbtrace_id : undefined,
  });
}

/** Parse header Retry-After: detik bulat atau HTTP-date menjadi jumlah detik. */
export function parseRetryAfter(
  value: string | null | undefined,
  nowMs: number = Date.now(),
): number | undefined {
  if (value === null || value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const timestamp = Date.parse(trimmed);
  if (Number.isNaN(timestamp)) return undefined;
  return Math.max(0, Math.ceil((timestamp - nowMs) / 1000));
}

/**
 * Klasifikasi error Meta menjadi AUTH, RETRYABLE, PERMANENT, atau UNCERTAIN.
 * - AUTH: token kedaluwarsa/dicabut atau izin aplikasi dicabut (code 190/10/200/102, HTTP 401).
 * - RETRYABLE: HTTP 429/5xx, rate limit Meta, atau error jaringan sebelum request terkirim.
 * - PERMANENT: error validasi/kebijakan/Halaman nonaktif (HTTP 4xx lain).
 * - UNCERTAIN: timeout/putus setelah request terkirim; jangan retry otomatis.
 */
export function classifyMetaError(error: unknown): MetaErrorCategory {
  if (!(error instanceof MetaApiError)) {
    return "RETRYABLE";
  }

  if (error.code !== undefined && AUTH_CODES.has(error.code)) return "AUTH";
  if (error.httpStatus === 401) return "AUTH";

  if (error.code !== undefined && RATE_LIMIT_CODES.has(error.code)) return "RETRYABLE";
  if (error.httpStatus === 429) return "RETRYABLE";
  if (error.httpStatus !== null && error.httpStatus >= 500) return "RETRYABLE";

  if (!error.requestSent) return "RETRYABLE";

  if (error.httpStatus === null) return "UNCERTAIN";

  return "PERMANENT";
}
