import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MODEL = "gpt-transcribe";
const MAX_AUDIO_SECONDS = 5;
const MAX_RESPONSE_BYTES = 16 * 1024;
const MAX_TRANSCRIPT_CHARACTERS = 4_000;
const REQUEST_TIMEOUT_MS = 20_000;
const AUDIO_DIRECTORY = join(
  "docs",
  "scratch",
  "openai-validation",
  "audio-2026-09-30T06-39-22",
);

export const SYNTHETIC_AUDIO_FIXTURES = {
  en: {
    file: "en.wav",
    bytes: 106540,
    sha256: "966e0602e55751a6a9874ba7b93eeae36f785c68c7521b07b2fd436a6f237f47",
  },
  zh: {
    file: "zh.wav",
    bytes: 119872,
    sha256: "2d8fb1d84e64b920d8d0edeed3978fa472eb2553439ffb895e0422495044743c",
  },
  ms: {
    file: "ms.wav",
    bytes: 132908,
    sha256: "6786f84a19489c70bf14c3434efb92b374052761297aac3e4a6595c04989d3e0",
  },
} as const;

export type AudioLanguage = keyof typeof SYNTHETIC_AUDIO_FIXTURES;
export type TranscriptionUsage =
  | { type: "duration"; seconds: number }
  | {
      type: "tokens";
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
    };
export type TranscriptionResult =
  | {
      kind: "ready";
      text: string;
      usage: TranscriptionUsage;
      detectedLanguages?: readonly string[];
    }
  | {
      kind: "missing_usage";
      text: string;
      detectedLanguages?: readonly string[];
    }
  | { kind: "invalid_response" }
  | { kind: "response_too_large" };
export type FixtureValidation =
  | { kind: "ready"; durationSeconds: number }
  | { kind: "not_allowlisted" }
  | { kind: "invalid_wav" };
export type WavValidation =
  { kind: "ready"; durationSeconds: number } | { kind: "invalid_wav" };
export type TranscriptionFetch = (
  url: string,
  init: re<RequestInit>,
) => Promise<Response>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function parseUsage(value: unknown): TranscriptionUsage | null {
  if (!isRecord(value)) return null;
  if (value.type === "duration" && typeof value.seconds === "number") {
    return Number.isFinite(value.seconds) && value.seconds >= 0
      ? { type: "duration", seconds: value.seconds }
      : null;
  }
  if (
    value.type === "tokens" &&
    safeInteger(value.input_tokens) &&
    safeInteger(value.output_tokens) &&
    safeInteger(value.total_tokens) &&
    value.total_tokens === value.input_tokens + value.output_tokens
  ) {
    return {
      type: "tokens",
      inputTokens: value.input_tokens,
      outputTokens: value.output_tokens,
      totalTokens: value.total_tokens,
    };
  }
  return null;
}

export function parseTranscriptionResponse(
  value: unknown,
): TranscriptionResult {
  if (!isRecord(value) || typeof value.text !== "string") {
    return { kind: "invalid_response" };
  }
  const text = value.text.trim();
  if (
    text.length === 0 ||
    text.length > MAX_TRANSCRIPT_CHARACTERS ||
    new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES
  ) {
    return { kind: "invalid_response" };
  }
  let detectedLanguages: string[] | undefined;
  if (Object.hasOwn(value, "languages")) {
    if (!Array.isArray(value.languages)) return { kind: "invalid_response" };
    detectedLanguages = [];
    for (const item of value.languages) {
      if (
        !isRecord(item) ||
        typeof item.code !== "string" ||
        !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u.test(item.code)
      ) {
        return { kind: "invalid_response" };
      }
      detectedLanguages.push(item.code);
    }
  }
  if (Object.hasOwn(value, "usage") && value.usage === undefined) {
    return { kind: "invalid_response" };
  }
  const usage = parseUsage(value.usage);
  if (usage === null && Object.hasOwn(value, "usage")) {
    return { kind: "invalid_response" };
  }
  return usage === null
    ? {
        kind: "missing_usage",
        text,
        ...(detectedLanguages === undefined ? {} : { detectedLanguages }),
      }
    : {
        kind: "ready",
        text,
        usage,
        ...(detectedLanguages === undefined ? {} : { detectedLanguages }),
      };
}

function isAudioLanguage(value: string): value is AudioLanguage {
  return Object.hasOwn(SYNTHETIC_AUDIO_FIXTURES, value);
}

export function validateAudioFixture(
  language: string,
  bytes: r<Uint8Array>,
): FixtureValidation {
  if (!isAudioLanguage(language)) return { kind: "not_allowlisted" };
  const fixture = SYNTHETIC_AUDIO_FIXTURES[language];
  if (
    bytes.byteLength !== fixture.bytes ||
    createHash("sha256").update(bytes).digest("hex") !== fixture.sha256
  ) {
    return { kind: "not_allowlisted" };
  }
  return validateWav(bytes);
}

