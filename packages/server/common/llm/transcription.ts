import { AppError } from "@server/common/platform/errors";
import { type } from "arktype";
import { audioCostMicros } from "./costs";
import { dispatch, type DispatchState } from "./dispatch";
import { LLM_MAX_RESPONSE_BYTES } from "./limits";
import { openAiRequest, readJson } from "./openai";
import { unknownUsage, type Outcome, type Usage } from "./result";
import type { CallOptions, GatewayContext } from "./structured";
import { TRANSCRIBE_TASK } from "./tasks";

// Adapted from legacy/tests/integration/openai-transcription-*.ts. gpt-transcribe takes
// `languages[]` hints (not the older singular `language`) and returns detected codes.

// Ogg carries the Opus voice notes of WhatsApp and Telegram; the transcription API lists it with the others.
const AUDIO_FILES = {
  "audio/wav": "audio.wav",
  "audio/mpeg": "audio.mp3",
  "audio/mp4": "audio.m4a",
  "audio/webm": "audio.webm",
  "audio/ogg": "audio.ogg",
} as const;

export type AudioInput = {
  mediaType: keyof typeof AUDIO_FILES;
  bytes: Uint8Array;
  // Measured by media normalization; prices the call before the provider reports usage.
  durationSeconds: number;
  languages?: readonly ("en" | "zh" | "ms")[];
};
export type Transcript = { text: string; languages: string[] };

/** Whether `transcribe` takes audio of this media type. */
export function isAudioMediaType(
  mediaType: string,
): mediaType is AudioInput["mediaType"] {
  return Object.hasOwn(AUDIO_FILES, mediaType);
}

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const TranscriptBody = type({
  text: "string",
  "languages?": type({ code: /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/ }).array(),
  "usage?": "unknown",
});
const DurationUsage = type({ type: "'duration'", seconds: "number >= 0" });
const TokenUsage = type({
  type: "'tokens'",
  input_tokens: Count,
  output_tokens: Count,
  total_tokens: Count,
});

function validateAudio(audio: r<AudioInput>) {
  if (
    !Object.hasOwn(AUDIO_FILES, audio.mediaType) ||
    audio.bytes.byteLength === 0 ||
    audio.bytes.byteLength > TRANSCRIBE_TASK.maxAudioBytes ||
    !Number.isFinite(audio.durationSeconds) ||
    audio.durationSeconds <= 0
  )
    throw new AppError("llm_invalid_audio", {});
}

// Billing is per audio minute, so a reported usage object fixes the cost.
function usageOf(
  value: unknown,
  input: r<AudioInput>,
  reserved: number,
): r<Usage> {
  const duration = DurationUsage(value);
  const tokens = TokenUsage(value);
  if (!(duration instanceof type.errors))
    return {
      known: true,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      cachedTokens: 0,
      costMicros: audioCostMicros(TRANSCRIBE_TASK.model, duration.seconds),
    };
  if (
    tokens instanceof type.errors ||
    tokens.input_tokens + tokens.output_tokens !== tokens.total_tokens
  )
    return unknownUsage(reserved);
  return {
    known: true,
    inputTokens: tokens.input_tokens,
    outputTokens: tokens.output_tokens,
    reasoningTokens: 0,
    cachedTokens: 0,
    costMicros: audioCostMicros(TRANSCRIBE_TASK.model, input.durationSeconds),
  };
}

async function readTranscript(
  response: Response,
  input: r<AudioInput>,
  reserved: number,
): Promise<Outcome<Transcript>> {
  const body = await readJson(response, LLM_MAX_RESPONSE_BYTES);
  if (body.kind !== "json")
    return {
      kind: "invalid_output",
      retryable: true,
      usage: unknownUsage(reserved),
      code: body.kind,
    };
  const parsed = TranscriptBody(body.value);
  if (parsed instanceof type.errors)
    return {
      kind: "invalid_output",
      retryable: true,
      usage: unknownUsage(reserved),
      code: "envelope",
    };
  const usage = usageOf(parsed.usage, input, reserved);
  const text = parsed.text.trim();
  if (text.length === 0 || text.length > TRANSCRIBE_TASK.maxTextLength)
    return { kind: "invalid_output", retryable: false, usage, code: "text" };
  const languages = (parsed.languages ?? []).map(
    (language: r<{ code: string }>) => language.code,
  );
  return { kind: "ok", value: { text, languages }, usage };
}

function form(audio: r<AudioInput>): FormData {
  const data = new FormData();
  data.set(
    "file",
    // Blob reads the caller's bytes without writing them; asserting to its declared
    // part type avoids copying up to 25 MB of audio.
    new Blob([audio.bytes as BlobPart], { type: audio.mediaType }),
    AUDIO_FILES[audio.mediaType],
  );
  data.set("model", TRANSCRIBE_TASK.model);
  data.set("response_format", "json");
  for (const language of audio.languages ?? [])
    data.append("languages[]", language);
  return data;
}

export async function runTranscribe(
  context: r<GatewayContext>,
  audio: r<AudioInput>,
  options: r<CallOptions>,
  state: wr<DispatchState>,
): Promise<Outcome<Transcript>> {
  validateAudio(audio);
  // Reserve whole minutes: the provider's rounding is not documented.
  const reserved = audioCostMicros(
    TRANSCRIBE_TASK.model,
    Math.ceil(audio.durationSeconds / 60) * 60,
  );
  return dispatch(
    context.dispatch,
    {
      tenantId: options.tenantId,
      signal: options.signal,
      timeoutMs: TRANSCRIBE_TASK.timeoutMs,
      reservedCostMicros: reserved,
      requestId: options.idempotencyKey,
      build: (signal: AbortSignal, clientRequestId: string) =>
        openAiRequest(
          new URL("audio/transcriptions", context.baseUrl),
          context.apiKey,
          clientRequestId,
          form(audio),
          signal,
        ),
      read: (response: Response) => readTranscript(response, audio, reserved),
    },
    state,
  );
}
