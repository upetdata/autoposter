import { Worker } from "bullmq";
import { getEnv } from "@autoposter/config";
import { getPrisma, type PrismaClient } from "@autoposter/db";
import { publishPageContent } from "@autoposter/meta";
import {
  QUEUE_NAMES,
  getRedisConnection,
  publishPageJobSchema,
} from "@autoposter/queue";
import {
  publishSchedule,
  type PublishPageFn,
  type PublishPageInput,
} from "../publish/publish-schedule";

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

const metaPublisher: PublishPageFn = (input: PublishPageInput) =>
  publishPageContent({
    pageId: input.fbPageId,
    accessToken: input.pageAccessToken,
    caption: input.caption,
    media: input.media.map((media) => ({
      kind: media.kind,
      storageKey: media.storageKey,
      mimeType: media.mimeType,
    })),
  });

export interface PublisherWorkerDeps {
  publishFn?: PublishPageFn;
  concurrency?: number;
  db?: PrismaClient;
  connection?: ReturnType<typeof getRedisConnection>;
}

export function createPublisherWorker(deps: PublisherWorkerDeps = {}): Worker {
  const env = getEnv("worker");
  const db = deps.db ?? getPrisma();
  const publishFn = deps.publishFn ?? metaPublisher;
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
      connection: deps.connection ?? getRedisConnection(),
      concurrency: deps.concurrency ?? env.PUBLISH_CONCURRENCY,
    },
  );
  return worker;
}
