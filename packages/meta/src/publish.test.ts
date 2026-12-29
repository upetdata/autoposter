import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  MetaApiError,
  MetaClient,
  classifyMetaError,
  publishPageContent,
  uploadVideoResumable,
  type PublishMedia,
} from "./index";
import type { MetaFetch } from "./types";

interface CapturedCall {
  url: URL;
  init: RequestInit;
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function makeClient(
  handler: (call: CapturedCall & { index: number }) => Response | Promise<Response>,
) {
  const calls: CapturedCall[] = [];
  const fetchImpl = vi.fn<MetaFetch>(async (input, init) => {
    const call = { url: new URL(input), init };
    calls.push(call);
    return handler({ ...call, index: calls.length - 1 });
  });
  return {
    client: new MetaClient({ fetchImpl, graphVersion: "v27.0" }),
    calls,
    fetchImpl,
  };
}

async function formEntries(init: RequestInit): Promise<Map<string, FormDataEntryValue>> {
  if (!(init.body instanceof FormData)) {
    throw new Error("Body bukan FormData");
  }
  return new Map(init.body.entries());
}

async function formText(
  entries: Map<string, FormDataEntryValue>,
  key: string,
): Promise<string> {
  const value = entries.get(key);
  if (typeof value === "string") return value;
  if (value instanceof Blob) return value.text();
  return "";
}

function image(storageKey: string): PublishMedia {
  return { kind: "IMAGE", storageKey };
}

describe("publishPageContent", () => {
  it("teks/tautan memanggil POST /{pageId}/feed dengan message = caption", async () => {
    const { client, calls } = makeClient(() => jsonResponse({ id: "post-123" }));
    const result = await publishPageContent(
      {
        pageId: "pg-1",
        accessToken: "token-page",
        caption: "Halo https://example.test",
      },
      { client },
    );

    expect(result).toEqual({
      externalPostId: "post-123",
      permalinkUrl: "https://www.facebook.com/post-123",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.hostname).toBe("graph.facebook.com");
    expect(calls[0]!.url.pathname).toBe("/v27.0/pg-1/feed");
    expect(calls[0]!.url.searchParams.get("access_token")).toBe("token-page");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      message: "Halo https://example.test",
    });
  });

  it("1 foto memanggil /photos dengan signed GET URL R2 TTL ≤ 15 menit dan caption", async () => {
    const presignGetFn = vi.fn(
      async (input: { key: string; expiresIn?: number }) =>
        `https://r2.example/${input.key}?sig=abc&ttl=${input.expiresIn}`,
    );
    const { client, calls } = makeClient(() => jsonResponse({ id: "photo-post-1" }));
    const result = await publishPageContent(
      {
        pageId: "pg-1",
        accessToken: "token-page",
        caption: "Caption foto",
        media: [image("ws/1/foto.jpg")],
      },
      { client, presignGetFn },
    );

    expect(presignGetFn).toHaveBeenCalledTimes(1);
    const presignInput = presignGetFn.mock.calls[0]![0];
    expect(presignInput.key).toBe("ws/1/foto.jpg");
    expect(presignInput.expiresIn).toBeGreaterThan(0);
    expect(presignInput.expiresIn).toBeLessThanOrEqual(15 * 60);

    expect(result.externalPostId).toBe("photo-post-1");
    expect(result.permalinkUrl).toBe("https://www.facebook.com/photo-post-1");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.pathname).toBe("/v27.0/pg-1/photos");
    const form = await formEntries(calls[0]!.init);
    expect(form.get("url")).toBe(
      `https://r2.example/ws/1/foto.jpg?sig=abc&ttl=${presignInput.expiresIn}`,
    );
    expect(form.get("caption")).toBe("Caption foto");
  });

