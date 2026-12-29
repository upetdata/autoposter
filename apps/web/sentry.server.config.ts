import * as Sentry from "@sentry/nextjs";
import { getCorrelationId } from "@autoposter/core";
import { createSentryOptions } from "./src/lib/sentry-config";

const dsn = process.env.SENTRY_DSN;
if (dsn) {
  Sentry.init(createSentryOptions({ dsn, getCorrelationId }));
}
