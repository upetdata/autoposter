import { getEnv } from "@autoposter/config";
import { createMetaApiError, MetaApiError, parseRetryAfter } from "./errors";
import type {
  MetaApiHost,
  MetaClientOptions,
  MetaFetch,
  MetaGraphErrorDetail,
  MetaRequestOptions,
} from "./types";

export const META_GRAPH_BASE = "https://graph.facebook.com";
export const META_GRAPH_VIDEO_BASE = "https://graph-video.facebook.com";
export const META_CONNECT_TIMEOUT_MS = 10_000;
export const META_READ_TIMEOUT_MS = 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Ambil detail error Graph API `{ error: {...} }` tanpa pernah menyentuh token/secret. */
export function extractGraphError(value: unknown): MetaGraphErrorDetail | undefined {
  if (!isRecord(value) || !isRecord(value.error)) return undefined;
  const detail = value.error;
  if (typeof detail.message !== "string") return undefined;
  return {
    message: detail.message,
    type: typeof detail.type === "string" ? detail.type : undefined,
    code: typeof detail.code === "number" ? detail.code : undefined,
    error_subcode: typeof detail.error_subcode === "number" ? detail.error_subcode : undefined,
    fbtrace_id: typeof detail.fbtrace_id === "string" ? detail.fbtrace_id : undefined,
  };
}

function parseJson(text: string): unknown {
  if (text.trim() === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function buildUrl(
  baseUrl: string,
  path: string,
  query: MetaRequestOptions["query"],
  accessToken: string | undefined,
): URL {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${baseUrl}${normalizedPath}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null) continue;
    url.searchParams.set(key, String(value));
  }
  if (accessToken) url.searchParams.set("access_token", accessToken);
  return url;
}

type FailurePhase = "connecting" | "reading";

export class MetaClient {
  private readonly fetchImpl?: MetaFetch;
  private readonly graphVersion?: string;
  private readonly connectTimeoutMs: number;
  private readonly readTimeoutMs: number;

  constructor(options: MetaClientOptions = {}) {
    this.fetchImpl = options.fetchImpl;
    this.graphVersion = options.graphVersion;
    this.connectTimeoutMs = options.connectTimeoutMs ?? META_CONNECT_TIMEOUT_MS;
    this.readTimeoutMs = options.readTimeoutMs ?? META_READ_TIMEOUT_MS;
  }

  get version(): string {
    return this.graphVersion ?? getEnv("common").META_GRAPH_VERSION;
  }

  baseUrl(host: MetaApiHost = "graph"): string {
    const root = host === "video" ? META_GRAPH_VIDEO_BASE : META_GRAPH_BASE;
    return `${root}/${this.version}`;
  }

  /** Panggil Graph API; token hanya dikirim ke Meta dan tidak pernah dimasukkan ke error/log. */
  async request<T>(path: string, options: MetaRequestOptions = {}): Promise<T> {
    const fetchImpl = this.fetchImpl ?? globalThis.fetch;
    if (typeof fetchImpl !== "function") {
      throw new Error("fetch tidak tersedia untuk MetaClient.");
    }

    const url = buildUrl(
      this.baseUrl(options.host),
      path,
      options.query,
      options.accessToken,
    );
    const headers: Record<string, string> = { accept: "application/json" };
    let payload: BodyInit | undefined;
    if (options.formData) {
      payload = options.formData;
    } else if (options.body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(options.body);
    }
    const method =
      options.method ?? (options.formData || options.body !== undefined ? "POST" : "GET");

    const controller = new AbortController();
    let phase: FailurePhase = "connecting";
    let abortedByTimeout: FailurePhase | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const armTimeout = (nextPhase: FailurePhase, ms: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        abortedByTimeout = nextPhase;
        controller.abort();
      }, ms);
    };

    try {
      armTimeout("connecting", this.connectTimeoutMs);
      const response = await fetchImpl(url.toString(), {
        method,
        headers,
        body: payload,
        signal: controller.signal,
      });
      if (timer) clearTimeout(timer);
      phase = "reading";
      armTimeout("reading", this.readTimeoutMs);
      const text = await response.text();
      if (timer) clearTimeout(timer);

      const parsed = parseJson(text);
      const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));
      const graphError = extractGraphError(parsed);
      if (!response.ok || graphError) {
        throw createMetaApiError(
          graphError?.message ?? `Meta Graph API mengembalikan HTTP ${response.status}.`,
          graphError,
          {
            httpStatus: response.status,
            ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
            requestSent: true,
          },
        );
      }
      return parsed as T;
    } catch (error) {
      if (timer) clearTimeout(timer);
      if (error instanceof MetaApiError) throw error;

      const timedOut = abortedByTimeout !== null || controller.signal.aborted;
      if (phase === "connecting") {
        const message = timedOut
          ? "Koneksi ke Meta timeout."
          : "Gagal terhubung ke Meta sebelum request terkirim.";
        throw new MetaApiError(message, { requestSent: false, cause: error });
      }
      const message = timedOut
        ? "Waktu baca respons Meta habis setelah request terkirim."
        : "Koneksi ke Meta terputus setelah request terkirim.";
      throw new MetaApiError(message, { requestSent: true, cause: error });
    }
  }
}
