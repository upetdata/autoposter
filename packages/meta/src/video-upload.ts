import { MetaClient } from "./client";
import { MetaApiError } from "./errors";
import { getObjectStream, headObject } from "@autoposter/storage";

const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024;

interface VideoStartResponse {
  upload_session_id?: unknown;
  start_offset?: unknown;
  end_offset?: unknown;
}

interface VideoTransferResponse {
  start_offset?: unknown;
  end_offset?: unknown;
}

interface VideoFinishResponse {
  video_id?: unknown;
  id?: unknown;
  post_id?: unknown;
}

export interface UploadVideoInput {
  pageId: string;
  accessToken: string;
  storageKey: string;
  caption: string;
  fileSize?: number;
  mimeType?: string;
}

export interface UploadVideoDeps {
  client?: MetaClient;
  getObjectStreamFn?: typeof getObjectStream;
  headObjectFn?: typeof headObject;
}

function parseOffset(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function pickVideoId(data: VideoFinishResponse): string | null {
  for (const value of [data.video_id, data.id, data.post_id]) {
    if (typeof value === "string" && value !== "") return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

class ByteReader {
  private readonly iterator: AsyncIterator<unknown>;
  private pending: Buffer = Buffer.alloc(0);
  private done = false;

  constructor(stream: AsyncIterable<unknown>) {
    this.iterator = stream[Symbol.asyncIterator]();
  }

  async read(length: number): Promise<Buffer> {
    while (this.pending.length < length && !this.done) {
      const next = await this.iterator.next();
      if (next.done) {
        this.done = true;
        break;
      }
      const value = next.value;
      const buffer = Buffer.isBuffer(value)
        ? value
        : Buffer.from(value as Uint8Array);
      this.pending = this.pending.length > 0 ? Buffer.concat([this.pending, buffer]) : buffer;
    }
    if (this.pending.length < length) {
      throw new MetaApiError("Ukuran stream video lebih kecil dari file_size.", {
        requestSent: false,
      });
    }
    const chunk = this.pending.subarray(0, length);
    this.pending = this.pending.subarray(length);
    return chunk;
  }
}

/**
 * Resumable upload video ke `/{pageId}/videos` (start -> transfer per chunk -> finish).
 * Chunk dibaca bertahap dari stream R2 agar file besar tidak dimuat sekaligus.
 */
export async function uploadVideoResumable(
  input: UploadVideoInput,
  deps: UploadVideoDeps = {},
): Promise<string> {
  const client = deps.client ?? new MetaClient();
  const getObjectStreamFn = deps.getObjectStreamFn ?? getObjectStream;
  const headObjectFn = deps.headObjectFn ?? headObject;
  const pageId = input.pageId.trim();
  if (pageId === "") {
    throw new MetaApiError("pageId wajib diisi.", { requestSent: false });
  }
  const accessToken = input.accessToken;
  if (accessToken.trim() === "") {
    throw new MetaApiError("accessToken wajib diisi.", { requestSent: false });
  }

  let fileSize = input.fileSize;
  if (fileSize === undefined || !Number.isInteger(fileSize) || fileSize < 1) {
    const head = await headObjectFn(input.storageKey);
    if (!head.exists || !head.contentLength || head.contentLength < 1) {
      throw new MetaApiError("Ukuran file video tidak ditemukan di storage.", {
        requestSent: false,
      });
    }
    fileSize = head.contentLength;
  }

  const stream = await getObjectStreamFn(input.storageKey);
  const reader = new ByteReader(stream as AsyncIterable<unknown>);
  const path = `/${encodeURIComponent(pageId)}/videos`;
  const mimeType = input.mimeType ?? "video/mp4";

  const startForm = new FormData();
  startForm.append("upload_phase", "start");
  startForm.append("file_size", String(fileSize));
  const started = await client.request<VideoStartResponse>(path, {
    host: "video",
    method: "POST",
    accessToken,
    formData: startForm,
  });
  const sessionId =
    typeof started.upload_session_id === "string" || typeof started.upload_session_id === "number"
      ? String(started.upload_session_id)
      : "";
  if (sessionId === "") {
    throw new MetaApiError("Respons start upload video tidak berisi upload_session_id.", {
      requestSent: true,
    });
  }

  let readerOffset = 0;
  let currentStart = Math.max(0, parseOffset(started.start_offset) ?? 0);
  if (currentStart > 0) {
    if (currentStart >= fileSize) {
      throw new MetaApiError("Offset awal upload video tidak valid.", { requestSent: true });
    }
    await reader.read(currentStart);
    readerOffset = currentStart;
  }
  let endOffset = parseOffset(started.end_offset) ?? Math.min(fileSize - 1, DEFAULT_CHUNK_SIZE - 1);

  while (currentStart < fileSize) {
    const fallbackEnd = Math.min(fileSize - 1, currentStart + DEFAULT_CHUNK_SIZE - 1);
    const effectiveEnd = Math.min(Math.max(endOffset, currentStart), fileSize - 1);
    const chunkEnd = Number.isFinite(effectiveEnd) ? effectiveEnd : fallbackEnd;
    const chunkLength = chunkEnd - currentStart + 1;
    const chunk = await reader.read(chunkLength);
    readerOffset = chunkEnd + 1;

    const transferForm = new FormData();
    transferForm.append("upload_phase", "transfer");
    transferForm.append("upload_session_id", sessionId);
    transferForm.append("start_offset", String(currentStart));
    transferForm.append("end_offset", String(chunkEnd));
    transferForm.append(
      "video_file_chunk",
      new Blob([new Uint8Array(chunk)], { type: mimeType }),
      "chunk.bin",
    );
    const transferred = await client.request<VideoTransferResponse>(path, {
      host: "video",
      method: "POST",
      accessToken,
      formData: transferForm,
    });

    const serverStart = parseOffset(transferred.start_offset);
    const nextStart = Math.max(serverStart ?? chunkEnd + 1, chunkEnd + 1);
    if (nextStart >= fileSize) break;
    if (nextStart > readerOffset) {
      await reader.read(nextStart - readerOffset);
      readerOffset = nextStart;
    }
    currentStart = nextStart;
    const serverEnd = parseOffset(transferred.end_offset);
    endOffset = serverEnd ?? Math.min(fileSize - 1, currentStart + DEFAULT_CHUNK_SIZE - 1);
  }

  const finishForm = new FormData();
  finishForm.append("upload_phase", "finish");
  finishForm.append("upload_session_id", sessionId);
  finishForm.append("description", input.caption);
  const finished = await client.request<VideoFinishResponse>(path, {
    host: "video",
    method: "POST",
    accessToken,
    formData: finishForm,
  });
  const videoId = pickVideoId(finished);
  if (!videoId) {
    throw new MetaApiError("Respons finish upload video tidak berisi ID video.", {
      requestSent: true,
    });
  }
  return videoId;
}
