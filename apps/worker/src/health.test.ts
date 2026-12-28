import { afterEach, describe, expect, it } from "vitest";
import { startHealthServer, type HealthServer } from "./health";
import { registerShutdownHook, runShutdown } from "./lifecycle";

let health: HealthServer | undefined;

afterEach(async () => {
  await health?.close();
  health = undefined;
});

describe("worker health server", () => {
  it("GET /health mengembalikan 200 + status ok", async () => {
    health = await startHealthServer({ port: 0, version: "0.1.0-test" });
    const res = await fetch(`http://127.0.0.1:${health.port}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "ok", service: "worker", version: "0.1.0-test" });
    expect(typeof body.uptimeSeconds).toBe("number");
  });

  it("route lain mengembalikan 404", async () => {
    health = await startHealthServer({ port: 0, version: "0.1.0-test" });
    const res = await fetch(`http://127.0.0.1:${health.port}/admin`);
    expect(res.status).toBe(404);
  });

  it("runShutdown menjalankan hook LIFO dan menghormati timeout", async () => {
    const order: string[] = [];
    registerShutdownHook(async () => {
      order.push("first-registered");
    });
    registerShutdownHook(async () => {
      order.push("second-registered");
    });
    const clean = await runShutdown(1000);
    expect(clean).toBe(true);
    expect(order).toEqual(["second-registered", "first-registered"]);

    registerShutdownHook(() => new Promise(() => undefined));
    const timedOut = await runShutdown(20);
    expect(timedOut).toBe(false);
  });
});
