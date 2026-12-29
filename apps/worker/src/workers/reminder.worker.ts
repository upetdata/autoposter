import { Worker } from "bullmq";
import { getPrisma } from "@autoposter/db";
import {
  QUEUE_NAMES,
  getRedisConnection,
  profileReminderJobSchema,
} from "@autoposter/queue";
import { sendProfileReminder } from "../jobs/send-profile-reminder";

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

export function createReminderWorker(): Worker {
  const db = getPrisma();
  const worker = new Worker(
    QUEUE_NAMES.profileReminder,
    async (job) => {
      const parsed = profileReminderJobSchema.safeParse(job.data);
      if (!parsed.success) {
        log("warn", "profile_reminder_invalid_payload", { jobId: job.id });
        return;
      }
      await sendProfileReminder(parsed.data, { db });
    },
    {
      connection: getRedisConnection(),
      concurrency: 2,
    },
  );
  worker.on("failed", (job, error) => {
    log("error", "profile_reminder_job_failed", {
      jobId: job?.id,
      reminderId:
        job && typeof job.data === "object" && job.data !== null
          ? (job.data as { reminderId?: string }).reminderId
          : undefined,
      error: error.name,
    });
  });
  return worker;
}
