import { describe, expect, it } from "vitest";
import { registerShutdownHook, runShutdown } from "./lifecycle";

describe("lifecycle", () => {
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