export function validateWav(bytes: r<Uint8Array>): WavValidation {
  if (bytes.byteLength < 44) return { kind: "invalid_wav" };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset: number, length: number): string => {
    let result = "";
    for (let index = 0; index < length; index += 1) {
      result += String.fromCharCode(view.getUint8(offset + index));
    }
    return result;
  };
  if (ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WAVE") {
    return { kind: "invalid_wav" };
  }
  let format: number | null = null;
  let channels: number | null = null;
  let sampleRate: number | null = null;
  let bitsPerSample: number | null = null;
  let dataOffset: number | null = null;
  let dataBytes = 0;
  for (let offset = 12; offset + 8 <= bytes.byteLength;) {
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    if (chunkSize > bytes.byteLength - chunkStart)
      return { kind: "invalid_wav" };
    const name = ascii(offset, 4);
    if (name === "fmt ") {
      if (chunkSize < 16) return { kind: "invalid_wav" };
      format = view.getUint16(chunkStart, true);
      channels = view.getUint16(chunkStart + 2, true);
      sampleRate = view.getUint32(chunkStart + 4, true);
      bitsPerSample = view.getUint16(chunkStart + 14, true);
    } else if (name === "data") {
      dataOffset = chunkStart;
      dataBytes = chunkSize;
    }
    offset = chunkStart + chunkSize + (chunkSize % 2);
  }
  if (
    format !== 1 ||
    channels !== 1 ||
    sampleRate !== 16_000 ||
    bitsPerSample !== 16 ||
    dataOffset === null ||
    dataBytes < 2 ||
    dataBytes % 2 !== 0
  ) {
    return { kind: "invalid_wav" };
  }
  let hasAmplitude = false;
  for (let offset = dataOffset; offset < dataOffset + dataBytes; offset += 2) {
    if (view.getInt16(offset, true) !== 0) {
      hasAmplitude = true;
      break;
    }
  }
  const durationSeconds =
    dataBytes / (sampleRate * channels * (bitsPerSample / 8));
  if (
    !hasAmplitude ||
    durationSeconds <= 0 ||
    durationSeconds > MAX_AUDIO_SECONDS
  ) {
    return { kind: "invalid_wav" };
  }
  return { kind: "ready", durationSeconds };
}

async function readBoundedResponse(
  response: r<Response>,
): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) return null;
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    totalBytes += chunk.value.byteLength;
    if (totalBytes > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(chunk.value);
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function requestTranscription(
  language: AudioLanguage,
  bytes: r<Uint8Array>,
  apiKey: string,
  fetcher: r<TranscriptionFetch> = fetch,
): Promise<
  | TranscriptionResult
  | { kind: "http_error"; status: number }
  | { kind: "request_failed" }
> {
  const validation = validateWav(bytes);
  if (validation.kind !== "ready") return { kind: "invalid_response" };
  const form = new FormData();
  const audioBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(audioBuffer).set(bytes);
  form.set(
    "file",
    new Blob([audioBuffer], { type: "audio/wav" }),
    SYNTHETIC_AUDIO_FIXTURES[language].file,
  );
  form.set("model", MODEL);
  form.set("response_format", "json");
  form.set("languages[]", language);
  let response: Response;
  try {
    response = await fetcher("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { kind: "request_failed" };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return { kind: "http_error", status: response.status };
  }
  let bytesRead: Uint8Array | null;
  try {
    bytesRead = await readBoundedResponse(response);
  } catch {
    await response.body?.cancel();
    return { kind: "request_failed" };
  }
  if (bytesRead === null) return { kind: "response_too_large" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytesRead));
  } catch {
    return { kind: "invalid_response" };
  }
  return parseTranscriptionResponse(parsed);
}

async function runProbe(): Promise<void> {
  const language = process.argv[2];
  if (
    process.argv.length !== 3 ||
    language === undefined ||
    !isAudioLanguage(language)
  ) {
    console.log(JSON.stringify({ kind: "invalid_fixture" }));
    process.exitCode = 1;
    return;
  }
  const fixtureLanguage = language;
  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey === undefined || apiKey.length === 0) {
    console.log(JSON.stringify({ kind: "missing_api_key" }));
    process.exitCode = 1;
    return;
  }
  let audio: Uint8Array;
  try {
    audio = readFileSync(
      join(AUDIO_DIRECTORY, SYNTHETIC_AUDIO_FIXTURES[fixtureLanguage].file),
    );
  } catch {
    console.log(JSON.stringify({ kind: "fixture_unavailable" }));
    process.exitCode = 1;
    return;
  }
  const validation = validateAudioFixture(fixtureLanguage, audio);
  if (validation.kind !== "ready") {
    console.log(JSON.stringify({ kind: "fixture_invalid" }));
    process.exitCode = 1;
    return;
  }
  const startedAt = performance.now();
  const result = await requestTranscription(fixtureLanguage, audio, apiKey);
  const durationMs = Math.round(performance.now() - startedAt);
  console.log(
    JSON.stringify({
      kind: result.kind,
      fixture: fixtureLanguage,
      durationSeconds: validation.durationSeconds,
      elapsedMs: durationMs,
      textLength: "text" in result ? result.text.length : null,
      usage: result.kind === "ready" ? result.usage : null,
      detectedLanguages:
        "detectedLanguages" in result ? result.detectedLanguages : null,
      ...(result.kind === "http_error" ? { status: result.status } : {}),
    }),
  );
  if (result.kind !== "ready" && result.kind !== "missing_usage") {
    process.exitCode = 1;
    return;
  }
  mkdirSync(join("docs", "scratch", "openai-validation"), { recursive: true });
  writeFileSync(
    join(
      "docs",
      "scratch",
      "openai-validation",
      `transcription-${fixtureLanguage}-${Date.now()}.json`,
    ),
    JSON.stringify({
      fixture: fixtureLanguage,
      syntheticTranscript: result.text,
    }),
    { flag: "wx", mode: 0o600 },
  );
}

if (import.meta.main) await runProbe();
