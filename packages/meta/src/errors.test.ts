import { describe, expect, it, vi } from "vitest";
import {
  META_ERROR_FIXTURES,
  MetaApiError,
  MetaClient,
  classifyMetaError,
  createMockMetaClient,
  createMockResponse,
  parseRetryAfter,
  type MetaFetch,
} from "./index";

describe("classifyMetaError & MetaApiError", () => {
  it("memetakan AUTH untuk code 190/10/200/102 dan HTTP 401", () => {
    for (const code of [190, 10, 200, 102]) {
      expect(classifyMetaError(new MetaApiError("auth", { code, requestSent: true }))).toBe("AUTH");
    }
    expect(
      classifyMetaError(new MetaApiError("unauthorized", { httpStatus: 401, requestSent: true })),
    ).toBe("AUTH");
  });

  it("memetakan RETRYABLE untuk 5xx, 429, rate limit Meta, dan jaringan sebelum terkirim", () => {
    expect(
      classifyMetaError(new MetaApiError("server", { httpStatus: 503, requestSent: true })),
    ).toBe("RETRYABLE");
    expect(
      classifyMetaError(new MetaApiError("too many", { httpStatus: 429, requestSent: true })),
    ).toBe("RETRYABLE");
    for (const code of [4, 17, 32, 613]) {
      expect(
        classifyMetaError(
          new MetaApiError("rate limit", { httpStatus: 400, code, requestSent: true }),
        ),
      ).toBe("RETRYABLE");
    }
    expect(classifyMetaError(new MetaApiError("network", { requestSent: false }))).toBe(
      "RETRYABLE",
    );
    expect(classifyMetaError(new TypeError("fetch failed"))).toBe("RETRYABLE");
  });

  it("memetakan PERMANENT untuk error validasi/kebijakan/Halaman nonaktif", () => {
    expect(
      classifyMetaError(
        new MetaApiError("bad format", {
          httpStatus: 400,
          code: 100,
          subcode: 1404006,
          requestSent: true,
        }),
      ),
    ).toBe("PERMANENT");
    expect(
      classifyMetaError(new MetaApiError("policy", { httpStatus: 403, requestSent: true })),
    ).toBe("PERMANENT");
  });

  it("memetakan UNCERTAIN untuk timeout/putus setelah request terkirim", () => {
    expect(classifyMetaError(new MetaApiError("read timeout", { requestSent: true }))).toBe(
      "UNCERTAIN",
    );
  });

  it("parseRetryAfter mendukung detik bulat dan HTTP-date", () => {
    expect(parseRetryAfter("30")).toBe(30);
    expect(parseRetryAfter(" 0 ")).toBe(0);
    expect(parseRetryAfter(undefined)).toBeUndefined();
    expect(parseRetryAfter("")).toBeUndefined();
    expect(parseRetryAfter("bukan-angka")).toBeUndefined();
    const now = Date.UTC(2026, 11, 28, 10, 0, 0);
    expect(parseRetryAfter("Mon, 28 Dec 2026 10:01:30 GMT", now)).toBe(90);
    expect(parseRetryAfter("Mon, 28 Dec 2026 09:59:00 GMT", now)).toBe(0);
  });
});

