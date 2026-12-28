import {
  MAX_ACTIVE_META_ACCOUNTS,
  MAX_ACTIVE_PAGES,
  type FacebookPageStatus,
  type MetaAccountStatus,
} from "@autoposter/core";

export const META_ACCOUNT_STATUS_LABELS: Record<MetaAccountStatus, string> = {
  CONNECTED: "Terhubung",
  NEEDS_RECONNECT: "Perlu dihubungkan ulang",
  REVOKED: "Dicabut",
};

export const FACEBOOK_PAGE_STATUS_LABELS: Record<FacebookPageStatus, string> = {
  CONNECTED: "Terhubung",
  NEEDS_RECONNECT: "Perlu dihubungkan ulang",
  DISABLED: "Dinonaktifkan",
};

export const ACTIVE_META_ACCOUNT_STATUSES: readonly MetaAccountStatus[] = [
  "CONNECTED",
  "NEEDS_RECONNECT",
];

export const ACTIVE_PAGE_STATUSES: readonly FacebookPageStatus[] = [
  "CONNECTED",
  "NEEDS_RECONNECT",
];

export interface PageCandidateView {
  fbPageId: string;
  name: string;
  pictureUrl: string | null;
  tasks: string[];
  canCreateContent: boolean;
}

export interface FacebookPageView {
  id: string;
  fbPageId: string;
  name: string;
  pictureUrl: string | null;
  tasks: string[];
  status: FacebookPageStatus;
  lastSyncedAtLabel: string | null;
  activeScheduleCount: number;
}

export interface MetaAccountView {
  id: string;
  fbUserId: string;
  fbUserName: string;
  status: MetaAccountStatus;
  pages: FacebookPageView[];
}

export interface PagesOverview {
  accounts: MetaAccountView[];
  activeMetaAccountCount: number;
  activePageCount: number;
}

export interface PagePickerData {
  metaAccountId: string;
  fbUserName: string;
  candidates: PageCandidateView[];
  activePageCount: number;
  activeFbPageIds: string[];
  expired: boolean;
}

export type PagesBannerTone = "success" | "error" | "info";

export interface PagesBanner {
  tone: PagesBannerTone;
  message: string;
}

const REASON_MESSAGES: Record<string, string> = {
  access_denied: "Izin akses ke Facebook ditolak. Tidak ada data yang disimpan.",
  invalid_state: "Sesi koneksi OAuth tidak valid atau sudah kedaluwarsa. Coba hubungkan ulang.",
  oauth_error: "Terjadi kesalahan saat otorisasi Facebook. Coba lagi.",
  missing_code: "Kode otorisasi Facebook tidak ditemukan. Coba hubungkan ulang.",
  auth: "Token atau izin Facebook tidak valid. Hubungkan ulang akun Meta kamu.",
  meta_account_limit: `Batas ${MAX_ACTIVE_META_ACCOUNTS} akun Meta aktif sudah tercapai. Putuskan salah satu akun untuk menghubungkan yang baru.`,
  meta_error: "Gagal menghubungkan akun Meta. Coba lagi nanti.",
  forbidden: "Kamu tidak memiliki akses untuk menghubungkan akun Meta.",
  invalid_workspace: "Workspace tidak valid. Muat ulang halaman lalu coba lagi.",
};

const START_ERROR_MESSAGES: Record<string, string> = {
  email_not_verified: "Verifikasi email kamu terlebih dahulu sebelum menghubungkan Facebook.",
  forbidden: "Kamu tidak memiliki akses untuk menghubungkan akun Meta.",
  meta_account_limit: REASON_MESSAGES.meta_account_limit as string,
  invalid_workspace: REASON_MESSAGES.invalid_workspace as string,
  oauth_start_failed: "Gagal memulai koneksi Facebook. Coba lagi nanti.",
};

export function resolvePagesBanner(input: {
  connect?: string | null;
  error?: string | null;
  reason?: string | null;
}): PagesBanner | null {
  if (input.connect === "error") {
    const reason = input.reason ?? "";
    return {
      tone: "error",
      message: REASON_MESSAGES[reason] ?? REASON_MESSAGES.meta_error!,
    };
  }
  if (input.connect === "1") {
    return {
      tone: "success",
      message: "Akun Meta berhasil terhubung. Pilih Halaman yang ingin dikelola.",
    };
  }
  if (input.error) {
    return {
      tone: "error",
      message: START_ERROR_MESSAGES[input.error] ?? START_ERROR_MESSAGES.oauth_start_failed!,
    };
  }
  return null;
}

export interface ConnectAvailability {
  allowed: boolean;
  reason: string | null;
}

export function getConnectAvailability(input: {
  canManage: boolean;
  emailVerified: boolean;
  activeMetaAccountCount: number;
  activePageCount: number;
}): ConnectAvailability {
  if (!input.canManage) {
    return {
      allowed: false,
      reason: "Hanya Owner atau Admin yang dapat menghubungkan akun Meta.",
    };
  }
  if (!input.emailVerified) {
    return {
      allowed: false,
      reason: "Verifikasi email kamu terlebih dahulu sebelum menghubungkan Facebook.",
    };
  }
  if (input.activeMetaAccountCount >= MAX_ACTIVE_META_ACCOUNTS) {
    return {
      allowed: false,
      reason: `Batas ${MAX_ACTIVE_META_ACCOUNTS} akun Meta aktif sudah tercapai. Putuskan salah satu akun untuk menghubungkan yang baru.`,
    };
  }
  if (input.activePageCount >= MAX_ACTIVE_PAGES) {
    return {
      allowed: false,
      reason: `Batas ${MAX_ACTIVE_PAGES} Halaman aktif sudah tercapai. Putuskan salah satu Halaman untuk menambah yang baru.`,
    };
  }
  return { allowed: true, reason: null };
}

export interface PageQuotaSummary {
  remaining: number;
  additionalSelected: number;
  exceeded: boolean;
}

export function getPageQuotaSummary(input: {
  activePageCount: number;
  activeFbPageIds: readonly string[];
  selectedFbPageIds: readonly string[];
}): PageQuotaSummary {
  const activeIds = new Set(input.activeFbPageIds);
  const additionalSelected = new Set(
    input.selectedFbPageIds.filter((fbPageId) => !activeIds.has(fbPageId)),
  ).size;
  const used = input.activePageCount + additionalSelected;
  return {
    remaining: Math.max(0, MAX_ACTIVE_PAGES - used),
    additionalSelected,
    exceeded: used > MAX_ACTIVE_PAGES,
  };
}
