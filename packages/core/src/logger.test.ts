import { describe, expect, it } from "vitest";
import { REDACTED, createLogger, getCorrelationId, withCorrelationId } from "./logger";

function captureLogger(service = "test-service") {
  const chunks: string[] = [];
  const logger = createLogger(service, {
    level: "info",
    destination: {
      write(chunk: string) {
        chunks.push(chunk);
        return true;
      },
    },
  });
  return {
    logger,
    output: () => chunks.join(""),
  };
}

describe("logger T-62", () => {
  it("menulis JSON dengan base field service/env/version", () => {
    const { logger, output } = captureLogger("worker");
    logger.info({ event: "started" }, "worker ready");
    const parsed = JSON.parse(output().trim());
    expect(parsed.msg).toBe("worker ready");
    expect(parsed.service).toBe("worker");
    expect(parsed.env).toBe(process.env.NODE_ENV ?? "development");
    expect(parsed.version).toBe(process.env.APP_VERSION ?? "0.1.0");
    expect(parsed.event).toBe("started");
  });

  it("meredaksi kredensial top-level dan bersarang tanpa membocorkan nilai", () => {
    const { logger, output } = captureLogger();
    logger.info(
      {
        password: "secret-password",
        token: "secret-token",
        accessToken: "secret-access-token",
        access_token: "secret-access-token-2",
        refreshToken: "secret-refresh-token",
        secret: "secret-value",
        appSecret: "secret-app",
        apiKey: "secret-api-key",
        user: {
          password: "nested-password",
          token: "nested-token",
          profile: { secret: "deep-secret", accessToken: "deep-access-token" },
        },
        req: {
          headers: {
            authorization: "Bearer secret-bearer",
            cookie: "session=secret-cookie",
          },
        },
        res: { headers: { "set-cookie": "session=secret-set-cookie" } },
        "set-cookie": "session=secret-top-cookie",
      },
      "request",
    );
    const text = output();
    for (const leaked of [
      "secret-password",
      "secret-token",
      "secret-access-token",
      "secret-refresh-token",
      "secret-value",
      "secret-app",
      "secret-api-key",
      "nested-password",
      "nested-token",
      "deep-secret",
      "deep-access-token",
      "secret-bearer",
      "secret-cookie",
      "secret-set-cookie",
      "secret-top-cookie",
    ]) {
      expect(text).not.toContain(leaked);
    }
    expect(text).toContain(REDACTED);
    const parsed = JSON.parse(text.trim());
    expect(parsed.password).toBe(REDACTED);
    expect(parsed.user.password).toBe(REDACTED);
    expect(parsed.user.profile.secret).toBe(REDACTED);
    expect(parsed.req.headers.authorization).toBe(REDACTED);
    expect(parsed.req.headers.cookie).toBe(REDACTED);
  });

  it("menyisipkan correlationId dari AsyncLocalStorage ke log dan child logger", async () => {
    const { logger, output } = captureLogger();
    expect(getCorrelationId()).toBeUndefined();
    await withCorrelationId("req_abc", async () => {
      expect(getCorrelationId()).toBe("req_abc");
      logger.info({ step: 1 }, "inside");
      logger.child({ jobId: "job-1" }).warn({ step: 2 }, "child");
      await Promise.resolve();
      logger.info({ step: 3 }, "after-await");
    });
    const parsed = output()
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(parsed).toHaveLength(3);
    expect(parsed.every((entry) => entry.correlationId === "req_abc")).toBe(true);
    expect(parsed[1].jobId).toBe("job-1");
    expect(getCorrelationId()).toBeUndefined();
  });
});
