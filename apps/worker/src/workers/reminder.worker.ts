import { Worker } from "bullmq";
import { runJobWithContext } from "../job-context";
import { getPrisma, type PrismaClient } from "@autoposter/db";
import {
  QUEUE_NAMES,
  getRedisConnection,
  profileReminderJobSchema,
} from "@autoposter/queue";
import { sendProfileReminder } from "../jobs/send-profile-reminder";


export interface ReminderWorkerDeps {
  concurrency?: number;
  db?: PrismaClient;
  connection?: ReturnType<typeof getRedisConnection>;
}

export function createReminderWorker(deps: ReminderWorkerDeps = {}): Worker {
  const db = deps.db ?? getPrisma();
  const worker = new Worker(
    QUEUE_NAMES.profileReminder,
    async (job) =>
      runJobWithContext(job, QUEUE_NAMES.profileReminder, async ({ logger }) => {
        const parsed = profileReminderJobSchema.safeParse(job.data);
        if (!parsed.success) {
          logger.warn({ jobId: job.id }, "profile_reminder_invalid_payload");
          return;
        }
        await sendProfileReminder(parsed.data, { db });
      }),
    {
      connection: deps.connection ?? getRedisConnection(),
      concurrency: deps.concurrency ?? 10,
    },
  );
  return worker;
}
