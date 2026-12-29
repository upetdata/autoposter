import { PRESIGN_GET_TTL_SECONDS } from "@autoposter/core";
import { getObjectStream, headObject, presignGet } from "@autoposter/storage";
import { MetaClient } from "./client";
import { MetaApiError } from "./errors";
import { uploadVideoResumable } from "./video-upload";

export interface PublishMedia {
  kind: "IMAGE" | "VIDEO";
  storageKey: string;
  mimeType?: string;
  sizeBytes?: number;
}

export interface PublishPageContentInput {
  pageId: string;
  accessToken: string;
  caption: string;
  media?: PublishMedia[];
}

export interface PublishResult {
  externalPostId: string;
  permalinkUrl: string;
}

export interface PublishPageContentDeps {
  client?: MetaClient;
  presignGetFn?: typeof presignGet;
  getObjectStreamFn?: typeof getObjectStream;
  headObjectFn?: typeof headObject;
}

interface MetaIdResponse {
  id?: unknown;
  post_id?: unknown;
  photo_id?: unknown;
  video_id?: unknown;
}

function pickId(data: MetaIdResponse, prefer: string[] = ["id", "post_id", "photo_id", "video_id"]): string | null {
  const record = data as Record<string, unknown>;
  for (const key of prefer) {
    const value = record[key];
    if (typeof value === "string" && value !== "") return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function requireId(data: MetaIdResponse, prefer?: string[]): string {
  const id = pickId(data, prefer);
  if (!id) {
    throw new MetaApiError("Respons Meta tidak berisi ID publikasi.", { requestSent: true });
  }
  return id;
}

function toResult(externalPostId: string): PublishResult {
  return {
    externalPostId,
    permalinkUrl: `https://www.facebook.com/${externalPostId}`,
  };
}

function assertValidInput(input: PublishPageContentInput): void {
  if (input.pageId.trim() === "") {
    throw new MetaApiError("pageId wajib diisi.", { requestSent: false });
  }
  if (input.accessToken.trim() === "") {
    throw new MetaApiError("accessToken wajib diisi.", { requestSent: false });
  }
}

function assertSupportedMedia(media: PublishMedia[]): void {
  const images = media.filter((item) => item.kind === "IMAGE");
  const videos = media.filter((item) => item.kind === "VIDEO");
  if (images.length > 0 && videos.length > 0) {
    throw new MetaApiError("V1 tidak mendukung campuran gambar dan video dalam satu konten.", {
      httpStatus: 400,
      requestSent: true,
    });
  }
  if (videos.length > 1) {
    throw new MetaApiError("V1 hanya mendukung satu video per konten.", {
      httpStatus: 400,
      requestSent: true,
    });
  }
}

async function signMediaUrl(
  storageKey: string,
  deps: PublishPageContentDeps,
): Promise<string> {
  const presign = deps.presignGetFn ?? presignGet;
  return presign({ key: storageKey, expiresIn: PRESIGN_GET_TTL_SECONDS });
}

async function publishText(
  client: MetaClient,
  input: PublishPageContentInput,
): Promise<PublishResult> {
  const data = await client.request<MetaIdResponse>(
    `/${encodeURIComponent(input.pageId)}/feed`,
    {
      method: "POST",
      accessToken: input.accessToken,
      body: { message: input.caption },
    },
  );
  return toResult(requireId(data));
}

async function publishSinglePhoto(
  client: MetaClient,
  input: PublishPageContentInput,
  media: PublishMedia,
  deps: PublishPageContentDeps,
): Promise<PublishResult> {
  const url = await signMediaUrl(media.storageKey, deps);
  const form = new FormData();
  form.append("url", url);
  if (input.caption !== "") form.append("caption", input.caption);
  const data = await client.request<MetaIdResponse>(
    `/${encodeURIComponent(input.pageId)}/photos`,
    {
      method: "POST",
      accessToken: input.accessToken,
      formData: form,
    },
  );
  return toResult(requireId(data));
}

async function publishMultiPhoto(
  client: MetaClient,
  input: PublishPageContentInput,
  media: PublishMedia[],
  deps: PublishPageContentDeps,
): Promise<PublishResult> {
  const photoIds: string[] = [];
  for (const item of media) {
    const url = await signMediaUrl(item.storageKey, deps);
    const form = new FormData();
    form.append("url", url);
    form.append("published", "false");
    const data = await client.request<MetaIdResponse>(
      `/${encodeURIComponent(input.pageId)}/photos`,
      {
        method: "POST",
        accessToken: input.accessToken,
        formData: form,
      },
    );
    photoIds.push(requireId(data, ["id", "photo_id"]));
  }

  const feedForm = new FormData();
  if (input.caption !== "") feedForm.append("message", input.caption);
  photoIds.forEach((photoId, index) => {
    feedForm.append(
      `attached_media[${index}]`,
      JSON.stringify({ media_fbid: photoId }),
    );
  });
  const data = await client.request<MetaIdResponse>(
    `/${encodeURIComponent(input.pageId)}/feed`,
    {
      method: "POST",
      accessToken: input.accessToken,
      formData: feedForm,
    },
  );
  return toResult(requireId(data));
}

/**
 * Publikasi konten ke Halaman Facebook: teks/tautan, 1 foto, multi-foto,
 * atau 1 video resumable. V1 tidak mencampur gambar dan video.
 */
export async function publishPageContent(
  input: PublishPageContentInput,
  deps: PublishPageContentDeps = {},
): Promise<PublishResult> {
  assertValidInput(input);
  const media = input.media ?? [];
  assertSupportedMedia(media);

  const client = deps.client ?? new MetaClient();
  if (media.length === 0) {
    return publishText(client, input);
  }

  const video = media.find((item) => item.kind === "VIDEO");
  if (video) {
    const videoId = await uploadVideoResumable(
      {
        pageId: input.pageId,
        accessToken: input.accessToken,
        storageKey: video.storageKey,
        caption: input.caption,
        fileSize: video.sizeBytes,
        mimeType: video.mimeType,
      },
      {
        client,
        getObjectStreamFn: deps.getObjectStreamFn,
        headObjectFn: deps.headObjectFn,
      },
    );
    return toResult(videoId);
  }

  if (media.length === 1) {
    return publishSinglePhoto(client, input, media[0]!, deps);
  }
  return publishMultiPhoto(client, input, media, deps);
}
