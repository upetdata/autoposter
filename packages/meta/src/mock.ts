import { MetaClient } from "./client";
import type { MetaClientOptions, MetaFetch, MetaGraphErrorBody } from "./types";

export interface MockMetaResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface MockMetaRequestInfo {
  method: string;
  /** URL tanpa parameter access_token agar aman ditampilkan di log test. */
  url: string;
  query: Record<string, string>;
}

export interface MockMetaClientResult {
  client: MetaClient;
  calls: MockMetaRequestInfo[];
}

export interface MetaErrorFixtures {
  success: MockMetaResponse;
  auth: MockMetaResponse;
  rateLimit: MockMetaResponse;
  permanent: MockMetaResponse;
}

/** Fixture respons Graph API untuk test tanpa memanggil Meta sungguhan. */
export const META_ERROR_FIXTURES: MetaErrorFixtures = {
  success: {
    status: 200,
    body: { data: [{ id: "page-1", name: "Halaman Uji" }] },
  },
  auth: {
    status: 400,
    body: {
      error: {
        message: "Error validating access token: Session has expired.",
        type: "OAuthException",
        code: 190,
        error_subcode: 463,
        fbtrace_id: "fixture-auth",
      },
    },
  },
  rateLimit: {
    status: 429,
    headers: { "retry-after": "30" },
    body: {
      error: {
        message: "Application request limit reached",
        type: "OAuthException",
        code: 4,
        fbtrace_id: "fixture-rate",
      },
    },
  },
  permanent: {
    status: 400,
    body: {
      error: {
        message: "Media format is not supported.",
        type: "GraphMethodException",
        code: 100,
        error_subcode: 1404006,
        fbtrace_id: "fixture-permanent",
      },
    },
  },
};

export function createMockResponse(response: MockMetaResponse): Response {
  const status = response.status ?? 200;
  const headers = new Headers({
    "content-type": "application/json",
    ...(response.headers ?? {}),
  });
  const body = response.body === undefined ? null : JSON.stringify(response.body);
  return new Response(body, { status, headers });
}

const SENSITIVE_QUERY_KEYS = new Set([
  "access_token",
  "client_secret",
  "fb_exchange_token",
  "code",
]);

function sanitizeUrl(rawUrl: string): { url: string; query: Record<string, string> } {
  const parsed = new URL(rawUrl);
  for (const key of SENSITIVE_QUERY_KEYS) {
    if (parsed.searchParams.has(key)) parsed.searchParams.set(key, "[redacted]");
  }
  const query: Record<string, string> = {};
  for (const [key, value] of parsed.searchParams.entries()) query[key] = value;
  return { url: parsed.toString(), query };
}

/**
 * Mock MetaClient: setiap pemanggilan mengambil respons berikutnya dari antrean
 * (default sukses). Mencatat request yang aman ditampilkan (tanpa token).
 */
export function createMockMetaClient(
  responses: MockMetaResponse | MockMetaResponse[] = META_ERROR_FIXTURES.success,
  options: Omit<MetaClientOptions, "fetchImpl"> = {},
): MockMetaClientResult {
  const queue = Array.isArray(responses) ? [...responses] : [responses];
  const calls: MockMetaRequestInfo[] = [];
  const fetchImpl: MetaFetch = async (input, init) => {
    const { url, query } = sanitizeUrl(input);
    calls.push({ method: init.method ?? "GET", url, query });
    if (queue.length === 0) throw new Error("Mock MetaClient: respons antrean habis.");
    const next = queue.length === 1 ? queue[0] : queue.shift();
    return createMockResponse(next ?? META_ERROR_FIXTURES.success);
  };
  const client = new MetaClient({ ...options, fetchImpl });
  return { client, calls };
}

export function mockGraphErrorBody(message = "Fake error"): MetaGraphErrorBody {
  return { error: { message, type: "OAuthException", code: 190, fbtrace_id: "mock-trace" } };
}
