import { expect, test } from "bun:test";

import {
  parseTranscriptionResponse,
  requestTranscription,
  type TranscriptionFetch,
  validateAudioFixture,
  validateWav,
} from "./openai-transcription-synthetic.js";

function makeWav(dataBytes: number, amplitude = 100): Uint8Array {
  const paddedBytes = dataBytes + (dataBytes % 2);
  const bytes = new Uint8Array(44 + paddedBytes);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string): void => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };
  text(0, "RIFF");
  view.setUint32(4, bytes.byteLength - 8, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let offset = 44; offset + 1 < 44 + dataBytes; offset += 2) {
    view.setInt16(offset, amplitude, true);
  }
  return bytes;
}

test("rejects unpinned fixtures and validates generated WAV audio properties", () => {
  const generated = makeWav(16_000);
  expect(validateAudioFixture("fr", generated).kind).toBe("not_allowlisted");
  expect(validateAudioFixture("constructor", generated).kind).toBe(
    "not_allowlisted",
  );
  expect(validateAudioFixture("en", generated).kind).toBe("not_allowlisted");
  expect(validateAudioFixture("en", generated.slice(0, -1)).kind).toBe(
    "not_allowlisted",
  );
  expect(validateWav(makeWav(0)).kind).toBe("invalid_wav");
  expect(validateWav(makeWav(160_002)).kind).toBe("invalid_wav");
  expect(validateWav(makeWav(32_000, 0)).kind).toBe("invalid_wav");
  expect(validateWav(makeWav(16_000))).toEqual({
    kind: "ready",
    durationSeconds: 0.5,
  });
});

test("parses nonempty transcript and supported usage shapes", () => {
  expect(
    parseTranscriptionResponse({
      text: "  synthetic words  ",
      usage: { type: "duration", seconds: 3.25 },
    }),
  ).toEqual({
    kind: "ready",
    text: "synthetic words",
    usage: { type: "duration", seconds: 3.25 },
  });
  expect(
    parseTranscriptionResponse({
      text: "words",
      usage: {
        type: "tokens",
        input_tokens: 4,
        output_tokens: 3,
        total_tokens: 7,
      },
    }),
  ).toEqual({
    kind: "ready",
    text: "words",
    usage: { type: "tokens", inputTokens: 4, outputTokens: 3, totalTokens: 7 },
  });
  expect(parseTranscriptionResponse({ text: "words" })).toEqual({
    kind: "missing_usage",
    text: "words",
  });
});

test("rejects malformed or oversized transcription responses", () => {
  expect(parseTranscriptionResponse(null).kind).toBe("invalid_response");
  expect(parseTranscriptionResponse({ text: "  " }).kind).toBe(
    "invalid_response",
  );
  expect(
    parseTranscriptionResponse({ text: "x".repeat(16 * 1024 + 1) }).kind,
  ).toBe("invalid_response");
  expect(
    parseTranscriptionResponse({ text: "words", usage: { type: "unknown" } })
      .kind,
  ).toBe("invalid_response");
  expect(
    parseTranscriptionResponse({
      text: "words",
      languages: [{ code: "zh" }],
      usage: { type: "duration", seconds: 2 },
    }),
  ).toEqual({
    kind: "ready",
    text: "words",
    usage: { type: "duration", seconds: 2 },
    detectedLanguages: ["zh"],
  });
  expect(parseTranscriptionResponse({ text: "words", languages: [] })).toEqual({
    kind: "missing_usage",
    text: "words",
    detectedLanguages: [],
  });
  expect(
    parseTranscriptionResponse({ text: "words", languages: [{ code: 5 }] })
      .kind,
  ).toBe("invalid_response");
});

test("sends one multipart request with generated audio and selected fixture fields", async () => {
  const audio = makeWav(16_000);
  let calls = 0;
  const fetcher: r<TranscriptionFetch> = async (
    input: string,
    init: re<RequestInit>,
  ) => {
    calls += 1;
    expect(input).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ Authorization: "Bearer synthetic-key" });
    expect(init.redirect).toBe("error");
    expect(init?.body).toBeInstanceOf(FormData);
    const form = init?.body;
    if (!(form instanceof FormData)) throw new Error("multipart body missing");
    expect(form.get("model")).toBe("gpt-transcribe");
    expect(form.get("response_format")).toBe("json");
    expect(form.get("languages[]")).toBe("zh");
    expect(form.has("language")).toBe(false);
    const file = form.get("file");
    expect(file).toBeInstanceOf(File);
    if (!(file instanceof File)) throw new Error("audio file missing");
    expect(file.name).toBe("zh.wav");
    const fileBytes = new Uint8Array(await file.arrayBuffer());
    expect(Buffer.from(fileBytes).equals(Buffer.from(audio))).toBe(true);
    return new Response(
      JSON.stringify({
        text: "synthetic transcript",
        usage: { type: "duration", seconds: 3.7 },
      }),
    );
  };
  const result = await requestTranscription(
    "zh",
    audio,
    "synthetic-key",
    fetcher,
  );
  expect(calls).toBe(1);
  expect(result).toEqual({
    kind: "ready",
    text: "synthetic transcript",
    usage: { type: "duration", seconds: 3.7 },
  });
});

test("reports malformed, oversized, and HTTP error responses without body text", async () => {
  const audio = makeWav(16_000);
  const malformed = await requestTranscription(
    "en",
    audio,
    "key",
    async (_input: string, _init: re<RequestInit>) => new Response("not json"),
  );
  expect(malformed.kind).toBe("invalid_response");

  const oversized = await requestTranscription(
    "en",
    audio,
    "key",
    async (_input: string, _init: re<RequestInit>) =>
      new Response("x".repeat(16 * 1024 + 1)),
  );
  expect(oversized.kind).toBe("response_too_large");

  let canceled = false;
  const httpError = await requestTranscription(
    "en",
    audio,
    "key",
    async (_input: string, _init: re<RequestInit>) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller: wr<ReadableStreamDefaultController<Uint8Array>>) {
            controller.enqueue(new TextEncoder().encode("private error body"));
          },
          cancel() {
            canceled = true;
          },
        }),
        { status: 401 },
      ),
  );
  expect(httpError).toEqual({ kind: "http_error", status: 401 });
  expect(canceled).toBe(true);
});

test("uses exactly one fake fetch even when the request fails", async () => {
  let calls = 0;
  const result = await requestTranscription(
    "ms",
    makeWav(16_000),
    "key",
    async (_input: string, _init: re<RequestInit>) => {
      calls += 1;
      throw new Error("synthetic transport failure");
    },
  );
  expect(calls).toBe(1);
  expect(result).toEqual({ kind: "request_failed" });
});
