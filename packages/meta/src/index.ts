/**
 * @autoposter/meta — server-only. Jangan impor dari komponen "use client";
 * paket ini memegang pemanggilan Graph API dan token Meta.
 */
export {
  MetaClient,
  META_CONNECT_TIMEOUT_MS,
  META_GRAPH_BASE,
  META_GRAPH_VIDEO_BASE,
  META_READ_TIMEOUT_MS,
  extractGraphError,
} from "./client";
export {
  MetaApiError,
  classifyMetaError,
  createMetaApiError,
  parseRetryAfter,
  type MetaApiErrorOptions,
} from "./errors";
export {
  META_ERROR_FIXTURES,
  createMockMetaClient,
  createMockResponse,
  mockGraphErrorBody,
  type MockMetaClientResult,
  type MetaErrorFixtures,
  type MockMetaRequestInfo,
  type MockMetaResponse,
} from "./mock";
export type {
  MetaApiHost,
  MetaClientOptions,
  MetaErrorCategory,
  MetaFetch,
  MetaGraphErrorBody,
  MetaGraphErrorDetail,
  MetaQuery,
  MetaQueryValue,
  MetaRequestOptions,
} from "./types";
