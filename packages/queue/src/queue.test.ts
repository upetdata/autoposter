import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  QUEUE_NAMES,
  closeConnection,
  closeQueues,
  enqueueEmail,
  enqueueProfileReminder,
  enqueuePublish,
  ensureJobSchedulers,
  getQueue,
  publishJobId,
  removePublishJob,
} from "./index";

const redisUrl = process.env.REDIS_URL;
const describeRedis = redisUrl ? describe : describe.skip;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("payload validation (tanpa Redis)", () => {
  it("menolak payload publish tidak valid sebelum menyentuh queue", async () => {
    await expect(
      enqueuePublish({ scheduleId: "bukan-uuid", scheduledFor: Date.now() }),
    ).rejects.toThrow();
    await expect(
      enqueuePublish({ scheduleId: randomUUID(), scheduledFor: -1 }),
    ).rejects.toThrow();
  });

  it("publishJobId deterministik", () => {
    const id = randomUUID();
    expect(publishJobId(id, 1234567890)).toBe(`publish:${id}:1234567890`);
  });
});

describeRedis("queue (Redis nyata)", () => {
  beforeEach(async () => {
    const { REDIS_URL } = { REDIS_URL: redisUrl };
    expect(REDIS_URL).toBeTruthy();
  });

  afterAll(async () => {
    await closeQueues();
    await closeConnection();
  });

  it("delayed job publish ter-enqueue dan dedupe dengan jobId sama", async () => {
    const scheduleId = randomUUID();
    const scheduledFor = Date.now() + 60_000;
    const jobId = await enqueuePublish({ scheduleId, scheduledFor });

    const job = await getQueue(QUEUE_NAMES.publishPage).getJob(jobId);
    expect(job).toBeTruthy();
    expect(job?.opts.attempts).toBe(1);
    expect(await job?.getState()).toBe("delayed");
    expect((await job?.getState()) === "delayed").toBe(true);

    // Enqueue ulang payload sama -> tetap satu job (dedupe jobId).
    await enqueuePublish({ scheduleId, scheduledFor });
    const waiting = await getQueue(QUEUE_NAMES.publishPage).getJobs(["delayed"]);
    expect(waiting.filter((j) => j.id === jobId)).toHaveLength(1);

    // removePublishJob menghapus job delayed.
    expect(await removePublishJob(scheduleId, scheduledFor)).toBe(true);
    expect(await getQueue(QUEUE_NAMES.publishPage).getJob(jobId)).toBeFalsy();
    expect(await removePublishJob(scheduleId, scheduledFor)).toBe(false);
  });

  it("enqueue profile-reminder delayed + email dengan jobId idempotensi", async () => {
    const reminderId = randomUUID();
    const dueAt = Date.now() + 900_000;
    const jobId = await enqueueProfileReminder(
      { reminderId, phase: "SECOND", dueAt },
      { delayMs: 900_000 },
    );
    expect(jobId).toBe(`profile-reminder__${reminderId}__SECOND__${dueAt}`);
    const job = await getQueue(QUEUE_NAMES.profileReminder).getJob(jobId);
    expect(await job?.getState()).toBe("delayed");

    const key = `test/${randomUUID()}`;
    const emailJobId = await enqueueEmail({
      to: "user@example.com",
      subject: "Halo",
      html: "<p>Halo</p>",
      idempotencyKey: key,
    });
    expect(emailJobId).toBe(`email__${key}`);
    const emailJob = await getQueue(QUEUE_NAMES.email).getJob(emailJobId as string);
    expect(emailJob?.opts.attempts).toBe(5);
    await emailJob?.remove().catch(() => undefined);
    await job?.remove().catch(() => undefined);
  });

  it("ensureJobSchedulers idempoten saat dipanggil dua kali", async () => {
    await ensureJobSchedulers();
    await ensureJobSchedulers();
    const schedulers = await getQueue(QUEUE_NAMES.maintenance).getJobSchedulers();
    const ids = schedulers.map((s) => s.id ?? s.key);
    for (const expected of [
      "reconcile-due-schedules",
      "check-meta-connections",
      "cleanup-deleted-media",
      "daily-digest",
      "purge-expired-logs",
    ]) {
      expect(ids.filter((id) => id === expected)).toHaveLength(1);
    }

    const queue = getQueue(QUEUE_NAMES.maintenance);
    for (const id of [
      "reconcile-due-schedules",
      "check-meta-connections",
      "cleanup-deleted-media",
      "daily-digest",
      "purge-expired-logs",
    ]) {
      await queue.removeJobScheduler(id);
    }
    await sleep(50);
  });
});
