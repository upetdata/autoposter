import { describe, expect, it } from "vitest";
import { startHealthServer, checkDatabase, checkRedis, checkHeartbeat, getWorkerHealth } from "./health-server";

describe("worker health server & checks", () => {
  it("checkDatabase berhasil saat SELECT 1 sukses", async () => {
    const status = await checkDatabase({ run: async () => [{ 1: 1 }] });
    expect(status).toBe("ok");
  });

  it("checkDatabase mengembalikan error saat timeout atau gagal", async () => {
    const status = await checkDatabase({
      run: () => new Promise((resolve) => setTimeout(resolve, 200)),
      timeoutMs: 20,
    });
    expect(status).toBe("error");
  });

  it("checkRedis berhasil saat PING sukses", async () => {
    const status = await checkRedis({ run: async () => "PONG" });
    expect(status).toBe("ok");
  });

  it("checkRedis mengembalikan error saat gagal", async () => {
    const status = await checkRedis({
      run: async () => {
        throw new Error("down");
      },
    });
    expect(status).toBe("error");
  });

  it("checkHeartbeat mendeteksi fresh vs stale", async () => {
    const now = 100_000;
    const freshStatus = await checkHeartbeat({
      read: async () => now - 10_000,
      now: () => now,
    });
    expect(freshStatus).toBe("fresh");

    const staleStatus = await checkHeartbeat({
      read: async () => now - 70_000,
      now: () => now,
    });
    expect(staleStatus).toBe("stale");

    const nullStatus = await checkHeartbeat({
      read: async () => null,
      now: () => now,
    });
    expect(nullStatus).toBe("stale");
  });

  it("getWorkerHealth mengembalikan degraded bila ada yang error/stale", async () => {
    const health = await getWorkerHealth({
      database: { run: async () => [{ 1: 1 }] },
      redis: { run: async () => "PONG" },
      heartbeat: { read: async () => Date.now(), now: Date.now },
    });
    expect(health.status).toBe("ok");
    expect(health.checks).toEqual({ db: "ok", redis: "ok", heartbeat: "fresh" });

    const degraded = await getWorkerHealth({
      database: {
        run: async () => {
          throw new Error();
        },
      },
      redis: { run: async () => "PONG" },
      heartbeat: { read: async () => Date.now(), now: Date.now },
    });
    expect(degraded.status).toBe("degraded");
    expect(degraded.checks.db).toBe("error");
  });

  it("GET /health server merespons 200 atau 503 dengan header no-store", async () => {
    const server = await startHealthServer({
      port: 0,
      version: "0.1.0-test",
      getHealth: () => ({ status: "ok", checks: { db: "ok", redis: "ok", heartbeat: "fresh" } }),
    });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/health`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({
        status: "ok",
        service: "worker",
        version: "0.1.0-test",
        checks: { db: "ok", redis: "ok", heartbeat: "fresh" },
      });
      expect(typeof body.uptimeSeconds).toBe("number");
    } finally {
      await server.close();
    }
  });

  it("GET /health mengembalikan 503 saat status degraded", async () => {
    const server = await startHealthServer({
      port: 0,
      version: "0.1.0-test",
      getHealth: () => ({
        status: "degraded",
        checks: { db: "error", redis: "ok", heartbeat: "fresh" },
      }),
    });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/health`);
      expect(res.status).toBe(503);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.status).toBe("degraded");
    } finally {
      await server.close();
    }
  });
});
