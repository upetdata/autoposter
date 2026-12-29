import { Worker } from "bullmq";
import { getEnv } from "@autoposter/config";
import { getPrisma } from "@autoposter/db";
import {
  QUEUE_NAMES,
  getRedisConnection,
  publishPageJobSchema,
} from "@autoposter/queue";
import { publishSchedule, type PublishPageFn } from "../publish/publish-schedule";

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

// ponytail: T-55/T-56 mengganti stub ini dengan pemanggil Meta sebenarnya.
const notConfiguredPublisher: PublishPageFn = async () => {
  throw new Error("PUBLISH_NOT_CONFIGURED");
};

export interface PublisherWorkerDeps {
  publishFn?: PublishPageFn;
  concurrency?: number;
}

export function createPublisherWorker(deps: PublisherWorkerDeps = {}): Worker {
  const env = getEnv("worker");
  const db = getPrisma();
  const publishFn = deps.publishFn ?? notConfiguredPublisher;
  const worker = new Worker(
    QUEUE_NAMES.publishPage,
    async (job) => {
      const parsed = publishPageJobSchema.safeParse(job.data);
      if (!parsed.success) {
        log("warn", "publish_page_invalid_payload", { jobId: job.id });
        return;
      }
      await publishSchedule(parsed.data, { db, publishFn });
    },
    {
      connection: getRedisConnection(),
      concurrency: deps.concurrency ?? env.PUBLISH_CONCURRENCY,
    },
  );
  // Sengaja hanya nama error: pesan dari luar tidak boleh membawa token ke log.
  worker.on("failed", (job, error) => {
    log("error", "publish_page_job_failed", {
      jobId: job?.id,
      scheduleId:
        job && typeof job.data === "object" && job.data !== null
          ? (job.data as { scheduleId?: string }).scheduleId
          : undefined,
      error: error.name,
    });
  });
  return worker;
}
