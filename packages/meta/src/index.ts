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
  META_ACCOUNTS_PAGE_FIELDS,
  META_ACCOUNTS_PAGE_LIMIT,
  META_CAN_CREATE_CONTENT_TASK,
  META_OAUTH_DIALOG_BASE,
  META_OAUTH_SCOPES,
  META_PAGE_INFO_FIELDS,
  getMetaOAuthConfig,
  type MetaOAuthConfig,
} from "./constants";
export {
  buildLoginUrl,
  exchangeCodeForLongLivedUserToken,
  getMe,
  parseOAuthCallbackError,
  type BuildLoginUrlInput,
  type ExchangeCodeInput,
  type LongLivedUserToken,
  type MeInfo,
  type MetaOAuthCallbackParams,
} from "./oauth";
export {
  getPageInfo,
  listManagedPages,
  type GetPageInfoInput,
  type ManagedPage,
  type PageInfo,
} from "./pages";
export {
  MetaApiError,
  classifyMetaError,
  createMetaApiError,
  parseRetryAfter,
  type MetaApiErrorOptions,
} from "./errors";
export {
  META_WEBHOOK_SIGNATURE_HEADER,
  parseMetaWebhookPayload,
  verifyMetaWebhookSignature,
  type MetaWebhookEvent,
  type MetaWebhookVerifyInput,
} from "./webhook";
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
export {
  publishPageContent,
  type PublishMedia,
  type PublishPageContentDeps,
  type PublishPageContentInput,
  type PublishResult,
} from "./publish";
export {
  uploadVideoResumable,
  type UploadVideoDeps,
  type UploadVideoInput,
} from "./video-upload";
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