  it("multi-foto upload /photos published=false berurutan lalu /feed dengan attached_media", async () => {
    const presignGetFn = vi.fn(
      async (input: { key: string; expiresIn?: number }) =>
        `https://r2.example/${input.key}?ttl=${input.expiresIn}`,
    );
    const { client, calls } = makeClient(({ index }) => {
      if (index === 0) return jsonResponse({ id: "photo-1" });
      if (index === 1) return jsonResponse({ id: "photo-2" });
      return jsonResponse({ id: "post-multi" });
    });

    const result = await publishPageContent(
      {
        pageId: "pg-1",
        accessToken: "token-page",
        caption: "Dua foto",
        media: [image("ws/1/a.jpg"), image("ws/1/b.jpg")],
      },
      { client, presignGetFn },
    );

    expect(result.externalPostId).toBe("post-multi");
    expect(calls).toHaveLength(3);
    expect(calls[0]!.url.pathname).toBe("/v27.0/pg-1/photos");
    expect(calls[1]!.url.pathname).toBe("/v27.0/pg-1/photos");
    expect(calls[2]!.url.pathname).toBe("/v27.0/pg-1/feed");
    const firstPhoto = await formEntries(calls[0]!.init);
    const secondPhoto = await formEntries(calls[1]!.init);
    expect(firstPhoto.get("url")).toBe("https://r2.example/ws/1/a.jpg?ttl=900");
    expect(firstPhoto.get("published")).toBe("false");
    expect(firstPhoto.has("caption")).toBe(false);
    expect(secondPhoto.get("url")).toBe("https://r2.example/ws/1/b.jpg?ttl=900");
    expect(secondPhoto.get("published")).toBe("false");

    const feed = await formEntries(calls[2]!.init);
    expect(feed.get("message")).toBe("Dua foto");
    expect(feed.get("attached_media[0]")).toBe(JSON.stringify({ media_fbid: "photo-1" }));
    expect(feed.get("attached_media[1]")).toBe(JSON.stringify({ media_fbid: "photo-2" }));
  });

  it("1 video menjalankan start -> transfer per chunk dari stream R2 -> finish", async () => {
    const stream = Readable.from([
      Buffer.from("012"),
      Buffer.from("345"),
      Buffer.from("6789"),
    ]);
    const getObjectStreamFn = vi.fn(async () => stream);
    const headObjectFn = vi.fn(async () => ({
      exists: true,
      contentLength: 10,
      contentType: "video/mp4",
    }));
    const responses = [
      jsonResponse({ upload_session_id: "sess-1", start_offset: "0", end_offset: "3" }),
      jsonResponse({ start_offset: "4", end_offset: "7" }),
      jsonResponse({ start_offset: "8", end_offset: "9" }),
      jsonResponse({ start_offset: "10", end_offset: "10" }),
      jsonResponse({ video_id: "video-123" }),
    ];
    const { client, calls } = makeClient(({ index }) => responses[index]!);

    const result = await publishPageContent(
      {
        pageId: "pg-1",
        accessToken: "token-page",
        caption: "Caption video",
        media: [{ kind: "VIDEO", storageKey: "ws/1/video.mp4", mimeType: "video/mp4" }],
      },
      { client, getObjectStreamFn, headObjectFn },
    );

    expect(result).toEqual({
      externalPostId: "video-123",
      permalinkUrl: "https://www.facebook.com/video-123",
    });
    expect(getObjectStreamFn).toHaveBeenCalledWith("ws/1/video.mp4");
    expect(headObjectFn).toHaveBeenCalledWith("ws/1/video.mp4");
    expect(calls).toHaveLength(5);
    for (const call of calls) {
      expect(call.url.hostname).toBe("graph-video.facebook.com");
      expect(call.url.pathname).toBe("/v27.0/pg-1/videos");
    }

    const start = await formEntries(calls[0]!.init);
    expect(start.get("upload_phase")).toBe("start");
    expect(start.get("file_size")).toBe("10");

    const transfers = await Promise.all(
      calls.slice(1, 4).map((call) => formEntries(call.init)),
    );
    const chunks = await Promise.all(
      transfers.map((form) => formText(form, "video_file_chunk")),
    );
    expect(chunks).toEqual(["0123", "4567", "89"]);
    expect(transfers[0]!.get("start_offset")).toBe("0");
    expect(transfers[0]!.get("end_offset")).toBe("3");
    expect(transfers[1]!.get("start_offset")).toBe("4");
    expect(transfers[1]!.get("end_offset")).toBe("7");
    expect(transfers[2]!.get("start_offset")).toBe("8");
    expect(transfers[2]!.get("end_offset")).toBe("9");
    for (const transfer of transfers) {
      expect(transfer.get("upload_phase")).toBe("transfer");
      expect(transfer.get("upload_session_id")).toBe("sess-1");
      expect(transfer.get("video_file_chunk")).toBeTruthy();
    }

    const finish = await formEntries(calls[4]!.init);
    expect(finish.get("upload_phase")).toBe("finish");
    expect(finish.get("upload_session_id")).toBe("sess-1");
    expect(finish.get("description")).toBe("Caption video");
  });