describe("MetaClient request", () => {
  it("mengirim query, body JSON, token, dan memakai graph version", async () => {
    const fetchImpl = vi.fn<MetaFetch>(async () =>
      createMockResponse({ body: { id: "post-1" } }),
    );
    const client = new MetaClient({ fetchImpl, graphVersion: "v27.0" });
    const result = await client.request<{ id: string }>("/123/posts", {
      method: "POST",
      query: { fields: "id,name", limit: 10, skip: undefined },
      body: { message: "Halo" },
      accessToken: "secret-token",
    });

    expect(result).toEqual({ id: "post-1" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchImpl.mock.calls[0]!;
    const url = new URL(calledUrl);
    expect(url.origin).toBe("https://graph.facebook.com");
    expect(url.pathname).toBe("/v27.0/123/posts");
    expect(url.searchParams.get("fields")).toBe("id,name");
    expect(url.searchParams.get("limit")).toBe("10");
    expect(url.searchParams.has("skip")).toBe(false);
    expect(url.searchParams.get("access_token")).toBe("secret-token");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ message: "Halo" }));
    expect((init?.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("memakai host graph-video untuk unggah video dan FormData tanpa content-type JSON", async () => {
    const fetchImpl = vi.fn<MetaFetch>(async () =>
      createMockResponse({ body: { id: "video-1" } }),
    );
    const client = new MetaClient({ fetchImpl, graphVersion: "v27.0" });
    const formData = new FormData();
    formData.set("description", "caption");
    await client.request("/page-1/videos", { host: "video", formData });

    const [calledUrl, init] = fetchImpl.mock.calls[0]!;
    expect(calledUrl.startsWith("https://graph-video.facebook.com/v27.0/page-1/videos")).toBe(true);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(formData);
    expect((init?.headers as Record<string, string>)["content-type"]).toBeUndefined();
  });

  it("mem-parse error Graph API + Retry-After, tanpa membocorkan token", async () => {
    const fetchImpl = vi.fn<MetaFetch>(async () =>
      createMockResponse({
        status: 429,
        headers: { "retry-after": "30" },
        body: {
          error: {
            message: "Application request limit reached",
            type: "OAuthException",
            code: 4,
            error_subcode: 123,
            fbtrace_id: "trace-1",
          },
        },
      }),
    );
    const client = new MetaClient({ fetchImpl, graphVersion: "v27.0" });
    const error = await client
      .request("/me", { accessToken: "rahasia-token" })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MetaApiError);
    const metaError = error as MetaApiError;
    expect(metaError.httpStatus).toBe(429);
    expect(metaError.code).toBe(4);
    expect(metaError.subcode).toBe(123);
    expect(metaError.fbtraceId).toBe("trace-1");
    expect(metaError.retryAfterSeconds).toBe(30);
    expect(metaError.requestSent).toBe(true);
    expect(classifyMetaError(metaError)).toBe("RETRYABLE");
    expect(metaError.message).not.toContain("rahasia-token");
    expect(JSON.stringify(metaError)).not.toContain("rahasia-token");
    expect(metaError.toJSON()).not.toHaveProperty("accessToken");
  });

  it("throw untuk respons 200 yang tetap berisi error Graph API", async () => {
    const fetchImpl = vi.fn<MetaFetch>(async () =>
      createMockResponse({ status: 200, body: META_ERROR_FIXTURES.permanent.body }),
    );
    const client = new MetaClient({ fetchImpl, graphVersion: "v27.0" });
    await expect(client.request("/me")).rejects.toMatchObject({
      name: "MetaApiError",
      code: 100,
      subcode: 1404006,
      requestSent: true,
    });
  });

  it("timeout connect: batalkan request, requestSent false, RETRYABLE", async () => {
    let observedSignal: AbortSignal | null | undefined;
    const fetchImpl: MetaFetch = (_url, init) => {
      observedSignal = init.signal;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    };
    const client = new MetaClient({
      fetchImpl,
      graphVersion: "v27.0",
      connectTimeoutMs: 5,
      readTimeoutMs: 100,
    });
    const error = await client.request("/me").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MetaApiError);
    const metaError = error as MetaApiError;
    expect(metaError.requestSent).toBe(false);
    expect(metaError.httpStatus).toBeNull();
    expect(classifyMetaError(metaError)).toBe("RETRYABLE");
    expect(observedSignal?.aborted).toBe(true);
  });

  it("timeout baca setelah header diterima: requestSent true, UNCERTAIN", async () => {
    let observedSignal: AbortSignal | null | undefined;
    const fetchImpl: MetaFetch = async (_url, init) => {
      observedSignal = init.signal;
      const fakeResponse = {
        ok: true,
        status: 200,
        headers: new Headers(),
        text: () =>
          new Promise<string>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      };
      return fakeResponse as unknown as Response;
    };
    const client = new MetaClient({
      fetchImpl,
      graphVersion: "v27.0",
      connectTimeoutMs: 50,
      readTimeoutMs: 5,
    });
    const error = await client.request("/me").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MetaApiError);
    const metaError = error as MetaApiError;
    expect(metaError.requestSent).toBe(true);
    expect(metaError.httpStatus).toBeNull();
    expect(classifyMetaError(metaError)).toBe("UNCERTAIN");
    expect(observedSignal?.aborted).toBe(true);
  });

  it("error jaringan sebelum terkirim menjadi RETRYABLE", async () => {
    const fetchImpl: MetaFetch = async () => {
      throw new TypeError("fetch failed");
    };
    const client = new MetaClient({ fetchImpl, graphVersion: "v27.0" });
    const error = await client.request("/me").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MetaApiError);
    expect((error as MetaApiError).requestSent).toBe(false);
    expect(classifyMetaError(error)).toBe("RETRYABLE");
  });
});

describe("mock Meta client & fixture", () => {
  it("mengembalikan sukses lalu error sesuai antrean tanpa memanggil fetch global", async () => {
    const globalFetch = vi.spyOn(globalThis, "fetch");
    const { client, calls } = createMockMetaClient(
      [META_ERROR_FIXTURES.success, META_ERROR_FIXTURES.auth],
      { graphVersion: "v27.0" },
    );

    const ok = await client.request<{ data: Array<{ id: string }> }>("/me/accounts", {
      accessToken: "token-rahasia",
      query: { fields: "id,name" },
    });
    expect(ok.data[0]).toMatchObject({ id: "page-1" });

    const error = await client
      .request("/me/accounts", { accessToken: "token-rahasia" })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MetaApiError);
    expect(classifyMetaError(error)).toBe("AUTH");
    expect((error as MetaApiError).code).toBe(190);
    expect((error as MetaApiError).subcode).toBe(463);
    expect(classifyMetaError(await client.request("/x").catch((e: unknown) => e))).toBe("AUTH");

    expect(globalFetch).not.toHaveBeenCalled();
    expect(calls).toHaveLength(3);
    expect(calls[0]!.url).not.toContain("token-rahasia");
    expect(calls[0]!.query).toEqual({ fields: "id,name", access_token: "[redacted]" });
    globalFetch.mockRestore();
  });
});
