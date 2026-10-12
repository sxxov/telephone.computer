import { type } from "arktype";
import type { TokenCounts } from "./costs";

// Ported from the three legacy raw-fetch clients
// (legacy/packages/{memory,suggest}/src/openai-*.ts), kept as one copy.

export const OPENAI_API_URL = "https://api.openai.com/v1/";

export type LlmTransport = (request: Request) => Promise<Response>;

/**
 * @public
 * The production transport and the package's only fetch; remove this tag when the worker entrypoint passes it (P2-05).
 */
export const openAiTransport: LlmTransport = (request: Request) =>
  fetch(request);

export function openAiRequest(
  url: URL,
  apiKey: string,
  clientRequestId: string,
  body: string | FormData,
  signal: AbortSignal,
): Request {
  return new Request(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      // OpenAI logs this id, so support can trace a call that timed out client-side.
      "X-Client-Request-Id": clientRequestId,
      ...(typeof body === "string"
        ? { "Content-Type": "application/json" }
        : {}),
    },
    body,
    redirect: "error",
    cache: "no-store",
    signal,
  });
}

// Reads at most maxBytes; undefined means the body was larger and is cancelled.
async function readBounded(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array | undefined> {
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks, total);
}

export function decodeJson(
  text: string,
): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error) {
    if (error instanceof SyntaxError) return { ok: false };
    throw error;
  }
}

type BodyRead =
  | { kind: "json"; value: unknown }
  | { kind: "too_large" }
  | { kind: "malformed" };

export async function readJson(
  response: Response,
  maxBytes: number,
): Promise<BodyRead> {
  const bytes = await readBounded(response, maxBytes);
  if (bytes === undefined) return { kind: "too_large" };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) return { kind: "malformed" };
    throw error;
  }
  const decoded = decodeJson(text);
  return decoded.ok
    ? { kind: "json", value: decoded.value }
    : { kind: "malformed" };
}

// The provider may answer with a dated snapshot of the requested family.
export function modelMatches(requested: string, returned: unknown): boolean {
  return (
    typeof returned === "string" &&
    (returned === requested ||
      (returned.startsWith(`${requested}-`) &&
        /^\d{4}-\d{2}-\d{2}$/.test(returned.slice(requested.length + 1))))
  );
}

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const ResponsesUsage = type({
  input_tokens: Count,
  output_tokens: Count,
  total_tokens: Count,
  "input_tokens_details?": {
    "cached_tokens?": Count,
    "cache_write_tokens?": Count,
  },
  "output_tokens_details?": { "reasoning_tokens?": Count },
});

// Undefined means unknown usage: missing, malformed or inconsistent counts.
function parseTokenUsage(value: unknown): TokenCounts | undefined {
  const usage = ResponsesUsage(value);
  if (usage instanceof type.errors) return undefined;
  const cachedTokens = usage.input_tokens_details?.cached_tokens ?? 0;
  const cacheWriteTokens = usage.input_tokens_details?.cache_write_tokens ?? 0;
  const reasoningTokens = usage.output_tokens_details?.reasoning_tokens ?? 0;
  if (
    usage.input_tokens + usage.output_tokens !== usage.total_tokens ||
    cachedTokens + cacheWriteTokens > usage.input_tokens ||
    reasoningTokens > usage.output_tokens
  )
    return undefined;
  return {
    inputTokens: usage.input_tokens,
    cachedTokens,
    cacheWriteTokens,
    outputTokens: usage.output_tokens,
    reasoningTokens,
  };
}

const Envelope = type({
  object: "'response'",
  status: "string",
  model: "string",
  output: "unknown[]",
  "usage?": "unknown",
  "incomplete_details?": "unknown",
});
const MessageItem = type({
  type: "'message'",
  role: "'assistant'",
  status: "'completed'",
  content: "unknown[]",
});
const ReasoningItem = type({ type: "'reasoning'" });
const FunctionCallItem = type({
  type: "'function_call'",
  call_id: "string > 0",
  name: "string",
  arguments: "string",
});
const OutputText = type({ type: "'output_text'", text: "string" });
const RefusalContent = type({ type: "'refusal'", refusal: "string" });
const ContentFilter = type({ reason: "'content_filter'" });

export type FunctionCall = { callId: string; name: string; arguments: string };

export type ResponsesTurn =
  | { kind: "message"; text: string; usage: TokenCounts | undefined }
  | {
      kind: "tool_calls";
      calls: FunctionCall[];
      output: readonly unknown[];
      usage: TokenCounts | undefined;
    }
  | { kind: "refused"; usage: TokenCounts | undefined }
  | { kind: "invalid"; code: string; usage: TokenCounts | undefined };

type Items =
  | { kind: "items"; text: string | undefined; calls: FunctionCall[] }
  | { kind: "refused" }
  | { kind: "invalid"; code: string };

function readItems(output: r<readonly unknown[]>): Items {
  let text: string | undefined;
  const calls: FunctionCall[] = [];
  for (const item of output) {
    if (ReasoningItem.allows(item)) continue;
    if (FunctionCallItem.allows(item)) {
      calls.push({
        callId: item.call_id,
        name: item.name,
        arguments: item.arguments,
      });
      continue;
    }
    if (
      !MessageItem.allows(item) ||
      text !== undefined ||
      item.content.length !== 1
    )
      return { kind: "invalid", code: "output_item" };
    const content = item.content[0];
    if (RefusalContent.allows(content)) return { kind: "refused" };
    if (!OutputText.allows(content))
      return { kind: "invalid", code: "output_content" };
    text = content.text;
  }
  return { kind: "items", text, calls };
}

export function parseResponsesTurn(
  value: unknown,
  model: string,
): ResponsesTurn {
  if (!Envelope.allows(value) || !modelMatches(model, value.model))
    return { kind: "invalid", code: "envelope", usage: undefined };
  const usage = parseTokenUsage(value.usage);
  if (value.status === "incomplete")
    return ContentFilter.allows(value.incomplete_details)
      ? { kind: "refused", usage }
      : { kind: "invalid", code: "incomplete", usage };
  if (value.status !== "completed")
    return { kind: "invalid", code: "status", usage };
  const items = readItems(value.output);
  if (items.kind !== "items") return { ...items, usage };
  if (items.calls.length > 0)
    return {
      kind: "tool_calls",
      calls: items.calls,
      output: value.output,
      usage,
    };
  return items.text === undefined
    ? { kind: "invalid", code: "no_message", usage }
    : { kind: "message", text: items.text, usage };
}
