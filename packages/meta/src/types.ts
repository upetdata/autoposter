export type MetaErrorCategory = "AUTH" | "RETRYABLE" | "PERMANENT" | "UNCERTAIN";

export type MetaApiHost = "graph" | "video";

export type MetaQueryValue = string | number | boolean | null | undefined;

export type MetaQuery = Record<string, MetaQueryValue>;

export interface MetaGraphErrorDetail {
  message: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  fbtrace_id?: string;
}

export interface MetaGraphErrorBody {
  error: MetaGraphErrorDetail;
}

export interface MetaRequestOptions {
  method?: string;
  query?: MetaQuery;
  body?: unknown;
  accessToken?: string;
  formData?: FormData;
  /** Host Graph API standar atau graph-video (unggah video). Default: graph. */
  host?: MetaApiHost;
}

export type MetaFetch = (input: string, init: RequestInit) => Promise<Response>;

export interface MetaClientOptions {
  fetchImpl?: MetaFetch;
  graphVersion?: string;
  connectTimeoutMs?: number;
  readTimeoutMs?: number;
}
