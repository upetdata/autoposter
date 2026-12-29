import { MAX_CAPTION_LENGTH, type ContentTone } from "@autoposter/core";
import type { GenerateCaptionsInput } from "./schema";

const TONE_LABELS: Record<ContentTone, string> = {
  CASUAL: "santai (CASUAL)",
  FORMAL: "formal (FORMAL)",
  PROMO: "promosi (PROMO)",
};

function normalizeHashtag(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
}

/** Susun prompt Bahasa Indonesia untuk 3 variasi caption Facebook Page. */
export function buildCaptionPrompt(input: GenerateCaptionsInput): string {
  const lines: string[] = [
    "Kamu adalah copywriter media sosial untuk Facebook Page.",
    "Tulis dalam Bahasa Indonesia yang natural dan mudah dipahami.",
    `Buat tepat 3 variasi caption siap tempel di Facebook Page dengan gaya bahasa ${TONE_LABELS[input.tone]}.`,
    "",
    "Brief konten:",
    input.brief.trim(),
  ];

  if (input.pageName?.trim()) {
    lines.push("", `Nama Halaman Facebook: ${input.pageName.trim()}`);
  }

  const hashtags = (input.hashtags ?? []).map(normalizeHashtag).filter(Boolean);
  if (hashtags.length > 0) {
    lines.push(
      "",
      `Saran hashtag (opsional, hanya saran): ${hashtags.join(", ")}`,
    );
  } else {
    lines.push("", "Hashtag bersifat opsional; isi daftar hashtags hanya bila relevan.");
  }

  const imageCount = input.images?.length ?? 0;
  if (imageCount > 0) {
    lines.push("", `Gunakan ${imageCount} gambar terlampir sebagai referensi visual.`);
  }

  lines.push(
    "",
    "Aturan wajib:",
    "- Jangan menambah klaim, fakta, angka, nama, atau janji di luar brief.",
    "- Caption harus siap tempel langsung di Facebook Page.",
    `- Patuhi batas panjang: setiap caption maksimal ${MAX_CAPTION_LENGTH} karakter.`,
    "- Kembalikan JSON sesuai skema: 3 item variations, masing-masing berisi caption dan hashtags.",
  );

  return lines.join("\n");
}
