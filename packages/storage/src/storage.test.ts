import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  buildObjectKey,
  deleteObject,
  getObjectStream,
  headObject,
  presignGet,
  presignPut,
} from "./index";

vi.mock("@autoposter/config", () => ({
  getEnv: () => ({
    R2_ENDPOINT: "https://account-id.r2.cloudflarestorage.com",
    R2_ACCOUNT_ID: "account-id",
    R2_ACCESS_KEY_ID: "test-access-key",
    R2_SECRET_ACCESS_KEY: "test-secret-key",
    R2_BUCKET: "autoposter-test",
  }),
}));

function notFoundError() {
  return Object.assign(new Error("not found"), {
    name: "NotFound",
    $metadata: { httpStatusCode: 404 },
  });
}

describe("packages/storage", () => {
  let sendSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    sendSpy = vi.spyOn(S3Client.prototype, "send");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("buildObjectKey memakai path ws/{workspaceId}/{mediaId}/{uuid}.{ext}", () => {
    const key = buildObjectKey({ workspaceId: "ws-123", mediaId: "media-456", ext: ".JPG" });
    expect(key).toMatch(
      /^ws\/ws-123\/media-456\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/,
    );
    expect(key).not.toContain("rahasia");

    const second = buildObjectKey({ workspaceId: "ws-123", mediaId: "media-456", ext: "jpg" });
    expect(second).not.toBe(key);
    expect(() => buildObjectKey({ workspaceId: "ws-123", mediaId: "media-456", ext: "../exe" })).toThrow();
    expect(() => buildObjectKey({ workspaceId: "ws/../x", mediaId: "media-456", ext: "jpg" })).toThrow();
  });

  it("presignPut menandatangani content-type, content-length, dan expires 600 tanpa ACL publik", async () => {
    const key = "ws/ws-1/media-1/file.jpg";
    const url = await presignPut({
      key,
      contentType: "image/jpeg",
      contentLength: 2_450_000,
    });
    const parsed = new URL(url);
    expect(parsed.pathname).toBe(`/autoposter-test/${key}`);
    expect(parsed.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(parsed.searchParams.get("X-Amz-Expires")).toBe("600");
    const signedHeaders = (parsed.searchParams.get("X-Amz-SignedHeaders") ?? "").split(";");
    expect(signedHeaders).toEqual(expect.arrayContaining(["content-type", "content-length"]));
    expect(url).not.toMatch(/acl|public-read/i);

    await expect(
      presignPut({ key, contentType: "image/jpeg", contentLength: 10, expiresIn: 601 }),
    ).rejects.toThrow();
    await expect(
      presignPut({ key, contentType: "image/jpeg", contentLength: 0 }),
    ).rejects.toThrow();
  });

  it("presignGet default 15 menit dan mendukung preview 10 menit", async () => {
    const key = "ws/ws-1/media-1/file.jpg";
    const defaultUrl = new URL(await presignGet({ key }));
    expect(defaultUrl.pathname).toBe(`/autoposter-test/${key}`);
    expect(defaultUrl.searchParams.get("X-Amz-Expires")).toBe("900");

    const previewUrl = new URL(await presignGet({ key, expiresIn: 600 }));
    expect(previewUrl.searchParams.get("X-Amz-Expires")).toBe("600");

    await expect(presignGet({ key, expiresIn: 901 })).rejects.toThrow();
  });

  it("headObject mengembalikan metadata objek atau exists=false untuk objek tidak ada", async () => {
    const key = "ws/ws-1/media-1/file.jpg";
    sendSpy.mockResolvedValueOnce({
      ContentLength: 1234,
      ContentType: "image/jpeg",
    } as any);

    await expect(headObject(key)).resolves.toEqual({
      exists: true,
      contentLength: 1234,
      contentType: "image/jpeg",
    });
    const command = sendSpy.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(HeadObjectCommand);
    expect((command as HeadObjectCommand).input).toEqual({
      Bucket: "autoposter-test",
      Key: key,
    });

    sendSpy.mockRejectedValueOnce(notFoundError());
    await expect(headObject(key)).resolves.toEqual({
      exists: false,
      contentLength: null,
      contentType: null,
    });

    sendSpy.mockRejectedValueOnce(new Error("network down"));
    await expect(headObject(key)).rejects.toThrow("network down");
  });

  it("getObjectStream mengembalikan Readable stream dari GetObject", async () => {
    const key = "ws/ws-1/media-1/file.jpg";
    const body = Readable.from([Buffer.from("hello ")]);
    sendSpy.mockResolvedValueOnce({ Body: body } as any);

    const stream = await getObjectStream(key);
    expect(stream).toBeInstanceOf(Readable);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    expect(Buffer.concat(chunks).toString("utf8")).toBe("hello ");

    const command = sendSpy.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect((command as GetObjectCommand).input).toEqual({
      Bucket: "autoposter-test",
      Key: key,
    });

    sendSpy.mockResolvedValueOnce({} as any);
    await expect(getObjectStream(key)).rejects.toThrow();
  });

  it("deleteObject idempoten untuk objek yang sudah tidak ada", async () => {
    const key = "ws/ws-1/media-1/file.jpg";
    sendSpy.mockResolvedValueOnce({} as any);
    await expect(deleteObject(key)).resolves.toBeUndefined();
    const command = sendSpy.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(DeleteObjectCommand);
    expect((command as DeleteObjectCommand).input).toEqual({
      Bucket: "autoposter-test",
      Key: key,
    });
    expect((command as DeleteObjectCommand).input).not.toHaveProperty("ACL");

    sendSpy.mockRejectedValueOnce(notFoundError());
    await expect(deleteObject(key)).resolves.toBeUndefined();

    sendSpy.mockRejectedValueOnce(new Error("network down"));
    await expect(deleteObject(key)).rejects.toThrow("network down");
  });
});
