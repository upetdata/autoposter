export interface ErrorDefinition {
  httpStatus: number;
  message: string;
}

/**
 * Registry tunggal kode error bisnis + default HTTP status/pesan.
 * Jangan menambah magic string error di tempat lain.
 */
export const ERROR_DEFINITIONS = {
  // Umum
  VALIDATION_ERROR: { httpStatus: 400, message: "Data yang dikirim tidak valid." },
  INVALID_TIME_RANGE: { httpStatus: 400, message: "Rentang waktu tidak valid." },
  CALENDAR_RANGE_TOO_LARGE: { httpStatus: 400, message: "Rentang kalender maksimal 62 hari." },
  PAYLOAD_TOO_LARGE: { httpStatus: 413, message: "Ukuran permintaan terlalu besar." },
  UNAUTHENTICATED: { httpStatus: 401, message: "Sesi tidak valid atau sudah berakhir." },
  EMAIL_NOT_VERIFIED: { httpStatus: 403, message: "Email belum diverifikasi." },
  FORBIDDEN: { httpStatus: 403, message: "Anda tidak memiliki akses untuk aksi ini." },
  NOT_FOUND: { httpStatus: 404, message: "Data tidak ditemukan." },
  CONFLICT: { httpStatus: 409, message: "Permintaan bertentangan dengan data saat ini." },
  RATE_LIMITED: { httpStatus: 429, message: "Terlalu banyak permintaan. Coba lagi nanti." },
  INTERNAL_ERROR: { httpStatus: 500, message: "Terjadi kesalahan pada server." },
  SERVICE_UNAVAILABLE: { httpStatus: 503, message: "Layanan sedang tidak tersedia." },
  UPSTREAM_ERROR: { httpStatus: 502, message: "Layanan pihak ketiga sedang bermasalah." },
  UPSTREAM_TIMEOUT: { httpStatus: 504, message: "Layanan pihak ketiga tidak merespons tepat waktu." },

  // Workspace, tim & akun
  WORKSPACE_NOT_FOUND: { httpStatus: 404, message: "Workspace tidak ditemukan." },
  MEMBER_NOT_FOUND: { httpStatus: 404, message: "Anggota tidak ditemukan." },
  INVITATION_NOT_FOUND: { httpStatus: 404, message: "Undangan tidak ditemukan." },
  MEMBER_LIMIT_REACHED: { httpStatus: 422, message: "Batas 5 anggota per workspace sudah tercapai." },
  SEAT_LIMIT_REACHED: { httpStatus: 409, message: "Kursi workspace sudah penuh." },
  ALREADY_MEMBER: { httpStatus: 409, message: "Email sudah terdaftar sebagai anggota workspace." },
  INVITATION_ALREADY_PENDING: { httpStatus: 409, message: "Masih ada undangan aktif untuk email ini." },
  INVITATION_INVALID: { httpStatus: 422, message: "Undangan tidak valid." },
  INVITATION_EXPIRED: { httpStatus: 422, message: "Undangan sudah kedaluwarsa." },
  INVITATION_REVOKED: { httpStatus: 422, message: "Undangan sudah dicabut." },
  INVITATION_EMAIL_MISMATCH: { httpStatus: 403, message: "Email akun tidak sama dengan email undangan." },
  LAST_OWNER_CANNOT_BE_REMOVED: { httpStatus: 409, message: "Owner terakhir tidak dapat diturunkan atau dikeluarkan." },
  INVALID_ROLE_CHANGE: { httpStatus: 403, message: "Anda tidak berwenang mengubah peran anggota ini." },
  TRANSFER_OWNERSHIP_REQUIRED: { httpStatus: 422, message: "Transfer kepemilikan workspace terlebih dahulu." },
  APPROVAL_NEEDS_TWO_MEMBERS: { httpStatus: 422, message: "Approval membutuhkan minimal 2 anggota dan 1 reviewer." },
  INVALID_PASSWORD: { httpStatus: 400, message: "Password salah." },

  // Meta
  META_ACCOUNT_NOT_FOUND: { httpStatus: 404, message: "Akun Meta tidak ditemukan." },
  PAGE_NOT_FOUND: { httpStatus: 404, message: "Halaman Facebook tidak ditemukan." },
  META_ACCOUNT_LIMIT_REACHED: { httpStatus: 422, message: "Batas 3 akun Meta aktif sudah tercapai." },
  PAGE_LIMIT_REACHED: { httpStatus: 422, message: "Batas 5 Halaman aktif sudah tercapai." },
  PAGE_ALREADY_CONNECTED: { httpStatus: 409, message: "Halaman Facebook sudah terhubung ke workspace lain." },
  PAGE_NOT_ELIGIBLE: { httpStatus: 422, message: "Halaman tidak memiliki izin CREATE_CONTENT." },
  PAGE_NEEDS_RECONNECT: { httpStatus: 409, message: "Halaman perlu dihubungkan ulang." },
  META_OAUTH_STATE_INVALID: { httpStatus: 400, message: "Sesi OAuth tidak valid atau sudah kedaluwarsa." },
  META_OAUTH_DENIED: { httpStatus: 403, message: "Izin akses ke Facebook ditolak." },
  META_AUTH_ERROR: { httpStatus: 502, message: "Token atau izin Facebook tidak valid." },
  META_API_ERROR: { httpStatus: 502, message: "Layanan Facebook sedang bermasalah. Coba lagi nanti." },

  // Konten, media & AI
  CONTENT_NOT_FOUND: { httpStatus: 404, message: "Konten tidak ditemukan." },
  MEDIA_NOT_FOUND: { httpStatus: 404, message: "Media tidak ditemukan." },
  CONTENT_PENDING_APPROVAL: { httpStatus: 409, message: "Konten sedang menunggu persetujuan dan tidak dapat diedit." },
  CONTENT_PROCESSING: { httpStatus: 409, message: "Konten sedang diproses dan tidak dapat diubah." },
  CONTENT_READ_ONLY: { httpStatus: 409, message: "Konten sudah diterbitkan dan hanya dapat dibaca." },
  SCHEDULES_WILL_BE_CANCELLED: { httpStatus: 409, message: "Perubahan akan membatalkan jadwal yang ada." },
  CONTENT_EMPTY: { httpStatus: 422, message: "Konten harus memiliki caption atau minimal satu media." },
  MEDIA_INVALID_TYPE: { httpStatus: 400, message: "Tipe media tidak didukung." },
  MEDIA_TOO_LARGE: { httpStatus: 413, message: "Ukuran media melebihi batas." },
  MEDIA_UPLOAD_FAILED: { httpStatus: 422, message: "Upload media gagal atau tidak lengkap." },
  MEDIA_NOT_READY: { httpStatus: 422, message: "Media belum siap digunakan." },
  AI_QUOTA_EXCEEDED: { httpStatus: 429, message: "Kuota generate AI hari ini sudah habis." },
  AI_GENERATION_FAILED: { httpStatus: 502, message: "Gagal membuat caption. Coba lagi nanti." },
  AI_TIMEOUT: { httpStatus: 504, message: "Pembuatan caption melebihi batas waktu." },

  // Persetujuan & penjadwalan
  APPROVAL_NOT_REQUIRED: { httpStatus: 422, message: "Workspace ini tidak mewajibkan persetujuan." },
  APPROVAL_REQUIRED: { httpStatus: 422, message: "Konten harus disetujui terlebih dahulu." },
  NO_ELIGIBLE_APPROVER: { httpStatus: 422, message: "Tidak ada reviewer yang tersedia untuk konten ini." },
  SELF_APPROVAL_FORBIDDEN: { httpStatus: 403, message: "Pengaju tidak dapat memutuskan pengajuannya sendiri." },
  REJECTION_NOTE_REQUIRED: { httpStatus: 422, message: "Catatan penolakan wajib diisi." },
  SCHEDULE_NOT_FOUND: { httpStatus: 404, message: "Jadwal tidak ditemukan." },
  SCHEDULE_NOT_EDITABLE: { httpStatus: 409, message: "Jadwal tidak dapat diubah pada status ini." },
  SCHEDULE_TOO_SOON: { httpStatus: 422, message: "Jadwal minimal 10 menit dari sekarang." },
  MAX_PAGES_PER_SCHEDULE_EXCEEDED: { httpStatus: 422, message: "Satu konten maksimal dijadwalkan ke 5 Halaman." },
  UNCERTAIN_CONFIRMATION_REQUIRED: { httpStatus: 422, message: "Konfirmasi diperlukan karena status publikasi tidak pasti." },
  REMINDER_NOT_FOUND: { httpStatus: 404, message: "Pengingat tidak ditemukan." },
  REMINDER_TOO_SOON: { httpStatus: 422, message: "Pengingat minimal 1 menit dari sekarang." },
  NOTIFICATION_NOT_FOUND: { httpStatus: 404, message: "Notifikasi tidak ditemukan." },
} as const satisfies Record<string, ErrorDefinition>;

export type ErrorCode = keyof typeof ERROR_DEFINITIONS;

export function getErrorDefinition(code: ErrorCode): ErrorDefinition {
  return ERROR_DEFINITIONS[code];
}

export interface AppErrorOptions {
  message?: string;
  details?: unknown;
  httpStatus?: number;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, optionsOrMessage: AppErrorOptions | string = {}) {
    const options: AppErrorOptions =
      typeof optionsOrMessage === "string" ? { message: optionsOrMessage } : optionsOrMessage;
    const definition = ERROR_DEFINITIONS[code];
    super(options.message ?? definition.message);
    this.name = "AppError";
    this.code = code;
    this.httpStatus = options.httpStatus ?? definition.httpStatus;
    this.details = options.details;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/** Kode error yang berasal dari luar (mis. Meta/worker) yang disimpan di DB. */
export const OPERATIONAL_ERROR_CODES = [
  "PAST_TOLERANCE",
  "RECONNECT_TIMEOUT",
  "RETRY_EXHAUSTED",
  "UNCERTAIN",
] as const;
export type OperationalErrorCode = (typeof OPERATIONAL_ERROR_CODES)[number];
