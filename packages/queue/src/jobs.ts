import { z } from "zod";

const uuid = z.uuid("Harus UUID valid");

export const publishPageJobSchema = z.object({
  scheduleId: uuid,
  /** Waktu jatuh tempo dalam epoch milidetik (UTC). */
  scheduledFor: z.number().int().nonnegative(),
  correlationId: z.string().optional(),
});
export type PublishPageJob = z.infer<typeof publishPageJobSchema>;

export const profileReminderPhaseSchema = z.enum(["FIRST", "SECOND"]);
export type ProfileReminderPhase = z.infer<typeof profileReminderPhaseSchema>;

export const profileReminderJobSchema = z.object({
  reminderId: uuid,
  phase: profileReminderPhaseSchema,
  /** Waktu jatuh tempo reminder dalam epoch milidetik (UTC). */
  dueAt: z.number().int().nonnegative(),
  correlationId: z.string().optional(),
});
export type ProfileReminderJob = z.infer<typeof profileReminderJobSchema>;

export const emailJobSchema = z.object({
  to: z.email("Email tujuan tidak valid"),
  subject: z.string().min(1).max(200),
  html: z.string().min(1),
  text: z.string().optional(),
  /** Format `<event-type>/<entity-id>` agar Resend tidak mengirim dobel saat retry. */
  idempotencyKey: z.string().min(1).max(256).optional(),
  correlationId: z.string().optional(),
});
export type EmailJob = z.infer<typeof emailJobSchema>;

export const MAINTENANCE_TASKS = [
  "reconcile-due-schedules",
  "check-meta-connections",
  "cleanup-deleted-media",
  "daily-digest",
  "purge-expired-logs",
] as const;
export type MaintenanceTask = (typeof MAINTENANCE_TASKS)[number];

export const maintenanceJobSchema = z.object({
  task: z.enum(MAINTENANCE_TASKS),
  correlationId: z.string().optional(),
});
export type MaintenanceJob = z.infer<typeof maintenanceJobSchema>;
