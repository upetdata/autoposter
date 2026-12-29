import OpenAI from "openai";
import { AppError } from "@autoposter/core";
import { getEnv } from "@autoposter/config";
import { buildCaptionPrompt } from "./prompt";
import {
  CAPTION_VARIATIONS_JSON_SCHEMA,
  captionVariationsResponseSchema,
  generateCaptionsInputSchema,
  type CaptionVariation,
  type GenerateCaptionsInput,
} from "./schema";

export const AI_REQUEST_TIMEOUT_MS = 30_000;
export const AI_MAX_RETRIES = 1;

export type AiErrorKind =
  | "TIMEOUT"
  | "SERVER"
  | "CONNECTION"
  | "CLIENT"
  | "INVALID_RESPONSE"
  | "UNKNOWN";

const AI_ERROR_MESSAGES: Record<AiErrorKind, string> = {
  TIMEOUT: "Pembuatan caption melebihi batas waktu.",
  SERVER: "Layanan AI sedang bermasalah. Coba lagi nanti.",
  CONNECTION: "Tidak dapat terhubung ke layanan AI. Coba lagi nanti.",
  CLIENT: "Permintaan ke layanan AI tidak valid.",
  INVALID_RESPONSE: "Respons layanan AI tidak valid.",
  UNKNOWN: "Gagal membuat caption. Coba lagi nanti.",
};

/** Error AI terklasifikasi; timeout/5xx/koneksi retryable, 4xx dan respons rusak tidak. */
export class AiError extends AppError {
  readonly kind: AiErrorKind;
  readonly retryable: boolean;
  readonly status?: number;

  constructor(kind: AiErrorKind, options: { message?: string; status?: number } = {}) {
    super(kind === "TIMEOUT" ? "AI_TIMEOUT" : "AI_GENERATION_FAILED", {
      message: options.message ?? AI_ERROR_MESSAGES[kind],
    });
    this.name = "AiError";
    this.kind = kind;
    this.retryable = kind === "TIMEOUT" || kind === "SERVER" || kind === "CONNECTION";
    this.status = options.status;
  }
}

export function isAiError(error: unknown): error is AiError {
  return error instanceof AiError;
}

function readErrorName(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "name" in error) {
    const name = (error as { name?: unknown }).name;
    return typeof name === "string" ? name : undefined;
  }
  return undefined;
}

function readErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function readErrorStatus(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { status?: unknown }).status;
    return typeof status === "number" ? status : undefined;
  }
  return undefined;
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof OpenAI.APIConnectionTimeoutError) return true;
  const name = readErrorName(error);
  if (name === "APIConnectionTimeoutError" || name === "TimeoutError") return true;
  const code = readErrorCode(error);
  return code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT";
}

function isConnectionError(error: unknown): boolean {
  if (error instanceof OpenAI.APIConnectionError) return true;
  const name = readErrorName(error);
  return name === "APIConnectionError" || name === "FetchError";
}

/** Petakan error OpenAI/SDK/network ke AiError yang bisa diputuskan retry atau tidak. */
export function classifyAiError(error: unknown): AiError {
  if (error instanceof AiError) return error;
  if (isTimeoutError(error)) return new AiError("TIMEOUT");

  const status = readErrorStatus(error);
  if (typeof status === "number" && status >= 500) {
    return new AiError("SERVER", { status });
  }
  if (typeof status === "number" && status >= 400) {
    return new AiError("CLIENT", { status });
  }
  if (isConnectionError(error)) return new AiError("CONNECTION");
  return new AiError("UNKNOWN");
}

export type CaptionAiClient = Pick<OpenAI, "responses">;

export function createOpenAIClient(options: { apiKey?: string } = {}): OpenAI {
  const apiKey = options.apiKey ?? getEnv("web").OPENAI_API_KEY;
  return new OpenAI({
    apiKey,
    timeout: AI_REQUEST_TIMEOUT_MS,
    maxRetries: AI_MAX_RETRIES,
  });
}

export interface GenerateCaptionsOptions {
  /** Client kustom untuk test/mock; default memakai OpenAI SDK nyata. */
  client?: CaptionAiClient;
  /** Override model; default dari env AI_MODEL. */
  model?: string;
}

export interface CaptionUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface GenerateCaptionsResult {
  variations: CaptionVariation[];
  usage: CaptionUsage;
  model: string;
}

export async function generateCaptions(
  input: GenerateCaptionsInput,
  options: GenerateCaptionsOptions = {},
): Promise<GenerateCaptionsResult> {
  const parsed = generateCaptionsInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", { details: parsed.error.flatten() });
  }
  const data = parsed.data;
  const client = options.client ?? createOpenAIClient();
  const model = options.model ?? getEnv("web").AI_MODEL;
  const images = data.images ?? [];

  const body: OpenAI.Responses.ResponseCreateParamsNonStreaming = {
    model,
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: buildCaptionPrompt(data) },
          ...images.map((imageUrl) => ({
            type: "input_image" as const,
            image_url: imageUrl,
            detail: "auto" as const,
          })),
        ],
      },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "caption_variations",
        strict: true,
        schema: CAPTION_VARIATIONS_JSON_SCHEMA,
      },
    },
    store: false,
  };

  let response: Awaited<ReturnType<CaptionAiClient["responses"]["create"]>>;
  try {
    response = await client.responses.create(body);
  } catch (error) {
    throw classifyAiError(error);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(response.output_text);
  } catch {
    throw new AiError("INVALID_RESPONSE");
  }
  const result = captionVariationsResponseSchema.safeParse(raw);
  if (!result.success) {
    throw new AiError("INVALID_RESPONSE");
  }

  const usage = response.usage;
  return {
    variations: result.data.variations,
    usage: {
      promptTokens: usage?.input_tokens ?? 0,
      completionTokens: usage?.output_tokens ?? 0,
      totalTokens: usage?.total_tokens ?? 0,
    },
    model: response.model ?? model,
  };
}
