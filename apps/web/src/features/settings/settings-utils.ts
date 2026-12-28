import { TIMEZONE_OPTIONS } from "@autoposter/core";

export interface SettingsUser {
  name: string;
  email: string;
  timezone: string;
}

export interface SettingsPreferences {
  emailOnPublishFailed: boolean;
  emailOnReconnect: boolean;
  emailOnApproval: boolean;
  emailOnInvite: boolean;
  emailOnProfileReminder: boolean;
  dailyDigest: boolean;
}

export interface SettingsWorkspace {
  name: string;
  timezone: string;
  approvalRequired: boolean;
}

export interface SettingsQuotas {
  metaAccounts: number;
  pages: number;
  members: number;
  aiToday: number;
}

/** Daftar zona waktu kurasi + nilai saat ini bila di luar daftar. */
export function timezoneOptions(current: string): string[] {
  const options = new Set<string>(TIMEZONE_OPTIONS);
  if (current) options.add(current);
  return [...options];
}
