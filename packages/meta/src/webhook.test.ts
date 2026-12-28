import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseMetaWebhookPayload, verifyMetaWebhookSignature } from "./webhook";

function sign(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

describe("verifyMetaWebhookSignature", () => {
  const body = JSON.stringify({ object: "user", entry: [] });
  const secret = "app-secret";

  it("menerima signature valid", () => {
    expect(
      verifyMetaWebhookSignature({
        rawBody: body,
        signatureHeader: sign(body, secret),
        appSecret: secret,
      }),
    ).toBe(true);
  });

  it("menolak signature salah / hilang / format buruk", () => {
    expect(
      verifyMetaWebhookSignature({ rawBody: body, signatureHeader: null, appSecret: secret }),
    ).toBe(false);
    expect(
      verifyMetaWebhookSignature({
        rawBody: body,
        signatureHeader: sign(body, "wrong"),
        appSecret: secret,
      }),
    ).toBe(false);
    expect(
      verifyMetaWebhookSignature({
        rawBody: body,
        signatureHeader: "sha1=deadbeef",
        appSecret: secret,
      }),
    ).toBe(false);
    expect(
      verifyMetaWebhookSignature({
        rawBody: body,
        signatureHeader: "sha256=not-hex",
        appSecret: secret,
      }),
    ).toBe(false);
  });

  it("memakai raw body persis (bukan JSON yang sudah diparse)", () => {
    const raw = '{"a":1,"b":2}';
    expect(
      verifyMetaWebhookSignature({
        rawBody: raw,
        signatureHeader: sign(raw, secret),
        appSecret: secret,
      }),
    ).toBe(true);
    expect(
      verifyMetaWebhookSignature({
        rawBody: '{"b":2,"a":1}',
        signatureHeader: sign(raw, secret),
        appSecret: secret,
      }),
    ).toBe(false);
  });
});

describe("parseMetaWebhookPayload", () => {
  it("membaca event deauthorize dari entry changes", () => {
    expect(
      parseMetaWebhookPayload({
        object: "user",
        entry: [{ id: "123", changes: [{ field: "deauthorize", value: { user_id: "123" } }] }],
      }),
    ).toEqual([{ type: "deauthorize", fbUserId: "123" }]);
  });

  it("membaca event data_deletion eksplisit", () => {
    expect(
      parseMetaWebhookPayload({ type: "data_deletion", user_id: "456" }),
    ).toEqual([{ type: "data_deletion", fbUserId: "456" }]);
  });

  it("membaca payload deauthorize langsung objek user", () => {
    expect(parseMetaWebhookPayload({ user: { id: "789" } })).toEqual([
      { type: "deauthorize", fbUserId: "789" },
    ]);
  });

  it("dedupe event sama dan abaikan payload tidak dikenal", () => {
    expect(
      parseMetaWebhookPayload({
        object: "user",
        entry: [
          { changes: [{ field: "deauthorize", value: { user_id: "1" } }] },
          { changes: [{ field: "deauthorize", value: { user_id: "1" } }] },
        ],
      }),
    ).toEqual([{ type: "deauthorize", fbUserId: "1" }]);
    expect(parseMetaWebhookPayload({ random: true })).toEqual([]);
    expect(parseMetaWebhookPayload(null)).toEqual([]);
  });
});
