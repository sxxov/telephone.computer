import { createLlmGateway } from "@server/common/llm/gateway";
import { decodeVector, usableVector } from "@server/common/memory/vectors";
import { createLogger } from "@server/common/platform/logger";
import type { WindowState } from "@server/ingest-worker/pipeline";
import { embedStep } from "@server/ingest-worker/pipeline/embed";
import { expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
import { fakeExtraction, windowSources } from "../../support/commit-results";
import { fakeEmbedder, syntheticVector } from "../../support/embedder-fake";

const DIMS = 8;
const window = {
  chatKey: "c".repeat(64),
  fromSeq: 1,
  throughSeq: 4,
  messageCount: 4,
  digest: "d".repeat(64),
};
const signal = new AbortController().signal;

/** A claimed window job's state after the producing steps: `variant`'s results, or none. */
function stateOf(
  variant: string | undefined,
  withMemories = true,
): WindowState {
  const produced =
    variant === undefined
      ? undefined
      : fakeExtraction(
          window,
          withMemories ? windowSources(window) : [],
          variant,
        );
  return {
    job: {
      kind: "claimed",
      job: { id: "job-1", kind: "window", tenantId: "tenant-1", attempt: 1 },
      leaseGeneration: 2,
      leaseMs: 1000,
      deviceConnectTimeoutMs: 1000,
      window,
      fenceGeneration: 1,
    },
    context: undefined as never,
    ref: window,
    usage: [],
    window: undefined,
    results: produced,
    committed: false,
  };
}

test("every new memory gets its vector in memory order, and the call's usage joins the attempt's", async () => {
  const results = fakeExtraction(window, windowSources(window), "embed");
  const calls: string[][] = [];
  const state = stateOf("embed");
  const step = embedStep(fakeEmbedder(DIMS, (texts) => calls.push([...texts])));
  expect(await step.run(state, signal)).toEqual({ kind: "ok" });
  expect(calls).toEqual([results.memories.map((memory) => memory.content)]);
  const embeddings = state.results!.embeddings!;
  expect(embeddings).toMatchObject({
    model: "text-embedding-3-small",
    dims: DIMS,
  });
  for (const [index, vector] of embeddings.vectors.entries()) {
    const bytes = decodeVector(vector);
    expect(usableVector(bytes, DIMS)).toBe(true);
    const expected = Float32Array.from(
      syntheticVector(results.memories[index]!.content, DIMS),
    );
    expect(new Float32Array(bytes.buffer)).toEqual(expected);
  }
  expect(state.results!.usage).toEqual(results.usage);
  expect(state.usage).toMatchObject([
    {
      task: "embed",
      usageKnown: true,
      inputTokens: results.memories.length * 8,
    },
  ]);
});

test("a window without memories embeds nothing", async () => {
  let calls = 0;
  const step = embedStep(
    fakeEmbedder(DIMS, () => {
      calls += 1;
    }),
  );
  expect(await step.run(stateOf("none", false), signal)).toEqual({
    kind: "skipped",
  });
  expect(await step.run(stateOf(undefined), signal)).toEqual({
    kind: "skipped",
  });
  expect(calls).toBe(0);
});

function failingGateway(transport: (request: Request) => Promise<Response>) {
  return createLlmGateway(
    "synthetic-openai-key",
    transport,
    createManualClock(0),
    createLogger({ service: "test", strict: true, sink: () => undefined }),
    { embeddingDims: DIMS, retry: { attempts: 1 } },
  );
}

test("a failed embedding call fails the job as llm_unavailable instead of committing memories without vectors", async () => {
  const gateway = failingGateway(
    async () => new Response("{}", { status: 503 }),
  );
  const state = stateOf("failing");
  expect(await embedStep(gateway).run(state, signal)).toEqual({
    kind: "failed",
    code: "llm_unavailable",
    retryable: true,
  });
  expect(state.results!.embeddings).toBeUndefined();
});

test("a call that may have been billed keeps its reserved cost for the job's fail", async () => {
  // The connection drops after the request was sent: the provider may have run it.
  const gateway = failingGateway(async () => {
    throw new TypeError("connection reset");
  });
  const state = stateOf("dropped");
  expect(await embedStep(gateway).run(state, signal)).toMatchObject({
    kind: "failed",
    code: "llm_unavailable",
  });
  expect(state.usage).toMatchObject([
    { task: "embed", usageKnown: false, costMicros: 0 },
  ]);
  expect(state.usage[0]!.reservedCostMicros).toBeGreaterThan(0);
});
