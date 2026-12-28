export const DEFAULT_TIMEZONE = "Asia/Jakarta";

// ── Kuota V1 ─────────────────────────────────────────────────────────
export const MAX_WORKSPACE_SEATS = 5;
export const MAX_ACTIVE_META_ACCOUNTS = 3;
export const MAX_ACTIVE_PAGES = 5;
export const MAX_DAILY_AI_GENERATIONS = 30;
export const MAX_PAGES_PER_SCHEDULE = 5;
export const MAX_CONTENT_VERSIONS = 5;
export const MAX_MEDIA_PER_CONTENT = 10;

// ── Batas konten & media ─────────────────────────────────────────────
export const MAX_TITLE_LENGTH = 200;
export const MAX_BRIEF_LENGTH = 2000;
export const MAX_CAPTION_LENGTH = 5000;

export const IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const VIDEO_MIME_TYPES = ["video/mp4", "video/quicktime"] as const;
export const ALLOWED_MEDIA_MIME_TYPES = [...IMAGE_MIME_TYPES, ...VIDEO_MIME_TYPES] as const;
export type AllowedMediaMimeType = (typeof ALLOWED_MEDIA_MIME_TYPES)[number];

export const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

export const MEDIA_LIMITS = {
  IMAGE: {
    mimeTypes: IMAGE_MIME_TYPES,
    maxBytes: MAX_IMAGE_SIZE_BYTES,
  },
  VIDEO: {
    mimeTypes: VIDEO_MIME_TYPES,
    maxBytes: MAX_VIDEO_SIZE_BYTES,
  },
} as const;

// ── Waktu & retry ────────────────────────────────────────────────────
export const SCHEDULE_MIN_LEAD_MINUTES = 10;
export const PROFILE_REMINDER_MIN_LEAD_MINUTES = 1;
export const PROFILE_REMINDER_SECOND_OFFSET_MINUTES = 15;
export const RECONNECT_TOLERANCE_MINUTES = 60;
export const RETRY_BACKOFF_MINUTES = [1, 5, 15] as const;
export const MAX_AUTO_RETRIES = 3;
export const PROCESSING_STALE_MINUTES = 5;
export const PASSWORD_RESET_TTL_MINUTES = 30;
export const OAUTH_STATE_TTL_MINUTES = 10;
export const PRESIGN_PUT_TTL_SECONDS = 10 * 60;
export const PRESIGN_GET_TTL_SECONDS = 15 * 60;
export const PREVIEW_URL_TTL_SECONDS = 10 * 60;
export const INVITATION_TTL_DAYS = 7;
export const CALENDAR_MAX_RANGE_DAYS = 62;
export const CURSOR_PAGE_SIZE_DEFAULT = 20;
export const CURSOR_PAGE_SIZE_MAX = 50;
export const MAX_CONCURRENT_UPLOADS = 10;

// ── Meta ─────────────────────────────────────────────────────────────
export const META_PERMISSIONS = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "publish_video",
] as const;
export const META_CREATE_CONTENT_TASK = "CREATE_CONTENT";

export const RETENTION = {
  AUDIT_LOG_DAYS: 365,
  PUBLISH_ATTEMPT_DAYS: 365,
  NOTIFICATION_DAYS: 90,
  PENDING_DELETE_MEDIA_MAX_DAYS: 30,
} as const;

// ── Kuota rate limit (lihat juga RATE_LIMIT_POLICIES di rate-limit.ts) ─
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MINUTES = 15;
export const LOGIN_BLOCK_MINUTES = 15;

/** Policy rate limit terpusat (detik/menit dalam milidetik). */
export const RATE_LIMITS = {
  loginFailed: {
    limit: LOGIN_MAX_FAILURES,
    windowMs: LOGIN_WINDOW_MINUTES * 60_000,
    blockMs: LOGIN_BLOCK_MINUTES * 60_000,
  },
  forgotPasswordEmail: { limit: 3, windowMs: 15 * 60_000 },
  forgotPasswordIp: { limit: 10, windowMs: 60 * 60_000 },
  aiCaptions: { limit: 5, windowMs: 60_000 },
  presignUpload: { limit: 60, windowMs: 60 * 60_000 },
  apiGeneral: { limit: 120, windowMs: 60_000 },
} as const;

export const USER_EMAIL_MAX_LENGTH = 254;
export const USER_NAME_MAX_LENGTH = 100;
export const WORKSPACE_NAME_MAX_LENGTH = 100;
