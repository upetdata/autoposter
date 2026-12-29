import { getQueue, QUEUE_NAMES } from "./queues";
import type { MaintenanceTask } from "./jobs";

export interface SchedulerDefinition {
  id: string;
  task: MaintenanceTask;
  every?: number;
  pattern?: string;
}

/** Scheduler tetap; aman dipanggil dari banyak replika worker (upsert idempoten). */
export const JOB_SCHEDULERS: readonly SchedulerDefinition[] = [
  {
    id: "reconcile-due-schedules",
    task: "reconcile-due-schedules",
    every: 60_000,
  },
  {
    id: "check-meta-connections",
    task: "check-meta-connections",
    every: 6 * 60 * 60_000,
  },
  {
    id: "cleanup-deleted-media",
    task: "cleanup-deleted-media",
    every: 60 * 60_000,
  },
  {
    id: "daily-digest",
    task: "daily-digest",
    every: 60 * 60_000,
  },
  {
    id: "purge-expired-logs",
    task: "purge-expired-logs",
    pattern: "0 3 * * *", // harian 03:00 UTC (10:00 WIB)
  },
];

/**
 * Daftarkan semua job scheduler berulang. Memanggil berkali-kali tidak
 * menggandakan jadwal karena memakai ID scheduler tetap + upsertJobScheduler.
 */
export async function ensureJobSchedulers(): Promise<void> {
  const queue = getQueue(QUEUE_NAMES.maintenance);
  for (const scheduler of JOB_SCHEDULERS) {
    const repeat = scheduler.every ? { every: scheduler.every } : { pattern: scheduler.pattern! };
    await queue.upsertJobScheduler(
      scheduler.id,
      repeat,
      {
        name: "maintenance",
        data: { task: scheduler.task },
        opts: {
          attempts: 2,
          backoff: { type: "exponential", delay: 60_000 },
          removeOnComplete: { count: 500, age: 24 * 60 * 60 },
          removeOnFail: { count: 500, age: 7 * 24 * 60 * 60 },
        },
      },
    );
  }
}

/** Nama sesuai spesifikasi bootstrap worker. */
export const registerSchedulers = ensureJobSchedulers;
