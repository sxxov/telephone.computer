import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MODEL = "gpt-6-luna";
const EFFORT = "low";
const FIXTURE_SELECTOR = "cafe_notice";
const FIXTURE_PATH = join(
  "docs",
  "scratch",
  "openai-validation",
  "image-2026-09-30T07-31-44",
  "cafe-notice.png",
);
const OUTPUT_DIRECTORY = join("docs", "scratch", "openai-validation");
const FIXTURE_BYTES = 27_092;
const FIXTURE_SHA256 =
  "d771aaf8b99d915002cdd8e3f6ecd4ae5915e7aeb93e4a03463f873041036f62";
const MAX_IMAGE_BYTES = 32 * 1024;
const MAX_REQUEST_BYTES = 48 * 1024;
const MAX_RESPONSE_BYTES = 16 * 1024;
const MAX_TEXT_CHARACTERS = 4_000;
const MAX_OUTPUT_TOKENS = 1_024;
const REQUEST_TIMEOUT_MS = 20_000;
const RESPONSES_URL = "https://api.openai.com/v1/responses";
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export interface OpenAIVisionRequest {
  model: typeof MODEL;
  store: false;
  background: false;
  reasoning: { effort: typeof EFFORT };
  max_output_tokens: typeof MAX_OUTPUT_TOKENS;
  input: readonly [
    {
      role: "user";
      content: readonly [
        { type: "input_text"; text: string },
        { type: "input_image"; image_url: string; detail: "auto" },
      ];
    },
  ];
  text: {
    format: {
      type: "json_schema";
      name: "cafe_notice_transcription_v1";
      strict: true;
      schema: {
        type: "object";
        properties: { text: { type: "string" } };
        required: readonly ["text"];
        additionalProperties: false;
      };
    };
  };
}

export type OpenAIVisionResult =
  | {
      kind: "ready";
      text: string;
      model: typeof MODEL;
      inputTokens: number;
      outputTokens: number;
    }
  | {
      kind:
        | "image_too_large"
        | "invalid_image"
        | "request_too_large"
        | "incomplete"
        | "refused"
        | "malformed_response"
        | "response_too_large"
        | "usage_unknown"
        | "transport_error";
    }
  | { kind: "http_error"; status: number };

export type OpenAIVisionFetch = (
  url: string,
  init: re<RequestInit>,
) => Promise<Response>;

export type PinnedFixtureValidation =
  { kind: "ready" } | { kind: "not_allowlisted" } | { kind: "invalid_png" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasPngSignature(bytes: r<Uint8Array>): boolean {
  return (
    bytes.byteLength >= PNG_SIGNATURE.length &&
    PNG_SIGNATURE.every(
      (value: r<number>, index: r<number>) => bytes[index] === value,
    )
  );
}

export function validatePinnedVisionFixture(
  selector: string,
  bytes: r<Uint8Array>,
): PinnedFixtureValidation {
  if (selector !== FIXTURE_SELECTOR) return { kind: "not_allowlisted" };
  if (!hasPngSignature(bytes)) return { kind: "invalid_png" };
  if (
    bytes.byteLength !== FIXTURE_BYTES ||
    createHash("sha256").update(bytes).digest("hex") !== FIXTURE_SHA256
  ) {
    return { kind: "not_allowlisted" };
  }
  return { kind: "ready" };
}

export function buildOpenAIVisionRequest(imageBytes: r<Uint8Array>):
  | { kind: "ready"; request: OpenAIVisionRequest; body: string }
  | {
      kind: "image_too_large" | "invalid_image" | "request_too_large";
    } {
  if (imageBytes.byteLength > MAX_IMAGE_BYTES)
    return { kind: "image_too_large" };
  if (!hasPngSignature(imageBytes)) return { kind: "invalid_image" };
  const imageBuffer = new ArrayBuffer(imageBytes.byteLength);
  new Uint8Array(imageBuffer).set(imageBytes);
  const imageData = Buffer.from(imageBuffer).toString("base64");
  const request: OpenAIVisionRequest = {
    model: MODEL,
    store: false,
    background: false,
    reasoning: { effort: EFFORT },
    max_output_tokens: MAX_OUTPUT_TOKENS,
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text:
              "Transcribe only the visible printed text. Preserve line order and original scripts. " +
              "Do not describe the scene or add inferred text. Return exactly the required JSON object.",
          },
          {
            type: "input_image",
            image_url: `data:image/png;base64,${imageData}`,
            detail: "auto",
          },
        ],
      },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "cafe_notice_transcription_v1",
        strict: true,
        schema: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
          additionalProperties: false,
        },
      },
    },
  };
  const body = JSON.stringify(request);
  if (Buffer.byteLength(body, "utf8") > MAX_REQUEST_BYTES) {
    return { kind: "request_too_large" };
  }
  return { kind: "ready", request, body };
}

