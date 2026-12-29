import { UnrecoverableError } from "bullmq";
import { emailJobSchema } from "@autoposter/queue";
import { sendEmail } from "@autoposter/email";

function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, msg, ...extra }));
}

export function maskEmail(email: string): string {
  const [name, domain, ...rest] = email.split("@");
  if (!name || !domain || rest.length > 0) return "***";
  const maskedName = name.length <= 2 ? "***" : `${name.slice(0, 2)}***`;
  return `${maskedName}@${domain}`;
}

function extractStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as {
    statusCode?: unknown;
    status?: unknown;
    details?: { statusCode?: unknown; status?: unknown };
  };
  const raw =
    candidate.statusCode ??
    candidate.status ??
    candidate.details?.statusCode ??
    candidate.details?.status;
  if (typeof raw === "number") return raw;
  if (typeof raw === "string" && /^\d{3}$/.test(raw)) return Number(raw);
  return null;
}

function isPermanentFailure(error: unknown): boolean {
  if (error instanceof UnrecoverableError) return true;
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (code === "VALIDATION_ERROR") return true;
  }
  const status = extractStatus(error);
  if (status !== null) return status >= 400 && status < 500 && status !== 429;
  if (error instanceof Error) {
    const match = error.message.match(/\b([45]\d\d)\b/);
    if (match) {
      const code = Number(match[1]);
      return code >= 400 && code < 500 && code !== 429;
    }
  }
  return false;
}

export async function runSendEmail(jobData: unknown): Promise<void> {
  const parsed = emailJobSchema.safeParse(jobData);
  if (!parsed.success) {
    log("warn", "email_invalid_payload", { issueCount: parsed.error.issues.length });
    throw new UnrecoverableError("Invalid email job payload");
  }

  const job = parsed.data;
  const maskedTo = maskEmail(job.to);

  try {
    await sendEmail({
      to: job.to,
      subject: job.subject,
      html: job.html,
      text: job.text ?? job.html.replace(/<[^>]*>/g, ""),
      idempotencyKey: job.idempotencyKey,
    });
    log("info", "email_sent", { to: maskedTo });
  } catch (error) {
    const err = error instanceof Error ? error : new Error("Email delivery failed");
    const status = extractStatus(error);
    const permanent = isPermanentFailure(error);

    log("error", "email_send_failed", {
      to: maskedTo,
      error: err.name,
      status,
      permanent,
    });

    if (permanent) {
      throw new UnrecoverableError(
        status ? `Permanent email failure (${status})` : "Permanent email failure",
      );
    }
    throw error;
  }
}