  it("menolak campuran gambar dan video", async () => {
    const { client, calls } = makeClient(() => jsonResponse({ id: "x" }));
    await expect(
      publishPageContent(
        {
          pageId: "pg-1",
          accessToken: "token-page",
          caption: "Campur",
          media: [image("ws/1/a.jpg"), { kind: "VIDEO", storageKey: "ws/1/v.mp4" }],
        },
        { client },
      ),
    ).rejects.toMatchObject({ requestSent: true, httpStatus: 400 });
    expect(calls).toHaveLength(0);
  });
});

describe("uploadVideoResumable error classification", () => {
  it("gagal terhubung sebelum request terkirim di fase start: RETRYABLE, requestSent=false", async () => {
    const fetchImpl = vi.fn<MetaFetch>(async () => {
      throw new Error("ECONNREFUSED");
    });
    const client = new MetaClient({ fetchImpl, graphVersion: "v27.0" });
    const error = await uploadVideoResumable(
      {
        pageId: "pg-1",
        accessToken: "token-page",
        storageKey: "ws/1/v.mp4",
        caption: "Caption",
        fileSize: 4,
      },
      {
        client,
        getObjectStreamFn: async () => Readable.from([Buffer.from("0123")]),
      },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MetaApiError);
    expect((error as MetaApiError).requestSent).toBe(false);
    expect(classifyMetaError(error)).toBe("RETRYABLE");
  });

  it("koneksi putus saat transfer setelah request terkirim: UNCERTAIN, requestSent=true", async () => {
    const { client } = makeClient(({ index }) => {
      if (index === 0) {
        return jsonResponse({
          upload_session_id: "sess-1",
          start_offset: "0",
          end_offset: "3",
        });
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => {
          throw new Error("socket hang up");
        },
      } as unknown as Response;
    });
    const error = await uploadVideoResumable(
      {
        pageId: "pg-1",
        accessToken: "token-page",
        storageKey: "ws/1/v.mp4",
        caption: "Caption",
        fileSize: 4,
      },
      {
        client,
        getObjectStreamFn: async () => Readable.from([Buffer.from("0123")]),
      },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MetaApiError);
    expect((error as MetaApiError).requestSent).toBe(true);
    expect(classifyMetaError(error)).toBe("UNCERTAIN");
  });

  it("HTTP 400 di fase finish: PERMANENT, requestSent=true", async () => {
    const { client } = makeClient(({ index }) => {
      if (index === 0) {
        return jsonResponse({
          upload_session_id: "sess-1",
          start_offset: "0",
          end_offset: "1",
        });
      }
      if (index === 1) return jsonResponse({ start_offset: "2", end_offset: "2" });
      return jsonResponse(
        { error: { message: "Invalid description", type: "GraphMethodException", code: 100 } },
        400,
      );
    });
    const error = await uploadVideoResumable(
      {
        pageId: "pg-1",
        accessToken: "token-page",
        storageKey: "ws/1/v.mp4",
        caption: "Caption",
        fileSize: 2,
      },
      {
        client,
        getObjectStreamFn: async () => Readable.from([Buffer.from("01")]),
      },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MetaApiError);
    expect((error as MetaApiError).httpStatus).toBe(400);
    expect((error as MetaApiError).requestSent).toBe(true);
    expect(classifyMetaError(error)).toBe("PERMANENT");
  });
});

describe("publishPageContent error classification", () => {
  it("HTTP 429 rate limit: RETRYABLE dengan Retry-After", async () => {
    const presignGetFn = vi.fn(async () => "https://r2.example/a.jpg?sig=1");
    const { client } = makeClient(() =>
      jsonResponse(
        { error: { message: "Application request limit reached", code: 4 } },
        429,
        { "retry-after": "30" },
      ),
    );
    const error = await publishPageContent(
      {
        pageId: "pg-1",
        accessToken: "token-page",
        caption: "Foto",
        media: [image("ws/1/a.jpg")],
      },
      { client, presignGetFn },
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MetaApiError);
    expect((error as MetaApiError).requestSent).toBe(true);
    expect((error as MetaApiError).httpStatus).toBe(429);
    expect((error as MetaApiError).retryAfterSeconds).toBe(30);
    expect(classifyMetaError(error)).toBe("RETRYABLE");
  });
});
