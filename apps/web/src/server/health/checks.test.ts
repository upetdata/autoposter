import { describe, expect, it } from "vitest";
import { checkDatabase, checkRedis } from "./checks";

describe("web health checks", () => {
  it("checkDatabase sukses dan timeout", async () => {
    expect(await checkDatabase({ run: async () => true })).toBe("ok");
    expect(
      await checkDatabase({
        run: () => new Promise((r) => setTimeout(r, 100)),
        timeoutMs: 10,
      }),
    ).toBe("error");
  });

  it("checkRedis sukses dan error", async () => {
    expect(await checkRedis({ run: async () => "PONG" })).toBe("ok");
    expect(
      await checkRedis({
        run: async () => {
          throw new Error();
        },
      }),
    ).toBe("error");
  });
});
