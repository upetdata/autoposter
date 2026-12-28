import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getEnv } from "@autoposter/config";
import { PRESIGN_GET_TTL_SECONDS, PRESIGN_PUT_TTL_SECONDS } from "@autoposter/core";

export interface PresignPutInput {
  key: string;
  contentType: string;
  contentLength: number;
  expiresIn?: number;
}

export interface PresignGetInput {
  key: string;
  expiresIn?: number;
}

export interface HeadObjectResult {
  exists: boolean;
  contentLength: number | null;
  contentType: string | null;
}

let s3Client: S3Client | null = null;

function getS3(): S3Client {
  if (!s3Client) {
    const env = getEnv("common");
    s3Client = new S3Client({
      region: "auto",
      endpoint: env.R2_ENDPOINT,
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return s3Client;
}

function getBucket(): string {
  return getEnv("common").R2_BUCKET;
}

function assertExpiresIn(expiresIn: number, max: number): void {
  if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > max) {
    throw new RangeError(`expiresIn harus bilangan bulat 1..${max} detik.`);
  }
}

function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    candidate.$metadata?.httpStatusCode === 404 ||
    candidate.name === "NotFound" ||
    candidate.name === "NoSuchKey" ||
    candidate.Code === "NotFound" ||
    candidate.Code === "NoSuchKey"
  );
}

/** Presigned PUT langsung ke R2. Content-Type & Content-Length ikut ditandatangani. */
export async function presignPut(input: PresignPutInput): Promise<string> {
  const expiresIn = input.expiresIn ?? PRESIGN_PUT_TTL_SECONDS;
  assertExpiresIn(expiresIn, PRESIGN_PUT_TTL_SECONDS);
  if (!Number.isSafeInteger(input.contentLength) || input.contentLength < 1) {
    throw new RangeError("contentLength harus bilangan bulat positif.");
  }
  if (!input.contentType.trim()) {
    throw new RangeError("contentType wajib diisi.");
  }
  const command = new PutObjectCommand({
    Bucket: getBucket(),
    Key: input.key,
    ContentType: input.contentType,
    ContentLength: input.contentLength,
  });
  return getSignedUrl(getS3(), command, {
    expiresIn,
    signableHeaders: new Set(["content-type", "content-length"]),
  });
}

/** Signed GET berumur pendek; default 15 menit. */
export async function presignGet(input: PresignGetInput): Promise<string> {
  const expiresIn = input.expiresIn ?? PRESIGN_GET_TTL_SECONDS;
  assertExpiresIn(expiresIn, PRESIGN_GET_TTL_SECONDS);
  const command = new GetObjectCommand({
    Bucket: getBucket(),
    Key: input.key,
  });
  return getSignedUrl(getS3(), command, { expiresIn });
}

/** HEAD objek; objek yang tidak ada mengembalikan exists=false. */
export async function headObject(key: string): Promise<HeadObjectResult> {
  try {
    const result = await getS3().send(
      new HeadObjectCommand({ Bucket: getBucket(), Key: key }),
    );
    return {
      exists: true,
      contentLength: result.ContentLength ?? null,
      contentType: result.ContentType ?? null,
    };
  } catch (error) {
    if (isNotFound(error)) {
      return { exists: false, contentLength: null, contentType: null };
    }
    throw error;
  }
}

/** Stream objek untuk worker (mis. upload video ke Meta). */
export async function getObjectStream(key: string): Promise<Readable> {
  const result = await getS3().send(new GetObjectCommand({ Bucket: getBucket(), Key: key }));
  const body = result.Body;
  if (!body) {
    throw new Error("Objek media tidak memiliki body.");
  }
  if (typeof (body as Readable).pipe === "function") {
    return body as Readable;
  }
  if (typeof (body as any).getReader === "function") {
    return Readable.fromWeb((body as any) as Parameters<typeof Readable.fromWeb>[0]);
  }
  return Readable.from(body as AsyncIterable<Uint8Array>);
}

/** Hapus objek; key yang sudah tidak ada tetap dianggap sukses. */
export async function deleteObject(key: string): Promise<void> {
  try {
    await getS3().send(new DeleteObjectCommand({ Bucket: getBucket(), Key: key }));
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
}
