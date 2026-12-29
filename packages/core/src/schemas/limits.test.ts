import { describe, expect, it } from "vitest";
import {
  MAX_BRIEF_LENGTH,
  MAX_CAPTION_LENGTH,
  MAX_MEDIA_PER_CONTENT,
  MAX_PAGES_PER_SCHEDULE,
  MAX_TITLE_LENGTH,
} from "../constants";
import { aiCaptionsApiInputSchema } from "./ai";
import { saveContentDraftSchema } from "./content";
import { scheduleContentSchema } from "./schedule";

const CONTENT_ID = "11111111-1111-4111-8111-111111111111";
const PAGE_ID = "22222222-2222-4222-8222-222222222222";

function uuids(count: number): string[] {
  return Array.from(
    { length: count },
    (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  );
}

describe("batas input Zod T-63", () => {
  it("menolak judul/brief/caption melebihi batas", () => {
    const base = {
      kind: "PAGE_POST",
      title: "Judul",
      tone: "CASUAL",
      mediaIds: [],
    } as const;
    expect(
      saveContentDraftSchema.safeParse({ ...base, title: "a".repeat(MAX_TITLE_LENGTH) }).success,
    ).toBe(true);
    expect(
      saveContentDraftSchema.safeParse({ ...base, title: "a".repeat(MAX_TITLE_LENGTH + 1) })
        .success,
    ).toBe(false);
    expect(
      saveContentDraftSchema.safeParse({ ...base, brief: "a".repeat(MAX_BRIEF_LENGTH) }).success,
    ).toBe(true);
    expect(
      saveContentDraftSchema.safeParse({ ...base, brief: "a".repeat(MAX_BRIEF_LENGTH + 1) })
        .success,
    ).toBe(false);
    expect(
      saveContentDraftSchema.safeParse({ ...base, caption: "a".repeat(MAX_CAPTION_LENGTH) })
        .success,
    ).toBe(true);
    expect(
      saveContentDraftSchema.safeParse({ ...base, caption: "a".repeat(MAX_CAPTION_LENGTH + 1) })
        .success,
    ).toBe(false);
  });

  it("menolak brief AI dan media berlebih", () => {
    const base = { contentId: CONTENT_ID, tone: "CASUAL" } as const;
    expect(
      aiCaptionsApiInputSchema.safeParse({ ...base, brief: "a".repeat(MAX_BRIEF_LENGTH) }).success,
    ).toBe(true);
    expect(
      aiCaptionsApiInputSchema.safeParse({ ...base, brief: "a".repeat(MAX_BRIEF_LENGTH + 1) })
        .success,
    ).toBe(false);
    expect(
      aiCaptionsApiInputSchema.safeParse({
        ...base,
        brief: "ok",
        mediaIds: uuids(MAX_MEDIA_PER_CONTENT),
      }).success,
    ).toBe(true);
    expect(
      aiCaptionsApiInputSchema.safeParse({
        ...base,
        brief: "ok",
        mediaIds: uuids(MAX_MEDIA_PER_CONTENT + 1),
      }).success,
    ).toBe(false);
  });

  it("menolak jadwal ke lebih dari batas Halaman", () => {
    const base = { contentId: CONTENT_ID, scheduledFor: "2026-12-29T10:00:00Z" } as const;
    expect(
      scheduleContentSchema.safeParse({ ...base, pageIds: uuids(MAX_PAGES_PER_SCHEDULE) }).success,
    ).toBe(true);
    expect(
      scheduleContentSchema.safeParse({ ...base, pageIds: uuids(MAX_PAGES_PER_SCHEDULE + 1) })
        .success,
    ).toBe(false);
    expect(scheduleContentSchema.safeParse({ ...base, pageIds: [PAGE_ID] }).success).toBe(true);
  });
});
