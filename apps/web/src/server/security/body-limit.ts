import { AppError } from "@autoposter/core";

export const MAX_JSON_BODY_BYTES = 1024 * 1024;

export interface ReadJsonBodyOptions {
  maxBytes?: number;
  allowEmpty?: boolean;
}

function tooLarge(): AppError {
  return new AppError("PAYLOAD_TOO_LARGE", {
    httpStatus: 413,
    message: "Ukuran body melebihi batas 1 MB.",
  });
}

async function readTextWithLimit(request: Request, maxBytes: number): Promise<string> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const length = Number(contentLength);
    if (Number.isFinite(length) && length > maxBytes) throw tooLarge();
  }

  if (!request.body) {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw tooLarge();
    return text;
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/** Baca body JSON dengan batas 1 MB sebelum parsing (413 PAYLOAD_TOO_LARGE). */
export async function readJsonBody(
  request: Request,
  options: ReadJsonBodyOptions = {},
): Promise<unknown> {
  const text = await readTextWithLimit(request, options.maxBytes ?? MAX_JSON_BODY_BYTES);
  if (text.trim() === "") {
    if (options.allowEmpty) return {};
    throw new AppError("VALIDATION_ERROR", { message: "Body harus berupa JSON yang valid." });
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AppError("VALIDATION_ERROR", { message: "Body harus berupa JSON yang valid." });
  }
}
