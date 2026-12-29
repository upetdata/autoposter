import { describe, expect, it } from "vitest";
import { MAX_BRIEF_LENGTH, MAX_TITLE_LENGTH, MEDIA_LIMITS } from "@autoposter/core";
import {
  buildDraftPayload,
  buildDraftSnapshot,
  captionFromAiVariation,
  newContentFormSchema,
  validateMediaFile,
} from "./content-utils";

describe("content-utils T-44", () => {
  it("validasi ukuran & tipe media di client mengikuti MEDIA_LIMITS", () => {
    expect(validateMediaFile({ name: "a.png", type: "image/png", size: 2048 })).toEqual({
      ok: true,
      kind: "IMAGE",
    });
    expect(validateMediaFile({ name: "a.mp4", type: "video/mp4", size: 2048 })).toEqual({
      ok: true,
      kind: "VIDEO",
    });
    expect(validateMediaFile({ name: "a.gif", type: "image/gif", size: 2048 })).toMatchObject({
      ok: false,
    });
    expect(validateMediaFile({ name: "a.txt", type: "text/plain", size: 2048 })).toMatchObject({
      ok: false,
    });
    expect(
      validateMediaFile({
        name: "huge.jpg",
        type: "image/jpeg",
        size: MEDIA_LIMITS.IMAGE.maxBytes + 1,
      }),
    ).toMatchObject({ ok: false, message: expect.stringContaining("MB") });
    expect(
      validateMediaFile({
        name: "huge.mp4",
        type: "video/mp4",
        size: MEDIA_LIMITS.VIDEO.maxBytes + 1,
      }),
    ).toMatchObject({ ok: false, message: expect.stringContaining("MB") });
    expect(validateMediaFile({ name: "zero.png", type: "image/png", size: 0 })).toMatchObject({
      ok: false,
    });
  });

  it("Pakai ini menggabungkan caption dan hashtag ter-normalisasi", () => {
    expect(
      captionFromAiVariation({
        caption: "Promo akhir tahun!",
        hashtags: ["promo", "#diskon", "  "],
      }),
    ).toBe("Promo akhir tahun!\n\n#promo #diskon");
    expect(captionFromAiVariation({ caption: "Tanpa hashtag", hashtags: [] })).toBe(
      "Tanpa hashtag",
    );
  });

  it("form schema menolak judul kosong/terlalu panjang dan snapshot berubah saat isi/media berubah", () => {
    expect(
      newContentFormSchema.safeParse({
        kind: "PAGE_POST",
        title: "   ",
        brief: "",
        tone: "CASUAL",
        caption: "",
      }).success,
    ).toBe(false);
    expect(
      newContentFormSchema.safeParse({
        kind: "PAGE_POST",
        title: "x".repeat(MAX_TITLE_LENGTH + 1),
        brief: "",
        tone: "CASUAL",
        caption: "",
      }).success,
    ).toBe(false);
    expect(
      newContentFormSchema.safeParse({
        kind: "PROFILE_POST",
        title: "Promo",
        brief: "x".repeat(MAX_BRIEF_LENGTH + 1),
        tone: "PROMO",
        caption: "",
      }).success,
    ).toBe(false);

    const values = {
      kind: "PAGE_POST" as const,
      title: "  Judul  ",
      brief: " Brief ",
      tone: "PROMO" as const,
      caption: " Caption ",
    };
    const first = buildDraftPayload(values, ["m1"]);
    expect(first).toEqual({
      kind: "PAGE_POST",
      title: "Judul",
      brief: "Brief",
      tone: "PROMO",
      caption: "Caption",
      mediaIds: ["m1"],
    });
    expect(buildDraftSnapshot(first)).toBe(buildDraftSnapshot(buildDraftPayload(values, ["m1"])));
    expect(buildDraftSnapshot(first)).not.toBe(
      buildDraftSnapshot(buildDraftPayload(values, ["m1", "m2"])),
    );
    expect(buildDraftSnapshot(first)).not.toBe(
      buildDraftSnapshot(buildDraftPayload({ ...values, caption: "Baru" }, ["m1"])),
    );
  });
});
