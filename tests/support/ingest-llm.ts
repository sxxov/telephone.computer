import type { ExtractWindowInput } from "@server/common/memory/extract";
import type { ClassifyReplyabilityInput } from "@server/common/suggest/replyability";
import { randomUUID } from "node:crypto";
import { syntheticVector } from "./embedder-fake";
import { reasoningItem, responsesJson, toolCallItem } from "./llm-fake";

// A nondeterministic fake OpenAI endpoint for ingest load tests (P2-09).
// Every answer is valid for the task but differs on every call, so a retried
// window commits different results under the same extraction key; some
// requests fail with a 503 (the gateway retries them), some answers are not
// JSON (the worker asks once more), some extraction calls first ask the
// device for context through a tool, and a few memories cite a message the
// window never showed (validation drops and counts them). It keeps counts
// only, never the requests, so a million-message run stays small.

type Random = () => number;
export type IngestLlmPolicy = {
  /** Share of requests answered 503 before any work. */
  unavailableRate: number;
  /** Share of structured answers that are not JSON. */
  garbledRate: number;
  /** Share of first extraction turns that call `context_neighbors` instead of answering. */
  toolRate: number;
  /** Memories per window message, on average. */
  memoriesPerMessage: number;
  /** Extra latency per request, uniform in [0, maxLatencyMs). */
  maxLatencyMs: number;
};
type Task = "extract_window" | "classify_replyability" | "embed" | "other";

export const SCENARIO_LLM_POLICY: IngestLlmPolicy = {
  unavailableRate: 0.02,
  garbledRate: 0.01,
  toolRate: 0.05,
  memoriesPerMessage: 0.1,
  maxLatencyMs: 10,
};

function counters() {
  return {
    requests: {
      extract_window: 0,
      classify_replyability: 0,
      embed: 0,
      other: 0,
    },
    unavailable: 0,
    garbled: 0,
    toolCalls: 0,
    memories: 0,
    inputTokens: 0,
    outputTokens: 0,
  };
}
export type IngestLlmCounts = ReturnType<typeof counters>;

const tokensOf = (bytes: number) => Math.ceil(bytes / 3.5);

function pickFrom<T>(random: Random, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)]!;
}

/** One memory citing one to three window messages, spoken by the first one's sender. */
function memory(random: Random, input: r<ExtractWindowInput>) {
  const cited = Array.from({ length: 1 + Math.floor(random() * 3) }, () =>
    pickFrom(random, input.messages),
  );
  const ids = [...new Set(cited.map((message) => message.id))];
  const prior = input.memories[0];
  const dated = random() < 0.2;
  return {
    content: `Synthetic memory ${randomUUID()}`,
    sourceRefIds: ids,
    speakerRef: cited[0]!.sender,
    subjectRef: random() < 0.3 ? pickFrom(random, input.participants).id : null,
    supersedesIds: prior !== undefined && random() < 0.1 ? [prior.id] : [],
    calendar: dated
      ? [
          {
            kind: "date",
            previousEntryId: null,
            fromDate: "2026-11-20",
            toDate: "2026-11-21",
          },
        ]
      : [],
  };
}

function extraction(
  random: Random,
  input: r<ExtractWindowInput>,
  policy: r<IngestLlmPolicy>,
) {
  const mean = input.messages.length * policy.memoriesPerMessage;
  const count = Math.min(
    input.maxMemories,
    Math.floor(random() * (2 * mean + 1)),
  );
  const memories: unknown[] = Array.from({ length: count }, () =>
    memory(random, input),
  );
  // About one window in fifty also gets a memory citing a message it never saw.
  if (random() < 0.02)
    memories.push({ ...memory(random, input), sourceRefIds: ["s9999999"] });
  return { memories };
}

function replyability(random: Random, input: r<ClassifyReplyabilityInput>) {
  return {
    targets: input.targets.map((id) => ({ id, replyable: random() < 0.2 })),
  };
}

type Body = { input?: unknown; text?: { format?: { name?: unknown } } };

/** The task's JSON input (the user message) and whether the turn already carries a tool result. */
function turnOf(body: r<Body>) {
  const items = Array.isArray(body.input) ? (body.input as unknown[]) : [];
  const user = items[1] as { content?: unknown } | undefined;
  return {
    input:
      typeof user?.content === "string"
        ? (JSON.parse(user.content) as unknown)
        : undefined,
    afterTool: items.some(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        (item as { type?: unknown }).type === "function_call_output",
    ),
    format: body.text?.format?.name,
  };
}

