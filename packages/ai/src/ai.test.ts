import { describe, expect, it, vi } from "vitest";
import OpenAI from "openai";
import {
  AI_MAX_RETRIES,
  AI_REQUEST_TIMEOUT_MS,
  AiError,
  CAPTION_VARIATIONS_JSON_SCHEMA,
  buildCaptionPrompt,
  classifyAiError,
  createOpenAIClient,
  generateCaptions,
  type CaptionAiClient,
  type GenerateCaptionsInput,
} from "./index";

type CreateBody = OpenAI.Responses.ResponseCreateParamsNonStreaming;

type InputContentPart = {
  type: string;
  text?: string;
  image_url?: string;
  detail?: string;
};

function createMockClient(handler: (body: CreateBody) => Promise<unknown> | unknown) {
  const calls: CreateBody[] = [];
  const create = vi.fn(async (body: CreateBody) => {
    calls.push(body);
    return handler(body);
  });
  const client = { responses: { create } } as unknown as CaptionAiClient;
  return { client, calls, create };
}

function threeVariations() {
  return [
    { caption: "Promo akhir tahun dimulai! Diskon 20% untuk semua produk.", hashtags: ["#promo", "#diskon"] },
    { caption: "Penawaran spesial akhir tahun: hemat 20% sekarang.", hashtags: ["#promo"] },
    { caption: "Jangan lewatkan diskon 20% akhir tahun kami.", hashtags: ["#diskon", "#akhirtahun"] },
  ];
}

function okResponse(overrides: { output_text?: string; model?: string; usage?: unknown } = {}) {
  return {
    output_text: overrides.output_text ?? JSON.stringify({ variations: threeVariations() }),
    usage: overrides.usage ?? { input_tokens: 120, output_tokens: 80, total_tokens: 200 },
    model: overrides.model ?? "gpt-test-model",
  };
}

const baseInput: GenerateCaptionsInput = {
  brief: "Diskon 20% akhir tahun untuk semua produk.",
  tone: "PROMO",
};

