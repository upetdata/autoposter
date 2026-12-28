/**
 * @autoposter/ai — server-only. Jangan impor dari komponen "use client";
 * paket ini memanggil OpenAI API dengan API key server.
 */
export {
  AI_MAX_RETRIES,
  AI_REQUEST_TIMEOUT_MS,
  AiError,
  classifyAiError,
  createOpenAIClient,
  generateCaptions,
  isAiError,
  type AiErrorKind,
  type CaptionAiClient,
  type CaptionUsage,
  type GenerateCaptionsOptions,
  type GenerateCaptionsResult,
} from "./client";
export { buildCaptionPrompt } from "./prompt";
export {
  CAPTION_VARIATIONS_JSON_SCHEMA,
  captionVariationSchema,
  captionVariationsResponseSchema,
  generateCaptionsInputSchema,
  type CaptionVariation,
  type CaptionVariationsResponse,
  type GenerateCaptionsInput,
} from "./schema";
