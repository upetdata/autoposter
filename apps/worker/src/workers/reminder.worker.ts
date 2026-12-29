import { Worker } from "bullmq";
import { getPrisma, type PrismaClient } from "@autoposter/db";
import {
  QUEUE_NAMES,
  getRedisConnection,
  profileReminderJobSchema,
} from "@autoposter/queue";
import { sendProfileReminder } from "../jobs/send-profile-reminder";

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

export interface ReminderWorkerDeps {
  concurrency?: number;
  db?: PrismaClient;
  connection?: ReturnType<typeof getRedisConnection>;
}

export function createReminderWorker(deps: ReminderWorkerDeps = {}): Worker {
  const db = deps.db ?? getPrisma();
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
      connection: deps.connection ?? getRedisConnection(),
      concurrency: deps.concurrency ?? 10,
    },
  );
  return worker;
}
