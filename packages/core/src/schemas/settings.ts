import { z } from "zod";
import { USER_NAME_MAX_LENGTH, WORKSPACE_NAME_MAX_LENGTH } from "../constants";
import { isValidTimeZone } from "../schedule-policy";

export const TIMEZONE_OPTIONS = [
  "Asia/Jakarta",
  "Asia/Makassar",
  "Asia/Jayapura",
  "Asia/Singapore",
  "Asia/Kuala_Lumpur",
  "Asia/Bangkok",
  "Asia/Manila",
  "Asia/Ho_Chi_Minh",
  "Asia/Hong_Kong",
  "Asia/Shanghai",
  "Asia/Taipei",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Australia/Sydney",
  "Pacific/Auckland",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Madrid",
  "Europe/Amsterdam",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "UTC",
] as const;

export const settingsTimezoneSchema = z
  .string()
  .trim()
  .min(1, "Zona waktu wajib dipilih.")
  .max(64, "Zona waktu tidak valid.")
  .refine((value) => isValidTimeZone(value), "Zona waktu IANA tidak valid.");

export const updateProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Nama wajib diisi.")
    .max(USER_NAME_MAX_LENGTH, `Nama maksimal ${USER_NAME_MAX_LENGTH} karakter.`),
  timezone: settingsTimezoneSchema,
});

export const updateNotificationPreferencesSchema = z.object({
  emailOnPublishFailed: z.boolean(),
  emailOnReconnect: z.boolean(),
  emailOnApproval: z.boolean(),
  emailOnInvite: z.boolean(),
  emailOnProfileReminder: z.boolean(),
  dailyDigest: z.boolean(),
});

export const updateWorkspaceSettingsSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Nama workspace wajib diisi.")
    .max(WORKSPACE_NAME_MAX_LENGTH, `Nama workspace maksimal ${WORKSPACE_NAME_MAX_LENGTH} karakter.`),
  timezone: settingsTimezoneSchema,
  approvalRequired: z.boolean(),
});

export const deleteAccountSchema = z.object({
  password: z
    .string()
    .min(1, "Password wajib diisi.")
    .max(128, "Password maksimal 128 karakter."),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
export type UpdateNotificationPreferencesInput = z.infer<
  typeof updateNotificationPreferencesSchema
>;
export type UpdateWorkspaceSettingsInput = z.infer<typeof updateWorkspaceSettingsSchema>;
