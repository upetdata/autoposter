import { Queue, type JobsOptions } from "bullmq";
import { getRedisConnection } from "./connection";
import {
  emailJobSchema,
  maintenanceJobSchema,
  profileReminderJobSchema,
  publishPageJobSchema,
  type EmailJob,
  type MaintenanceJob,
  type ProfileReminderJob,
  type PublishPageJob,
} from "./jobs";

export const QUEUE_NAMES = {
  publishPage: "publish-page",
  profileReminder: "profile-reminder",
  email: "email",
  maintenance: "maintenance",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

const FIFTEEN_MINUTES_MS = 15 * 60_000;

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  removeOnComplete: { count: 1000, age: 24 * 60 * 60 },
  removeOnFail: { count: 1000, age: 7 * 24 * 60 * 60 },
};

const queues = new Map<QueueName, Queue>();

export function getQueue(name: QueueName): Queue {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, {
      connection: getRedisConnection(),
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    queues.set(name, queue);
  }
  return queue;
}

export function publishJobId(scheduleId: string, scheduledForMs: number): string {
  return `publish:${scheduleId}:${scheduledForMs}`;
}

export function profileReminderJobId(
  reminderId: string,
  phase: "FIRST" | "SECOND",
  dueAtMs: number,
): string {
  return `profile-reminder__${reminderId}__${phase}__${dueAtMs}`;
}

/** Enqueue/jadwalkan publikasi Halaman. Idempoten lewat jobId deterministik. */
export async function enqueuePublish(
  payload: PublishPageJob,
  options: { delayMs?: number } = {},
): Promise<string> {
  const data = publishPageJobSchema.parse(payload);
  const jobId = publishJobId(data.scheduleId, data.scheduledFor);
  const delay = Math.max(0, options.delayMs ?? data.scheduledFor - Date.now());
  await getQueue(QUEUE_NAMES.publishPage).add("publish-page", data, {
    ...DEFAULT_JOB_OPTIONS,
    jobId,
    delay,
    // Publikasi tidak boleh diulang otomatis oleh BullMQ: retry diatur worker
    // dengan backoff 1/5/15 menit dan verifikasi idempoten ke Meta.
    attempts: 1,
  });
  return jobId;
}

/** Hapus job publikasi yang masih delayed/waiting (mis. saat reschedule/batal). */
export async function removePublishJob(
  scheduleId: string,
  scheduledForMs: number,
): Promise<boolean> {
  const job = await getQueue(QUEUE_NAMES.publishPage).getJob(
    publishJobId(scheduleId, scheduledForMs),
  );
  if (!job) return false;
  const state = await job.getState();
  if (state === "delayed" || state === "waiting" || state === "prioritized") {
    await job.remove();
    return true;
  }
  return false;
}

export async function enqueueProfileReminder(
  payload: ProfileReminderJob,
  options: { delayMs?: number } = {},
): Promise<string> {
  const data = profileReminderJobSchema.parse(payload);
  const jobId = profileReminderJobId(data.reminderId, data.phase, data.dueAt);
  const delay = Math.max(0, options.delayMs ?? data.dueAt - Date.now());
  await getQueue(QUEUE_NAMES.profileReminder).add("profile-reminder", data, {
    ...DEFAULT_JOB_OPTIONS,
    jobId,
    delay,
    attempts: 1,
  });
  return jobId;
}

export async function removeProfileReminderJob(
  reminderId: string,
  phase: "FIRST" | "SECOND",
  dueAtMs: number,
): Promise<boolean> {
  const job = await getQueue(QUEUE_NAMES.profileReminder).getJob(
    profileReminderJobId(reminderId, phase, dueAtMs),
  );
  if (!job) return false;
  const state = await job.getState();
  if (state === "delayed" || state === "waiting" || state === "prioritized") {
    await job.remove();
    return true;
  }
  return false;
}

export async function enqueueEmail(payload: EmailJob): Promise<string | undefined> {
  const data = emailJobSchema.parse(payload);
  const job = await getQueue(QUEUE_NAMES.email).add("send-email", data, {
    ...DEFAULT_JOB_OPTIONS,
    // BullMQ menolak jobId dengan format colon selain 3 bagian; pakai prefix aman.
    ...(data.idempotencyKey ? { jobId: `email__${data.idempotencyKey}` } : {}),
    attempts: 3,
    backoff: { type: "exponential", delay: FIFTEEN_MINUTES_MS },
  });
  return job.id;
}

export async function enqueueMaintenance(
  payload: MaintenanceJob,
  options: { jobId?: string } = {},
): Promise<string | undefined> {
  const data = maintenanceJobSchema.parse(payload);
  const job = await getQueue(QUEUE_NAMES.maintenance).add("maintenance", data, {
    ...DEFAULT_JOB_OPTIONS,
    ...(options.jobId ? { jobId: options.jobId } : {}),
    attempts: 2,
    backoff: { type: "exponential", delay: 60_000 },
  });
  return job.id;
}

/** Tutup semua queue (dengan batas waktu agar tidak menggantung saat Redis mati). */
export async function closeQueues(): Promise<void> {
  const all = [...queues.values()];
  queues.clear();
  await Promise.all(
    all.map((queue) =>
      Promise.race([
        queue.close().catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
      ]),
    ),
  );
}