function safeUsage(
  value: unknown,
): { inputTokens: number; outputTokens: number } | null {
  if (!isRecord(value)) return null;
  const inputTokens = value.input_tokens;
  const outputTokens = value.output_tokens;
  const totalTokens = value.total_tokens;
  if (
    typeof inputTokens !== "number" ||
    !Number.isSafeInteger(inputTokens) ||
    inputTokens < 0 ||
    typeof outputTokens !== "number" ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 0 ||
    typeof totalTokens !== "number" ||
    !Number.isSafeInteger(totalTokens) ||
    totalTokens !== inputTokens + outputTokens
  ) {
    return null;
  }
  return { inputTokens, outputTokens };
}

export function parseOpenAIVisionResponse(value: unknown): OpenAIVisionResult {
  if (
    !isRecord(value) ||
    value.object !== "response" ||
    typeof value.status !== "string" ||
    value.model !== MODEL ||
    !Array.isArray(value.output)
  ) {
    return { kind: "malformed_response" };
  }
  if (value.status === "incomplete") return { kind: "incomplete" };
  if (value.status === "refused") return { kind: "refused" };
  if (value.status !== "completed") return { kind: "malformed_response" };

  let outputText: string | null = null;
  for (const item of value.output) {
    if (isRecord(item) && item.type === "reasoning") continue;
    if (!isRecord(item) || typeof item.type !== "string") {
      return { kind: "malformed_response" };
    }
    if (item.type === "message") {
      if (
        item.role !== "assistant" ||
        item.status !== "completed" ||
        !Array.isArray(item.content) ||
        outputText !== null ||
        item.content.length !== 1
      ) {
        return { kind: "malformed_response" };
      }
      const content = item.content[0];
      if (isRecord(content) && content.type === "refusal") {
        return { kind: "refused" };
      }
      if (
        !isRecord(content) ||
        content.type !== "output_text" ||
        typeof content.text !== "string"
      ) {
        return { kind: "malformed_response" };
      }
      outputText = content.text;
      continue;
    }
    return { kind: "malformed_response" };
  }
  if (outputText === null) return { kind: "malformed_response" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(outputText);
  } catch {
    return { kind: "malformed_response" };
  }
  if (
    !isRecord(parsed) ||
    Object.keys(parsed).length !== 1 ||
    typeof parsed.text !== "string"
  ) {
    return { kind: "malformed_response" };
  }
  const text = parsed.text.trim();
  if (text.length === 0 || text.length > MAX_TEXT_CHARACTERS) {
    return { kind: "malformed_response" };
  }
  const usage = safeUsage(value.usage);
  if (usage === null) return { kind: "usage_unknown" };
  return { kind: "ready", text, model: MODEL, ...usage };
}

type BoundedResponse =
  | { kind: "ready"; bytes: Uint8Array }
  | { kind: "missing_body" }
  | { kind: "read_error" }
  | { kind: "too_large" };

async function readBoundedResponse(
  response: r<Response>,
): Promise<BoundedResponse> {
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    const body = response.body;
    if (body === null) return { kind: "missing_body" };
    reader = body.getReader();
  } catch {
    return { kind: "read_error" };
  }
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    let chunk: Awaited<ReturnType<typeof reader.read>>;
    try {
      chunk = await reader.read();
    } catch {
      try {
        await reader.cancel();
      } catch {
        // Stream cleanup errors do not expose provider or transport content.
      }
      return { kind: "read_error" };
    }
    if (chunk.done) break;
    totalBytes += chunk.value.byteLength;
    if (totalBytes > MAX_RESPONSE_BYTES) {
      try {
        await reader.cancel();
      } catch {
        return { kind: "read_error" };
      }
      return { kind: "too_large" };
    }
    chunks.push(chunk.value);
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { kind: "ready", bytes: combined };
}

