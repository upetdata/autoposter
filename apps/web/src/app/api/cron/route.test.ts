import { describe, expect, it, vi } from "vitest";
import { GET as getHealth } from "../health/route";
import { GET as getCron, POST as postCron } from "../cron/route";
import {
  MAINTENANCE_TASKS,
  QUEUE_NAMES,
  closeConnection,
  closeQueues,
  getQueue,
} from "@autoposter/queue";

const TEST_SECRET = "test-cron-secret-1234567890";
const queueState = vi.hoisted(() => ({
  enqueued: [] as string[],
  jobIds: [] as string[],
  useReal: false,
}));

vi.mock("@autoposter/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@autoposter/config")>();
  return {
    ...actual,
    getEnv: () => ({ CRON_SECRET: "test-cron-secret-1234567890", APP_VERSION: "0.1.0" }),
  };
});

vi.mock("@autoposter/queue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@autoposter/queue")>();
  return {
    ...actual,
    enqueueMaintenance: async (
      payload: Parameters<typeof actual.enqueueMaintenance>[0],
      options: Parameters<typeof actual.enqueueMaintenance>[1] = {},
    ) => {
      queueState.enqueued.push(payload.task);
      queueState.jobIds.push(options?.jobId ?? "");
      if (queueState.useReal) return actual.enqueueMaintenance(payload, options);
      return `job-${payload.task}`;
    },
  };
});

vi.mock("@/server/health/checks", () => ({
  checkDatabase: vi.fn(),
  checkRedis: vi.fn(),
}));

import { loadRootEnv } from "@autoposter/config";
import { checkDatabase, checkRedis } from "@/server/health/checks";

loadRootEnv(process.cwd());

describe("api health & cron routes", () => {
  it("GET /api/health mengembalikan 200 saat sehat, 503 saat gagal", async () => {
    vi.mocked(checkDatabase).mockResolvedValueOnce("ok");
    vi.mocked(checkRedis).mockResolvedValueOnce("ok");

    const res = await getHealth();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe("ok");

    vi.mocked(checkDatabase).mockResolvedValueOnce("error");
    vi.mocked(checkRedis).mockResolvedValueOnce("ok");
    const resDegraded = await getHealth();
    expect(resDegraded.status).toBe(503);
    const bodyDegraded = (await resDegraded.json()) as Record<string, unknown>;
    expect(bodyDegraded.status).toBe("degraded");
  });

  it("POST /api/cron menolak unauthorized (tanpa token atau salah)", async () => {
    const reqNoAuth = new Request("http://localhost/api/cron", { method: "POST" });
    const res1 = await postCron(reqNoAuth);
    expect(res1.status).toBe(401);

    const reqWrong = new Request("http://localhost/api/cron", {
      method: "POST",
      headers: { authorization: "Bearer wrong-secret" },
    });
    const res2 = await postCron(reqWrong);
    expect(res2.status).toBe(401);
  });

  it("POST /api/cron menolak metode selain POST dengan 405", async () => {
    const res = await getCron();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });

  it("POST /api/cron menolak body Zod tidak valid / task tak dikenal dengan 400", async () => {
    const reqInvalid = new Request("http://localhost/api/cron", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_SECRET}` },
      body: JSON.stringify({ jobs: ["invalid-task-name"] }),
    });
    const res = await postCron(reqInvalid);
    expect(res.status).toBe(400);
  });

  it("POST /api/cron menerima bearer valid, mengequeue maintenance tasks, dan membalas 202", async () => {
    queueState.enqueued = [];
    queueState.jobIds = [];
    const req = new Request("http://localhost/api/cron", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_SECRET}` },
      body: JSON.stringify({ jobs: ["daily-digest"] }),
    });
    const res = await postCron(req);
    expect(res.status).toBe(202);
    const body = (await res.json()) as { enqueued: string[] };
    expect(body.enqueued).toEqual(["daily-digest"]);
    expect(queueState.enqueued).toEqual(["daily-digest"]);
    expect(queueState.jobIds[0]).toMatch(/^cron:daily-digest:\d{12}$/);
  });

  it("pemanggilan ganda di menit yang sama memakai jobId yang sama (dedupe)", async () => {
    queueState.enqueued = [];
    queueState.jobIds = [];
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-29T10:20:30.000Z"));
    try {
      const makeReq = () =>
        new Request("http://localhost/api/cron", {
          method: "POST",
          headers: { authorization: `Bearer ${TEST_SECRET}` },
          body: JSON.stringify({ jobs: ["daily-digest"] }),
        });
      expect((await postCron(makeReq())).status).toBe(202);
      expect((await postCron(makeReq())).status).toBe(202);
      expect(queueState.jobIds).toEqual([
        "cron:daily-digest:202612291020",
        "cron:daily-digest:202612291020",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("default jobs mengequeue semua MAINTENANCE_TASKS unik", async () => {
    queueState.enqueued = [];
    const req = new Request("http://localhost/api/cron", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_SECRET}` },
    });
    const res = await postCron(req);
    expect(res.status).toBe(202);
    const body = (await res.json()) as { enqueued: string[] };
    expect(body.enqueued).toEqual([...MAINTENANCE_TASKS]);
  });
});

const hasRedis = Boolean(process.env.REDIS_URL);
const describeIntegration = hasRedis ? describe : describe.skip;

describeIntegration("cron integration (Redis nyata)", () => {
  it("dua panggilan dalam menit sama tidak menggandakan job maintenance", async () => {
    queueState.useReal = true;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-29T11:22:30.000Z"));
    const jobId = `cron:${MAINTENANCE_TASKS[0]}:202612291122`;
    try {
      const makeReq = () =>
        new Request("http://localhost/api/cron", {
          method: "POST",
          headers: { authorization: `Bearer ${TEST_SECRET}` },
          body: JSON.stringify({ jobs: [MAINTENANCE_TASKS[0]] }),
        });
      const first = await postCron(makeReq());
      expect(first.status).toBe(202);
      const second = await postCron(makeReq());
      expect(second.status).toBe(202);

      const queue = getQueue(QUEUE_NAMES.maintenance);
      const job = await queue.getJob(jobId);
      expect(job).toBeTruthy();
      expect(job?.id).toBe(jobId);
      await job?.remove();
    } finally {
      queueState.useReal = false;
      vi.useRealTimers();
      await closeQueues();
      await closeConnection();
    }
  }, 20_000);
});
