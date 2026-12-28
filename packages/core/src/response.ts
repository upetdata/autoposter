import { ERROR_DEFINITIONS, isAppError, type ErrorCode } from "./errors";

export interface ErrorBody {
  error: {
    code: string;
    message: string;
    correlationId: string;
    details?: unknown;
  };
}

export interface ErrorHttpResponse {
  status: number;
  body: ErrorBody;
}

export type ErrorLogger = (entry: {
  correlationId: string;
  error: unknown;
  code: string;
}) => void;

const defaultLogger: ErrorLogger = ({ correlationId, error, code }) => {
  console.error(
    JSON.stringify({
      level: "error",
      msg: "request_failed",
      correlationId,
      code,
      name: error instanceof Error ? error.name : typeof error,
      // stack hanya di log internal, tidak pernah dikirim ke klien
      stack: error instanceof Error ? error.stack : undefined,
    }),
  );
};

/** Ubah error apa pun menjadi respons HTTP standar. Detail error tak dikenal hanya di-log. */
export function toErrorResponse(
  error: unknown,
  correlationId: string,
  log: ErrorLogger = defaultLogger,
): ErrorHttpResponse {
  if (isAppError(error)) {
    return {
      status: error.httpStatus,
      body: {
        error: {
          code: error.code,
          message: error.message,
          correlationId,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      },
    };
  }

  log({ correlationId, error, code: "INTERNAL_ERROR" });
  return {
    status: 500,
    body: {
      error: {
        code: "INTERNAL_ERROR",
        message: ERROR_DEFINITIONS.INTERNAL_ERROR.message,
        correlationId,
      },
    },
  };
}

export interface ActionError {
  code: string;
  message: string;
  correlationId?: string;
  details?: unknown;
}

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ActionError };

export function actionOk<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function actionError(
  error: unknown,
  correlationId?: string,
  log?: ErrorLogger,
): { ok: false; error: ActionError } {
  if (isAppError(error)) {
    return {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(correlationId ? { correlationId } : {}),
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    };
  }
  const id = correlationId ?? "unknown";
  (log ?? defaultLogger)({ correlationId: id, error, code: "INTERNAL_ERROR" });
  return {
    ok: false,
    error: {
      code: "INTERNAL_ERROR" satisfies ErrorCode,
      message: ERROR_DEFINITIONS.INTERNAL_ERROR.message,
      ...(correlationId ? { correlationId } : {}),
    },
  };
}

export function isActionOk<T>(
  result: ActionResult<T>,
): result is { ok: true; data: T } {
  return result.ok;
}

export function mapErrorStatus(code: ErrorCode): number {
  return ERROR_DEFINITIONS[code].httpStatus;
}
