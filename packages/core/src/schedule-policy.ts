import { AppError } from "./errors";
import {
  MAX_ACTIVE_META_ACCOUNTS,
  MAX_ACTIVE_PAGES,
  MAX_DAILY_AI_GENERATIONS,
  MAX_PAGES_PER_SCHEDULE,
  MAX_WORKSPACE_SEATS,
  PROCESSING_STALE_MINUTES,
  PROFILE_REMINDER_MIN_LEAD_MINUTES,
  RECONNECT_TOLERANCE_MINUTES,
  RETRY_BACKOFF_MINUTES,
  SCHEDULE_MIN_LEAD_MINUTES,
} from "./constants";

const MINUTE_MS = 60_000;

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/** Tanggal lokal (YYYY-MM-DD) pada zona waktu tertentu; dipakai quotaDate & digest. */
export function localDateInTimeZone(date: Date, timeZone: string): string {
  if (!isValidTimeZone(timeZone)) {
    throw new AppError("VALIDATION_ERROR", { message: "Zona waktu tidak valid." });
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function localHourInTimeZone(date: Date, timeZone: string): number {
  return Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(date),
  );
}

// ── Waktu jadwal & pengingat ─────────────────────────────────────────

export interface ScheduleTimeEvaluation {
  ok: boolean;
  minutesFromNow: number;
  minAllowedAt: Date;
}

export function evaluateScheduleTime(
  scheduledFor: Date,
  now: Date = new Date(),
): ScheduleTimeEvaluation {
  const minAllowedAt = new Date(now.getTime() + SCHEDULE_MIN_LEAD_MINUTES * MINUTE_MS);
  const minutesFromNow = (scheduledFor.getTime() - now.getTime()) / MINUTE_MS;
  return {
    ok: !Number.isNaN(scheduledFor.getTime()) && scheduledFor.getTime() >= minAllowedAt.getTime(),
    minutesFromNow,
    minAllowedAt,
  };
}

/** Alias sesuai penamaan Tech Spec. */
export const validateScheduleTime = evaluateScheduleTime;

export function assertScheduleTime(scheduledFor: Date, now: Date = new Date()): void {
  if (!evaluateScheduleTime(scheduledFor, now).ok) {
    throw new AppError("SCHEDULE_TOO_SOON");
  }
}

export function evaluateProfileReminderTime(
  remindAt: Date,
  now: Date = new Date(),
): ScheduleTimeEvaluation {
  const minAllowedAt = new Date(
    now.getTime() + PROFILE_REMINDER_MIN_LEAD_MINUTES * MINUTE_MS,
  );
  const minutesFromNow = (remindAt.getTime() - now.getTime()) / MINUTE_MS;
  return {
    ok: !Number.isNaN(remindAt.getTime()) && remindAt.getTime() >= minAllowedAt.getTime(),
    minutesFromNow,
    minAllowedAt,
  };
}

export function assertProfileReminderTime(remindAt: Date, now: Date = new Date()): void {
  if (!evaluateProfileReminderTime(remindAt, now).ok) {
    throw new AppError("REMINDER_TOO_SOON");
  }
}

/** Jadwal masih dalam toleransi reconnect 60 menit. */
export function isWithinReconnectTolerance(
  scheduledFor: Date,
  now: Date = new Date(),
): boolean {
  return now.getTime() <= scheduledFor.getTime() + RECONNECT_TOLERANCE_MINUTES * MINUTE_MS;
}

/** `PROCESSING` dianggap macet setelah 5 menit. */
export function isProcessingStale(
  processingStartedAt: Date,
  now: Date = new Date(),
): boolean {
  return now.getTime() - processingStartedAt.getTime() > PROCESSING_STALE_MINUTES * MINUTE_MS;
}

/**
 * Delay retry otomatis berikutnya (ms). `autoRetryCount` adalah jumlah retry
 * yang SUDAH dilakukan (1..3). Retry-After Meta dihormati bila lebih besar.
 */
export function computeRetryDelayMs(
  autoRetryCount: number,
  retryAfterSeconds?: number | null,
): number | null {
  const index = autoRetryCount - 1;
  const backoffMinutes = RETRY_BACKOFF_MINUTES[index];
  if (backoffMinutes === undefined) return null;
  const backoffMs = backoffMinutes * MINUTE_MS;
  const retryAfterMs =
    retryAfterSeconds && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : 0;
  return Math.max(backoffMs, retryAfterMs);
}

// ── Kuota (fungsi murni, tanpa akses DB) ─────────────────────────────

export function remainingAiQuota(
  usedToday: number,
  limit: number = MAX_DAILY_AI_GENERATIONS,
): number {
  return Math.max(0, limit - Math.max(0, usedToday));
}

export function hasAiQuota(
  usedToday: number,
  limit: number = MAX_DAILY_AI_GENERATIONS,
): boolean {
  return remainingAiQuota(usedToday, limit) > 0;
}

export function usedWorkspaceSeats(activeMembers: number, pendingInvitations: number): number {
  return Math.max(0, activeMembers) + Math.max(0, pendingInvitations);
}

export function hasWorkspaceSeat(
  activeMembers: number,
  pendingInvitations: number,
  limit: number = MAX_WORKSPACE_SEATS,
): boolean {
  return usedWorkspaceSeats(activeMembers, pendingInvitations) < limit;
}

export function hasMetaAccountQuota(
  activeAccounts: number,
  limit: number = MAX_ACTIVE_META_ACCOUNTS,
): boolean {
  return activeAccounts < limit;
}

export function hasPageQuota(
  activePages: number,
  additionalPages = 1,
  limit: number = MAX_ACTIVE_PAGES,
): boolean {
  return activePages + Math.max(0, additionalPages) <= limit;
}

export function hasValidPageSelectionCount(
  count: number,
  limit: number = MAX_PAGES_PER_SCHEDULE,
): boolean {
  return Number.isInteger(count) && count >= 1 && count <= limit;
}