export async function requestOpenAIVision(
  imageBytes: r<Uint8Array>,
  apiKey: string,
  fetcher: r<OpenAIVisionFetch> = fetch,
): Promise<OpenAIVisionResult> {
  const built = buildOpenAIVisionRequest(imageBytes);
  if (built.kind !== "ready") return built;
  if (apiKey.length === 0 || /[\r\n]/u.test(apiKey)) {
    return { kind: "transport_error" };
  }
  let response: Response;
  try {
    response = await fetcher(RESPONSES_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: built.body,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { kind: "transport_error" };
  }
  if (response.status !== 200) {
    try {
      await response.body?.cancel();
    } catch {
      return { kind: "transport_error" };
    }
    return { kind: "http_error", status: response.status };
  }
  const boundedResponse = await readBoundedResponse(response);
  if (boundedResponse.kind === "read_error") {
    return { kind: "transport_error" };
  }
  if (boundedResponse.kind === "too_large") {
    return { kind: "response_too_large" };
  }
  if (boundedResponse.kind === "missing_body") {
    return { kind: "malformed_response" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(boundedResponse.bytes),
    );
  } catch {
    return { kind: "malformed_response" };
  }
  return parseOpenAIVisionResponse(parsed);
}

async function runProbe(): Promise<void> {
  if (process.argv.length !== 3 || process.argv[2] !== FIXTURE_SELECTOR) {
    console.log(JSON.stringify({ kind: "invalid_fixture" }));
    process.exitCode = 1;
    return;
  }
  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey === undefined || apiKey.length === 0) {
    console.log(JSON.stringify({ kind: "missing_api_key" }));
    process.exitCode = 1;
    return;
  }
  let imageBytes: Uint8Array;
  try {
    imageBytes = readFileSync(FIXTURE_PATH);
  } catch {
    console.log(JSON.stringify({ kind: "fixture_unavailable" }));
    process.exitCode = 1;
    return;
  }
  const fixture = validatePinnedVisionFixture(FIXTURE_SELECTOR, imageBytes);
  if (fixture.kind !== "ready") {
    console.log(JSON.stringify({ kind: "fixture_invalid" }));
    process.exitCode = 1;
    return;
  }
  if (imageBytes.byteLength > MAX_IMAGE_BYTES) {
    console.log(JSON.stringify({ kind: "image_too_large" }));
    process.exitCode = 1;
    return;
  }

  const startedAt = performance.now();
  const result = await requestOpenAIVision(imageBytes, apiKey);
  const elapsedMs = Math.round(performance.now() - startedAt);
  console.log(
    JSON.stringify({
      kind: result.kind,
      fixture: FIXTURE_SELECTOR,
      model: result.kind === "ready" ? result.model : MODEL,
      elapsedMs,
      imageBytes: imageBytes.byteLength,
      textCharacters: result.kind === "ready" ? result.text.length : null,
      usage:
        result.kind === "ready"
          ? {
              inputTokens: result.inputTokens,
              outputTokens: result.outputTokens,
            }
          : null,
      estimatedCostUsd: null,
      costEstimateNote:
        "The exact Luna image-to-token multiplier was not established by the reviewed research.",
      ...(result.kind === "http_error" ? { status: result.status } : {}),
    }),
  );
  if (result.kind !== "ready") {
    process.exitCode = 1;
    return;
  }
  try {
    mkdirSync(OUTPUT_DIRECTORY, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(OUTPUT_DIRECTORY, `vision-${FIXTURE_SELECTOR}-${Date.now()}.json`),
      JSON.stringify({ fixture: FIXTURE_SELECTOR, syntheticText: result.text }),
      { flag: "wx", mode: 0o600 },
    );
  } catch {
    console.log(JSON.stringify({ kind: "output_write_failed" }));
    process.exitCode = 1;
  }
}

if (import.meta.main) await runProbe();
