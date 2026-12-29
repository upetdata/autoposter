import { describe, expect, it } from "vitest";
import { createSentryOptions, scrubBreadcrumb, scrubSensitiveEvent } from "./sentry-config";

describe("sentry web config T-62", () => {
  it("no-op tanpa DSN dan opsi PII/sampling sesuai spec", () => {
    const withoutDsn = createSentryOptions({ nodeEnv: "development" });
    expect(withoutDsn.dsn).toBeUndefined();
    expect(withoutDsn.sendDefaultPii).toBe(false);
    expect(withoutDsn.tracesSampleRate).toBe(0);

    const production = createSentryOptions({
      dsn: "https://key@example.ingest.sentry.io/1",
      nodeEnv: "production",
      environment: "production",
      release: "1.2.3",
    });
    expect(production.environment).toBe("production");
    expect(production.release).toBe("1.2.3");
    expect(production.tracesSampleRate).toBe(0.1);
    expect(production.sendDefaultPii).toBe(false);

    const testEnv = createSentryOptions({ nodeEnv: "test" });
    expect(testEnv.tracesSampleRate).toBe(0);
  });

  it("beforeSend menghapus header, body, extra sensitif dan menambah tag correlationId", async () => {
    const options = createSentryOptions({ getCorrelationId: () => "req_abc" });
    const event = await options.beforeSend?.(
      {
        request: {
          headers: {
            Authorization: "Bearer secret",
            Cookie: "session=secret",
            "Set-Cookie": "session=secret",
            "x-safe": "ok",
          },
          data: {
            password: "secret",
            token: "secret",
            access_token: "secret",
            secret: "secret",
            name: "Budi",
            nested: { password: "secret", safe: 1 },
          },
        },
        extra: {
          token: "secret",
          error: "boom",
          nested: { accessToken: "secret", password: "secret", ok: true },
        },
        tags: { existing: "1" },
      } as never,
      {},
    );

    const parsed = event as {
      request?: { headers?: Record<string, string>; data?: Record<string, unknown> };
      extra?: Record<string, unknown>;
      tags?: Record<string, string>;
    };
    const json = JSON.stringify(event);
    expect(json).not.toContain("secret");
    expect(json).not.toContain("Authorization");
    expect(json).not.toContain("Cookie");
    expect(json).not.toContain("password");
    expect(parsed.request?.headers?.["x-safe"]).toBe("ok");
    expect(parsed.request?.data?.name).toBe("Budi");
    expect(parsed.extra?.error).toBe("boom");
    expect(parsed.tags).toEqual({ existing: "1", correlationId: "req_abc" });
  });

  it("beforeBreadcrumb menghapus data sensitif", () => {
    const crumb = scrubBreadcrumb({
      category: "http",
      data: {
        authorization: "Bearer secret",
        token: "secret",
        password: "secret",
        url: "/api/ok",
      },
    });
    const json = JSON.stringify(crumb);
    expect(json).not.toContain("secret");
    expect((crumb.data as Record<string, unknown>).url).toBe("/api/ok");
  });

  it("scrubSensitiveEvent menangani event tanpa request/extra", () => {
    expect(() => scrubSensitiveEvent({} as never)).not.toThrow();
  });
});