describe("@autoposter/ai generateCaptions", () => {
  it("mengembalikan 3 variasi tervalidasi dan mengirim structured output + gambar hanya sebagai input_image", async () => {
    const mock = createMockClient(async () => okResponse());
    const input: GenerateCaptionsInput = {
      ...baseInput,
      pageName: "Toko Maju",
      hashtags: ["promo", "#diskon"],
      images: [
        "https://r2.example.com/product-a.jpg?X-Amz-Signature=abc",
        "https://r2.example.com/product-b.png?X-Amz-Signature=def",
      ],
    };
    const result = await generateCaptions(input, { client: mock.client, model: "gpt-test-model" });

    expect(result.variations).toHaveLength(3);
    expect(result.variations[0]).toEqual({
      caption: "Promo akhir tahun dimulai! Diskon 20% untuk semua produk.",
      hashtags: ["#promo", "#diskon"],
    });
    expect(result.usage).toEqual({ promptTokens: 120, completionTokens: 80, totalTokens: 200 });
    expect(result.model).toBe("gpt-test-model");
    expect(mock.create).toHaveBeenCalledTimes(1);

    const body = mock.calls[0]!;
    expect(body.model).toBe("gpt-test-model");
    expect(body.store).toBe(false);
    expect(body.text?.format).toEqual({
      type: "json_schema",
      name: "caption_variations",
      strict: true,
      schema: CAPTION_VARIATIONS_JSON_SCHEMA,
    });

    const messages = body.input as Array<{ role: string; content: InputContentPart[] }>;
    expect(messages).toHaveLength(1);
    const content = messages[0]!.content;
    expect(content.map((part) => part.type)).toEqual([
      "input_text",
      "input_image",
      "input_image",
    ]);
    const prompt = content[0]!.text ?? "";
    expect(prompt).toContain("Diskon 20% akhir tahun untuk semua produk.");
    expect(prompt).toContain("promosi (PROMO)");
    expect(prompt).toContain("Bahasa Indonesia");
    expect(prompt).toContain("Toko Maju");
    expect(prompt).toContain("#promo, #diskon");
    expect(prompt).toContain("Jangan menambah klaim");
    expect(prompt).toContain("siap tempel");
    expect(prompt).toContain("maksimal 5000 karakter");
    expect(prompt).toContain("2 gambar terlampir");
    expect(content[1]).toMatchObject({
      type: "input_image",
      image_url: "https://r2.example.com/product-a.jpg?X-Amz-Signature=abc",
      detail: "auto",
    });
    expect(content[2]).toMatchObject({
      type: "input_image",
      image_url: "https://r2.example.com/product-b.png?X-Amz-Signature=def",
      detail: "auto",
    });
  });

  it("tanpa gambar hanya mengirim input_text; email/token dari input tidak pernah diteruskan", async () => {
    const mock = createMockClient(async () => okResponse());
    const leakedEmail = "rahasia@example.com";
    const leakedToken = "EAAB-secret-meta-token";
    const input = {
      brief: "Info produk baru.",
      tone: "CASUAL",
      email: leakedEmail,
      accessToken: leakedToken,
      token: leakedToken,
    } as GenerateCaptionsInput;

    await generateCaptions(input, { client: mock.client, model: "gpt-test-model" });

    const body = mock.calls[0]!;
    const messages = body.input as Array<{ role: string; content: InputContentPart[] }>;
    expect(messages[0]!.content.map((part) => part.type)).toEqual(["input_text"]);

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(leakedEmail);
    expect(serialized).not.toContain(leakedToken);
    expect(serialized).not.toContain("accessToken");
  });

  it("prompt builder memuat instruksi Bahasa Indonesia, tone, batas panjang, dan hashtag saran", () => {
    const prompt = buildCaptionPrompt({
      brief: "Peluncuran menu baru.",
      tone: "FORMAL",
      hashtags: ["kuliner"],
    });
    expect(prompt).toContain("Bahasa Indonesia");
    expect(prompt).toContain("formal (FORMAL)");
    expect(prompt).toContain("Peluncuran menu baru.");
    expect(prompt).toContain("hanya saran");
    expect(prompt).toContain("#kuliner");
    expect(prompt).toContain("maksimal 5000 karakter");
    expect(prompt).not.toContain("gambar terlampir");
  });

  it("respons dengan jumlah/pilihan tidak sesuai skema ditolak sebagai INVALID_RESPONSE non-retryable", async () => {
    const twoVariations = createMockClient(async () =>
      okResponse({ output_text: JSON.stringify({ variations: threeVariations().slice(0, 2) }) }),
    );
    await expect(
      generateCaptions(baseInput, { client: twoVariations.client, model: "gpt-test-model" }),
    ).rejects.toMatchObject({
      name: "AiError",
      kind: "INVALID_RESPONSE",
      retryable: false,
      code: "AI_GENERATION_FAILED",
    });

    const malformed = createMockClient(async () => okResponse({ output_text: "bukan json" }));
    await expect(
      generateCaptions(baseInput, { client: malformed.client, model: "gpt-test-model" }),
    ).rejects.toBeInstanceOf(AiError);
    await expect(
      generateCaptions(baseInput, { client: malformed.client, model: "gpt-test-model" }),
    ).rejects.toMatchObject({ kind: "INVALID_RESPONSE", retryable: false });

    const emptyCaption = createMockClient(async () =>
      okResponse({
        output_text: JSON.stringify({
          variations: [
            { caption: "   ", hashtags: [] },
            ...threeVariations().slice(1),
          ],
        }),
      }),
    );
    await expect(
      generateCaptions(baseInput, { client: emptyCaption.client, model: "gpt-test-model" }),
    ).rejects.toMatchObject({ kind: "INVALID_RESPONSE" });
  });

  it("memetakan timeout/5xx/koneksi ke retryable dan 4xx ke non-retryable", async () => {
    const cases: Array<{
      label: string;
      error: unknown;
      kind: string;
      retryable: boolean;
      code: string;
      httpStatus: number;
      status?: number;
    }> = [
      {
        label: "timeout SDK",
        error: new OpenAI.APIConnectionTimeoutError(),
        kind: "TIMEOUT",
        retryable: true,
        code: "AI_TIMEOUT",
        httpStatus: 504,
      },
      {
        label: "5xx",
        error: new OpenAI.APIError(503, { error: { message: "down" } }, "503", new Headers()),
        kind: "SERVER",
        retryable: true,
        code: "AI_GENERATION_FAILED",
        httpStatus: 502,
        status: 503,
      },
      {
        label: "koneksi",
        error: new OpenAI.APIConnectionError({ message: "network" }),
        kind: "CONNECTION",
        retryable: true,
        code: "AI_GENERATION_FAILED",
        httpStatus: 502,
      },
      {
        label: "400",
        error: new OpenAI.APIError(400, { error: { message: "bad" } }, "400", new Headers()),
        kind: "CLIENT",
        retryable: false,
        code: "AI_GENERATION_FAILED",
        httpStatus: 502,
        status: 400,
      },
      {
        label: "401",
        error: new OpenAI.APIError(401, { error: { message: "unauthorized" } }, "401", new Headers()),
        kind: "CLIENT",
        retryable: false,
        code: "AI_GENERATION_FAILED",
        httpStatus: 502,
        status: 401,
      },
      {
        label: "429",
        error: new OpenAI.APIError(429, { error: { message: "rate" } }, "429", new Headers()),
        kind: "CLIENT",
        retryable: false,
        code: "AI_GENERATION_FAILED",
        httpStatus: 502,
        status: 429,
      },
    ];

    for (const testCase of cases) {
      const mock = createMockClient(async () => {
        throw testCase.error;
      });
      const expected: Record<string, unknown> = {
        name: "AiError",
        kind: testCase.kind,
        retryable: testCase.retryable,
        code: testCase.code,
        httpStatus: testCase.httpStatus,
      };
      if (testCase.status !== undefined) expected.status = testCase.status;
      await expect(
        generateCaptions(baseInput, { client: mock.client, model: "gpt-test-model" }),
        testCase.label,
      ).rejects.toMatchObject(expected);
      expect(mock.create).toHaveBeenCalledTimes(1);
    }

    const existing = new AiError("CLIENT");
    expect(classifyAiError(existing)).toBe(existing);
    expect(classifyAiError(new Error("tak dikenal"))).toMatchObject({
      kind: "UNKNOWN",
      retryable: false,
    });
  });

  it("validasi input: brief kosong, tone salah, dan URL gambar tidak valid ditolak sebelum memanggil LLM", async () => {
    const mock = createMockClient(async () => okResponse());

    await expect(
      generateCaptions({ brief: "   ", tone: "CASUAL" }, { client: mock.client, model: "m" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(
      generateCaptions(
        { brief: "Valid", tone: "SALAH" as never },
        { client: mock.client, model: "m" },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(
      generateCaptions(
        { brief: "Valid", tone: "CASUAL", images: ["javascript:alert(1)"] },
        { client: mock.client, model: "m" },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(
      generateCaptions(
        { brief: "Valid", tone: "CASUAL", images: ["ftp://example.com/a.jpg"] },
        { client: mock.client, model: "m" },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(mock.create).not.toHaveBeenCalled();
  });

  it("client OpenAI default memakai timeout 30 detik dan maxRetries 1", () => {
    expect(AI_REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(AI_MAX_RETRIES).toBe(1);
    const client = createOpenAIClient({ apiKey: "sk-test-key" });
    expect(client.timeout).toBe(30_000);
    expect(client.maxRetries).toBe(1);
  });
});