function structured(
  random: Random,
  body: r<Body>,
  policy: r<IngestLlmPolicy>,
  counts: wr<IngestLlmCounts>,
): { task: Task; json: Record<string, unknown> } {
  const turn = turnOf(body);
  if (turn.format === "window_memories_v1") {
    const input = turn.input as ExtractWindowInput;
    if (!turn.afterTool && random() < policy.toolRate) {
      counts.toolCalls += 1;
      const anchor = {
        messageId: input.messages[0]!.id,
        partId: null,
        revisionId: null,
      };
      return {
        task: "extract_window",
        json: responsesJson([
          reasoningItem,
          toolCallItem(
            randomUUID().slice(0, 8),
            "context_neighbors",
            JSON.stringify({
              anchor,
              direction: "before",
              limit: 4,
              continuation: null,
            }),
          ),
        ]),
      };
    }
    const value = extraction(random, input, policy);
    counts.memories += value.memories.length;
    return { task: "extract_window", json: { value } };
  }
  if (turn.format === "window_replyability_v1")
    return {
      task: "classify_replyability",
      json: {
        value: replyability(random, turn.input as ClassifyReplyabilityInput),
      },
    };
  return { task: "other", json: { value: { text: "SYNTHETIC TEXT" } } };
}

function message(text: string, inputBytes: number) {
  const output = tokensOf(Buffer.byteLength(text)) + 40;
  return {
    ...responsesJson([
      reasoningItem,
      {
        type: "message",
        id: "msg_1",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text }],
      },
    ]),
    usage: {
      input_tokens: tokensOf(inputBytes),
      output_tokens: output,
      total_tokens: tokensOf(inputBytes) + output,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens_details: { reasoning_tokens: 40 },
    },
  };
}

async function respond(
  request: Request,
  random: Random,
  policy: r<IngestLlmPolicy>,
  counts: wr<IngestLlmCounts>,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  const text = await request.text();
  if (policy.maxLatencyMs > 0) await Bun.sleep(random() * policy.maxLatencyMs);
  if (random() < policy.unavailableRate) {
    counts.unavailable += 1;
    return Response.json(
      { error: { message: "synthetic overload" } },
      { status: 503 },
    );
  }
  if (path === "/v1/embeddings") {
    counts.requests.embed += 1;
    const body = JSON.parse(text) as {
      input: string[];
      dimensions: number;
      model: string;
    };
    const tokens = body.input.reduce(
      (sum, item) => sum + tokensOf(Buffer.byteLength(item)),
      0,
    );
    counts.inputTokens += tokens;
    return Response.json({
      object: "list",
      model: body.model,
      data: body.input.map((item, index) => ({
        object: "embedding",
        index,
        embedding: syntheticVector(item, body.dimensions),
      })),
      usage: { prompt_tokens: tokens, total_tokens: tokens },
    });
  }
  if (path !== "/v1/responses") return new Response(null, { status: 404 });
  const answer = structured(random, JSON.parse(text) as Body, policy, counts);
  counts.requests[answer.task] += 1;
  counts.inputTokens += tokensOf(text.length);
  if (!("value" in answer.json)) return Response.json(answer.json);
  const garbled = random() < policy.garbledRate;
  if (garbled) counts.garbled += 1;
  const json = message(
    garbled ? "{not json" : JSON.stringify(answer.json.value),
    text.length,
  );
  counts.outputTokens += json.usage.output_tokens;
  return Response.json(json);
}

/** Starts the fake on 127.0.0.1; workers reach it through LLM_BASE_URL. */
export function startIngestLlm(
  policy: r<IngestLlmPolicy> = SCENARIO_LLM_POLICY,
) {
  const counts = counters();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    // Nondeterministic on purpose: retried calls must give different answers.
    fetch: (request) => respond(request, Math.random, policy, counts),
  });
  return {
    baseUrl: `http://127.0.0.1:${server.port}/v1/`,
    apiKey: "synthetic-openai-key",
    counts,
    stop: () => server.stop(true),
  };
}
export type IngestLlm = ReturnType<typeof startIngestLlm>;
