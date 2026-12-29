import * as Sentry from "@sentry/nextjs";
import { createSentryOptions } from "./src/lib/sentry-config";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN ?? process.env.SENTRY_DSN;
if (dsn) {
  Sentry.init(createSentryOptions({ dsn }));
}
