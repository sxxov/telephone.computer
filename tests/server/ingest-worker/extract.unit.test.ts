import { createLlmGateway } from "@server/common/llm/gateway";
import { senderRef } from "@server/common/memory/participants";
import { createLogger } from "@server/common/platform/logger";
import type { ApiClient } from "@server/ingest-worker/adapters/api-client";
import { createContextCalls } from "@server/ingest-worker/context-calls";
import type { WindowState } from "@server/ingest-worker/pipeline";
import { extractStep } from "@server/ingest-worker/pipeline/extract";
import { resolveToolRefs } from "@server/ingest-worker/pipeline/extract-input";
import { expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
import { syntheticVector } from "../../support/embedder-fake";
import {
  json,
  messageItem,
  responsesJson,
  status,
  textOutput,
} from "../../support/llm-fake";
import {
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";

type Reply = () => Response;

/** The real gateway on a fake provider: embeddings always answer, extraction calls take `replies` in turn. */
function gateway(replies: readonly Reply[]) {
  const seen = { extractions: 0, embeddings: 0 };
  const transport = async (request: Request) => {
    if (new URL(request.url).pathname.endsWith("/embeddings")) {
      seen.embeddings += 1;
      const body = (await request.json()) as {
        input: string[];
        dimensions: number;
      };
      return json({
        object: "list",
        model: "text-embedding-3-small",
        data: body.input.map((text, index) => ({
          object: "embedding",
          index,
          embedding: syntheticVector(text, body.dimensions),
        })),
        usage: { prompt_tokens: 8, total_tokens: 8 },
      });
    }
    const reply = replies[seen.extractions++];
    if (reply === undefined) throw new Error("Unexpected extraction call");
    return reply();
  };
  const llm = createLlmGateway(
    "test-key",
    transport,
    createManualClock(1_000_000),
    createLogger({ service: "test", strict: true, sink: () => undefined }),
    { embeddingDims: 8, retry: { attempts: 1 } },
  );
  return { llm, seen };
}

function api(answer: "found" | "lost" = "found"): ApiClient {
  return {
    memoryContext: async () =>
      answer === "lost"
        ? { kind: "lost" }
        : {
            kind: "found",
            memories: [],
            coverage: { method: "exact", candidates: 0 },
          },
  } as Partial<ApiClient> as ApiClient;
}

function stateOf(events = syntheticEvents(3)): WindowState {
  const window = windowDescriptor(events);
  return {
    job: {
      kind: "claimed",
      job: { id: "job-1", kind: "window", tenantId: "tenant-1", attempt: 1 },
      leaseGeneration: 1,
      leaseMs: 1000,
      deviceConnectTimeoutMs: 1000,
      window,
      fenceGeneration: 1,
    },
    context: createContextCalls(() => undefined, {
      callsPerJob: 4,
      callBytes: 16 * 1024,
      resultBytes: 80 * 1024,
      callMs: 1000,
    }),
    ref: window,
    usage: [],
    window: { begin: windowBegin(window), events, bytes: 0 },
    results: undefined,
    committed: false,
  };
}

const memory = {
  content: "Me said synthetic text 1.",
  sourceRefIds: ["s1"],
  speakerRef: "p1",
  subjectRef: null,
  supersedesIds: [],
  calendar: [],
};
const valid: Reply = () => json(textOutput({ memories: [memory] }));
const malformed: Reply = () => json(textOutput({ memories: "not a list" }));
const refused: Reply = () =>
  json(responsesJson([messageItem({ type: "refusal", refusal: "no" })]));
const signal = new AbortController().signal;

test("an unusable output is asked for again once; the second answer is used and both calls are paid for", async () => {
  const { llm, seen } = gateway([malformed, valid]);
  const state = stateOf();
  expect(await extractStep(llm, api()).run(state, signal)).toEqual({
    kind: "ok",
  });
  expect(seen).toEqual({ extractions: 2, embeddings: 1 });
  const first = state.window!.events[0]!;
  expect(state.results?.memories).toEqual([
    {
      content: memory.content,
      sourceStartAt: "2026-10-12T00:00:00.000Z",
      sourceEndAt: "2026-10-12T00:00:00.001Z",
      // The sender of s1, as its source message stores it.
      speakerRef: senderRef(
        state.window!.begin.chatKey,
        first.kind === "message" ? first.senderId : "",
      ),
    },
  ]);
  expect(state.results?.citations).toEqual([
    { memory: 0, sourceMessageId: "message-1", revision: "original" },
  ]);
  // Each call's usage joins the attempt's as it returns; the commit sends the running totals.
  expect(state.usage.map((usage) => [usage.task, usage.inputTokens])).toEqual([
    ["embed", 8],
    ["extract_window", 200],
  ]);
  expect(state.results?.usage).toEqual([]);
  expect(state.results?.extraction).toEqual({
    mediaSkipped: 0,
    textTruncated: 0,
    rejected: {},
  });
});

test("a second unusable output fails the window as invalid_output, retryable unless the model refused, and keeps the calls' usage", async () => {
  for (const [replies, retryable] of [
    [[malformed, malformed], true],
    [[malformed, refused], false],
  ] as const) {
    const { llm, seen } = gateway(replies);
    const state = stateOf();
    expect(await extractStep(llm, api()).run(state, signal)).toEqual({
      kind: "failed",
      code: "invalid_output",
      retryable,
    });
    expect(seen.extractions).toBe(2);
    expect(state.results).toBeUndefined();
    // Both calls were paid for: the job's fail reports them.
    expect(state.usage.map((usage) => [usage.task, usage.usageKnown])).toEqual([
      ["embed", true],
      ["extract_window", true],
    ]);
    expect(state.usage[1]!.inputTokens).toBeGreaterThan(0);
  }
});

test("a provider failure fails the window as llm_unavailable at once", async () => {
  const { llm, seen } = gateway([() => status(400)]);
  expect(await extractStep(llm, api()).run(stateOf(), signal)).toEqual({
    kind: "failed",
    code: "llm_unavailable",
    retryable: false,
  });
  expect(seen.extractions).toBe(1);
});

test("a lease lost while reading memory context ends the window before any extraction", async () => {
  const { llm, seen } = gateway([]);
  expect(await extractStep(llm, api("lost")).run(stateOf(), signal)).toEqual({
    kind: "lost",
  });
  expect(seen).toEqual({ extractions: 0, embeddings: 1 });
});

test("a window of media alone calls no model and leaves results with no memories", async () => {
  const events = syntheticEvents(2).map((event, index) => ({
    ...event,
    text: "",
    mediaHandle: `media-${index}`,
  }));
  const { llm, seen } = gateway([]);
  const state = stateOf(events);
  expect(await extractStep(llm, api()).run(state, signal)).toEqual({
    kind: "ok",
  });
  expect(seen).toEqual({ extractions: 0, embeddings: 0 });
  expect(state.results).toMatchObject({
    memories: [],
    citations: [],
    usage: [],
    extraction: { mediaSkipped: 2, textTruncated: 0, rejected: {} },
  });
});

test("a context tool call naming a window message by ref reaches the device with its source id", () => {
  const messages = new Map([["s2", { sourceMessageId: "message-2" }]]);
  const refs = messages as unknown as Parameters<typeof resolveToolRefs>[1];
  expect(
    resolveToolRefs(
      { anchor: { messageId: "s2", partId: null }, direction: "before" },
      refs,
    ),
  ).toEqual({
    anchor: { messageId: "message-2", partId: null },
    direction: "before",
  });
  expect(
    resolveToolRefs(
      { sources: [{ messageId: "s2" }, { messageId: "from-a-result" }] },
      refs,
    ),
  ).toEqual({
    sources: [{ messageId: "message-2" }, { messageId: "from-a-result" }],
  });
  expect(resolveToolRefs("not an object", refs)).toBe("not an object");
});
