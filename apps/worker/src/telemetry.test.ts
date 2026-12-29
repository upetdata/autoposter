import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { withCorrelationId } from "@autoposter/core";
import {
  createWorkerSentryOptions,
  installProcessErrorHandlers,
  scrubBreadcrumb,
  scrubSensitiveEvent,
} from "./telemetry";
import { buildJobContext, runJobWithContext } from "./job-context";

describe("worker telemetry T-62", () => {
  it("opsi Sentry: PII mati, sampling produksi 10%, non-produksi 0, tanpa DSN tetap aman", () => {
    const dev = createWorkerSentryOptions({ nodeEnv: "development" });
    expect(dev.dsn).toBeUndefined();
    expect(dev.sendDefaultPii).toBe(false);
    expect(dev.tracesSampleRate).toBe(0);

    const prod = createWorkerSentryOptions({
      dsn: "https://key@example.ingest.sentry.io/1",
      nodeEnv: "production",
      environment: "production",
      release: "1.2.3",
    });
    expect(prod.tracesSampleRate).toBe(0.1);
    expect(prod.sendDefaultPii).toBe(false);
    expect(prod.environment).toBe("production");
    expect(prod.release).toBe("1.2.3");
  });

  it("beforeSend menghapus header/body/extra sensitif dan menambah tag correlationId", async () => {
    const options = createWorkerSentryOptions();
    const event = await options.beforeSend?.(
      {
        request: {
          headers: {
            Authorization: "Bearer secret",
            Cookie: "session=secret",
            "x-safe": "ok",
          },
          data: { password: "secret", token: "secret", access_token: "secret", ok: 1 },
        },
        extra: { secret: "secret", nested: { refreshToken: "secret", keep: true } },
      } as never,
      {},
    );
    const parsed = event as {
      request?: { headers?: Record<string, string>; data?: Record<string, unknown> };
      extra?: { nested?: unknown };
    };
    const json = JSON.stringify(event);
    expect(json).not.toContain("secret");
    expect(json).not.toContain("Authorization");
    expect(json).not.toContain("Cookie");
    expect(parsed.request?.headers?.["x-safe"]).toBe("ok");
    expect(parsed.request?.data?.ok).toBe(1);
    expect(parsed.extra?.nested).toEqual({ keep: true });
    expect(() => scrubSensitiveEvent({} as never, "job_1")).not.toThrow();
    expect(scrubBreadcrumb({ data: { password: "secret", ok: 1 } }).data).toEqual({
      ok: 1,
    });
  });

  it("error handler log + flush 2 detik lalu exit 1", async () => {
    const emitter = new EventEmitter();
    const exit = vi.fn();
    const flushed: number[] = [];
    const logged: unknown[][] = [];
    const fakeLogger = {
      error: (...args: unknown[]) => {
        logged.push(args);
      },
    } as never;
    const off = installProcessErrorHandlers({
      exit,
      flush: async (ms) => {
        flushed.push(ms);
        return true;
      },
      logger: fakeLogger,
      target: emitter as unknown as NodeJS.Process,
    });
    emitter.emit("unhandledRejection", new Error("boom"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(logged.length).toBe(1);
    expect(flushed).toEqual([2_000]);
    expect(exit).toHaveBeenCalledWith(1);
    off();
  });

  it("job context membawa correlationId, jobId, queueName, workspaceId/scheduleId", async () => {
    const job = {
      id: "42",
      attemptsMade: 1,
      data: { scheduleId: "sched-1", workspaceId: "ws-1" },
    };
    const context = buildJobContext(job, "publish-page");
    expect(context).toEqual({
      correlationId: "job_42_2",
      jobId: "42",
      queueName: "publish-page",
      attempt: 2,
      workspaceId: "ws-1",
      scheduleId: "sched-1",
    });

    const got = await withCorrelationId("outer", () =>
      runJobWithContext(job, "publish-page", async ({ logger, context: ctx }) => {
        expect(ctx.correlationId).toBe("job_42_2");
        return Boolean(logger);
      }),
    );
    expect(got).toBe(true);
  });
});
