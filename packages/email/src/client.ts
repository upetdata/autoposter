import { getEnv } from "@autoposter/config";
import { AppError } from "@autoposter/core";
import { Resend } from "resend";

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Format `<event-type>/<entity-id>`, diteruskan ke Resend agar retry tidak mengirim dobel. */
  idempotencyKey?: string;
}

export interface SendEmailResult {
  id: string;
}

const IDEMPOTENCY_KEY_PATTERN = /^[a-z][a-z0-9-]*\/[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+)*$/;

let resendClient: Resend | null = null;

function getResend(): Resend {
  if (!resendClient) {
    const { RESEND_API_KEY } = getEnv("common");
    resendClient = new Resend(RESEND_API_KEY);
  }
  return resendClient;
}

/** Kirim satu email lewat Resend. Melempar AppError(UPSTREAM_ERROR) bila Resend gagal. */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  if (input.idempotencyKey !== undefined) {
    if (
      input.idempotencyKey.length > 256 ||
      !IDEMPOTENCY_KEY_PATTERN.test(input.idempotencyKey)
    ) {
      throw new AppError("VALIDATION_ERROR", {
        message: "idempotencyKey harus berformat <event-type>/<entity-id>.",
      });
    }
  }

  const { EMAIL_FROM } = getEnv("common");
  const { data, error } = await getResend().emails.send(
    {
      from: EMAIL_FROM,
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
    },
    input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined,
  );

  if (error || !data) {
    throw new AppError("UPSTREAM_ERROR", {
      message: "Email gagal dikirim. Coba lagi nanti.",
      details: { statusCode: error?.statusCode ?? null },
    });
  }

  return { id: data.id };
}
