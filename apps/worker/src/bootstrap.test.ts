import { afterAll, describe, expect, it, vi } from "vitest";
import { EnvValidationError, getEnv, loadRootEnv, parseEnv } from "@autoposter/config";
import {
  JOB_SCHEDULERS,
  QUEUE_NAMES,
  closeConnection,
  closeQueues,
  createRedisConnection,
  getQueue,
} from "@autoposter/queue";
import { bootstrapWorker } from "./bootstrap";
import {
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TTL_SECONDS,
  startHeartbeat,
} from "./heartbeat";
import { createShutdownController } from "./shutdown";

loadRootEnv(process.cwd());

const hasDatabase = Boolean(process.env.DATABASE_URL);
const hasRedis = Boolean(process.env.REDIS_URL);
const describeIntegration = hasDatabase && hasRedis ? describe : describe.skip;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("shutdown controller T-59", () => {
  it("sinyal pertama menunggu shutdown selesai lalu exit 0", async () => {
    let finishShutdown!: () => void;
    const exit = vi.fn();
    const forceClose = vi.fn().mockResolvedValue(undefined);
    const controller = createShutdownController({
      shutdown: () =>
        new Promise<void>((resolve) => {
          finishShutdown = resolve;
        }),
      forceClose,
      timeoutMs: 1000,
      exit,
      log: () => undefined,
    });

    controller.handleSignal("SIGTERM");
    expect(controller.getPhase()).toBe("shutting");
    await sleep(10);
    expect(exit).not.toHaveBeenCalled();

    finishShutdown();
    await sleep(10);
    expect(forceClose).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(0);
    expect(controller.getPhase()).toBe("exited");
  });

  it("sinyal kedua memaksa close(true) dan exit 1", async () => {
    const exit = vi.fn();
    const forceClose = vi.fn().mockResolvedValue(undefined);
    const controller = createShutdownController({
      shutdown: () => new Promise<void>(() => undefined),
      forceClose,
      timeoutMs: 5000,
      exit,
      log: () => undefined,
    });

    controller.handleSignal("SIGTERM");
    controller.handleSignal("SIGINT");
    await sleep(10);
    expect(forceClose).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(controller.getPhase()).toBe("exited");
  });

  it("timeout 30 detik (dipercepat di test) memaksa close(true) dan exit 1", async () => {
    const exit = vi.fn();
    const forceClose = vi.fn().mockResolvedValue(undefined);
    const controller = createShutdownController({
      shutdown: () => new Promise<void>(() => undefined),
      forceClose,
      timeoutMs: 30,
      exit,
      log: () => undefined,
    });

    controller.handleSignal("SIGTERM");
    await sleep(60);
    expect(forceClose).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("shutdown error memicu force exit 1", async () => {
    const exit = vi.fn();
    const forceClose = vi.fn().mockResolvedValue(undefined);
    const controller = createShutdownController({
      shutdown: () => Promise.reject(new Error("boom")),
      forceClose,
      timeoutMs: 1000,
      exit,
      log: () => undefined,
    });

    controller.handleSignal("SIGTERM");
    await sleep(10);
    expect(forceClose).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe("env invalid T-59", () => {
  it("env worker invalid gagal jelas tanpa membocorkan secret", () => {
    const secret = "super-secret-meta-value";
    const error = (() => {
      try {
        parseEnv("worker", {
          NODE_ENV: "test",
          REDIS_URL: "redis://localhost:6379",
          META_APP_SECRET: secret,
        });
        return null;
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(EnvValidationError);
    expect((error as Error).message).toContain("DATABASE_URL");
    expect((error as Error).message).not.toContain(secret);
  });
});

describeIntegration("bootstrap worker T-59 (Postgres + Redis nyata)", () => {
  afterAll(async () => {
    const queue = getQueue(QUEUE_NAMES.maintenance);
    for (const scheduler of JOB_SCHEDULERS) {
      await queue.removeJobScheduler(scheduler.id).catch(() => undefined);
    }
    // Bersihkan job first-run scheduler yang terlanjur ter-enqueue agar tidak menumpuk.
    await queue.drain(true).catch(() => undefined);
    await closeQueues();
    await closeConnection();
  });

  it("keempat worker aktif, scheduler terdaftar, heartbeat hidup & terhapus saat shutdown", async () => {
    const env = getEnv("worker");
    const redis = createRedisConnection();
    try {

    const first = await bootstrapWorker({
      env,
      startHealth: false,
      workerId: "test-boot-1",
      heartbeatIntervalMs: 50,
    });
    expect(Object.keys(first.registry.workers).sort()).toEqual([
      "email",
      "maintenance",
      "profileReminder",
      "publishPage",
    ]);
    expect(first.registry.workers.publishPage.opts.concurrency).toBe(env.PUBLISH_CONCURRENCY);
    expect(first.registry.workers.profileReminder.opts.concurrency).toBe(10);
    expect(first.registry.workers.email.opts.concurrency).toBe(5);
    expect(first.registry.workers.maintenance.opts.concurrency).toBe(1);

    const schedulersAfterFirst = await getQueue(QUEUE_NAMES.maintenance).getJobSchedulers();
    for (const scheduler of JOB_SCHEDULERS) {
      expect(
        schedulersAfterFirst.some((item) => item.id === scheduler.id || item.key.includes(scheduler.id)),
      ).toBe(true);
    }
    const schedulerCount = schedulersAfterFirst.length;

    const heartbeatValue = await redis.get(first.heartbeat.key);
    expect(Number(heartbeatValue)).toBeGreaterThan(0);
    const ttl = await redis.ttl(first.heartbeat.key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(HEARTBEAT_TTL_SECONDS);

    await first.shutdown();
    expect(await redis.get(first.heartbeat.key)).toBeNull();

    // Boot kedua tidak menggandakan scheduler repeatable.
    const second = await bootstrapWorker({
      env,
      startHealth: false,
      workerId: "test-boot-2",
      heartbeatIntervalMs: 50,
    });
    const schedulersAfterSecond = await getQueue(QUEUE_NAMES.maintenance).getJobSchedulers();
    expect(schedulersAfterSecond.length).toBe(schedulerCount);
    await second.shutdown();
    expect(await redis.get(second.heartbeat.key)).toBeNull();
    } finally {
      await redis.quit().catch(() => undefined);
    }
  }, 30_000);

  it("heartbeat diperbarui berkala dan kedaluwarsa setelah TTL", async () => {
    const redis = createRedisConnection();
    try {
      let clock = 1000;
      const heartbeat = await startHeartbeat({
        redis,
        workerId: "test-heartbeat-update",
        intervalMs: 30,
        ttlSeconds: 60,
        now: () => clock,
      });
      expect(await redis.get(heartbeat.key)).toBe("1000");
      clock = 2000;
      await sleep(60);
      expect(await redis.get(heartbeat.key)).toBe("2000");
      await heartbeat.remove();
      expect(await redis.get(heartbeat.key)).toBeNull();

      const expiring = await startHeartbeat({
        redis,
        workerId: "test-heartbeat-expire",
        intervalMs: 60_000,
        ttlSeconds: 1,
      });
      // stop() tanpa remove(): seperti proses mati mendadak, TTL yang menghapus.
      expiring.stop();
      expect(await redis.get(expiring.key)).not.toBeNull();
      await sleep(1200);
      expect(await redis.get(expiring.key)).toBeNull();
      expect(HEARTBEAT_INTERVAL_MS).toBeLessThanOrEqual(20_000);
      expect(HEARTBEAT_TTL_SECONDS).toBeLessThanOrEqual(60);
    } finally {
      await redis.quit().catch(() => undefined);
    }
  }, 10_000);
});
