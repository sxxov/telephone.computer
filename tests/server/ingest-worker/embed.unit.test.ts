import { createLlmGateway } from "@server/common/llm/gateway";
import { decodeVector, usableVector } from "@server/common/memory/vectors";
import { AppError } from "@server/common/platform/errors";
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

test("every new memory gets its vector in memory order, and the call's usage joins the commit's", async () => {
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
  expect(state.results!.usage.map((usage) => usage.task)).toEqual([
    "extract_window",
    "embed",
  ]);
  expect(state.results!.usage[1]).toMatchObject({
    usageKnown: true,
    inputTokens: results.memories.length * 8,
  });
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

test("a failed embedding call fails the job as retryable instead of committing memories without vectors", async () => {
  const gateway = createLlmGateway(
    "synthetic-openai-key",
    async () => new Response("{}", { status: 503 }),
    createManualClock(0),
    createLogger({ service: "test", strict: true, sink: () => undefined }),
    { embeddingDims: DIMS, retry: { attempts: 1 } },
  );
  const state = stateOf("failing");
  await expect(embedStep(gateway).run(state, signal)).rejects.toThrow(AppError);
  expect(state.results!.embeddings).toBeUndefined();
});
