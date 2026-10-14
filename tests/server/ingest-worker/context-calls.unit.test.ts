import { LocalOwnerContextResult } from "@common/contracts/context";
import {
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_RESULT_BYTES,
} from "@common/contracts/limits";
import { WorkerFrame } from "@common/contracts/ws/job-stream";
import { createContextCalls } from "@server/ingest-worker/context-calls";
import {
  CONTEXT_CALLS_PER_JOB,
  SUGGEST_CONTEXT_CALLS,
} from "@server/ingest-worker/limits";
import { targetTools } from "@server/ingest-worker/pipeline/suggest";
import { describe, expect, test } from "bun:test";
import { CONTEXT_SCOPE } from "../../support/worker-device";

type Call = Extract<WorkerFrame, { kind: "context_call" }>;

function harness(
  limits: Partial<Parameters<typeof createContextCalls>[1]> = {},
) {
  const sent: Call[] = [];
  const calls = createContextCalls(
    (frame) => {
      const parsed = WorkerFrame.assert(frame);
      if (parsed.kind !== "context_call") throw new Error("Unexpected frame");
      sent.push(parsed);
    },
    {
      callsPerJob: CONTEXT_CALLS_PER_JOB,
      callBytes: MAX_CONTEXT_CALL_BYTES,
      resultBytes: MAX_CONTEXT_RESULT_BYTES,
      callMs: 60_000,
      ...limits,
    },
  );
  const loop = calls.toolLoop(CONTEXT_SCOPE);
  const signal = new AbortController().signal;
  return {
    calls,
    loop,
    sent,
    call: (name: string, args: unknown, abort = signal) =>
      loop.onToolCall({ name, arguments: args }, abort),
  };
}

const anchor = { messageId: "message-1", partId: "0", revisionId: null };
const neighbors = { anchor, direction: "before", limit: 4, continuation: null };

function neighborResult(
  query: r<Call["query"]>,
  next: string | null,
  messageId = "message-1",
) {
  return LocalOwnerContextResult.assert({
    version: 1,
    connectionId: query.connectionId,
    generation: query.generation,
    accountId: query.accountId,
    chat: query.chat,
    requestedThroughSequence: query.throughSequence,
    kind: "local_neighbors",
    anchor: { chat: query.chat, messageId, partId: "0" },
    direction: "before",
    status: "ok",
    throughSequence: "10",
    coverage: "local_partial",
    rows: [],
    nextCursorSequence: next,
  });
}

describe("context tool calls", () => {
  test("the six tools become scoped device queries; the scope never comes from the model", async () => {
    const { loop, sent, call } = harness();
    expect(loop.definitions.map((tool) => tool.name)).toEqual([
      "context_ids",
      "context_neighbors",
      "context_offset",
      "context_date",
      "context_date_range",
      "context_search",
    ]);
    const pending = [
      call("context_ids", { sources: [anchor] }),
      call("context_neighbors", neighbors),
      call("context_offset", {
        anchor,
        offset: -3,
        limit: 2,
        continuation: null,
      }),
      call("context_date", {
        date: "2026-10-12",
        timeZone: "Asia/Kuala_Lumpur",
        limit: 5,
        continuation: null,
      }),
      call("context_date_range", {
        fromInclusive: "2026-10-01T00:00:00Z",
        toExclusive: "2026-10-02T00:00:00Z",
        limit: 5,
        continuation: null,
      }),
      call("context_search", {
        term: "dinner",
        fromInclusive: null,
        toExclusive: null,
        limit: 3,
        continuation: null,
      }),
    ];
    expect(sent.map((frame) => frame.query.kind)).toEqual([
      "ids",
      "local_neighbors",
      "local_offset",
      "local_date",
      "local_date_range",
      "local_search",
    ]);
    for (const frame of sent) {
      expect(frame.query).toMatchObject({
        connectionId: CONTEXT_SCOPE.connectionId,
        generation: CONTEXT_SCOPE.generation,
        chat: CONTEXT_SCOPE.chat,
        throughSequence: null,
      });
    }
    expect(new Set(sent.map((frame) => frame.callId)).size).toBe(6);
    expect(pending).toHaveLength(6);
  });

  test("results bound to their query return to the model with a continuation for the next page", async () => {
    const { calls, sent, call } = harness();
    const first = call("context_neighbors", neighbors);
    const frame = sent[0]!;
    expect(calls.resolve(frame.callId, neighborResult(frame.query, "5"))).toBe(
      true,
    );
    const output = (await first) as { continuation: string };
    expect(output.continuation).toBe(
      JSON.stringify({ throughSequence: "10", cursorSequence: "5" }),
    );
    void call("context_neighbors", {
      ...neighbors,
      continuation: output.continuation,
    });
    expect(sent[1]!.query).toMatchObject({
      throughSequence: "10",
      cursorSequence: "5",
    });
    // A late or unknown result matches no waiting call.
    expect(calls.resolve(frame.callId, neighborResult(frame.query, null))).toBe(
      false,
    );
  });

  test("a result for another scope or larger than the bound never reaches the model", async () => {
    const { calls, sent, call } = harness();
    const mismatched = call("context_neighbors", neighbors);
    const result = neighborResult(sent[0]!.query, null);
    calls.resolve(sent[0]!.callId, { ...result, generation: "c".repeat(48) });
    expect(await mismatched).toEqual({ error: "result_mismatch" });
    const bytes = Buffer.byteLength(JSON.stringify(result));
    const bounded = harness({ resultBytes: bytes });
    const fits = bounded.call("context_neighbors", neighbors);
    bounded.calls.resolve(
      bounded.sent[0]!.callId,
      neighborResult(bounded.sent[0]!.query, null),
    );
    expect(await fits).toMatchObject({ continuation: null });
    const large = bounded.call("context_neighbors", neighbors);
    bounded.calls.resolve(
      bounded.sent[1]!.callId,
      neighborResult(bounded.sent[1]!.query, null, "message-10"),
    );
    expect(await large).toEqual({ error: "result_too_large" });
  });

  test("unknown tools and malformed arguments are refused without a device round trip", async () => {
    const { sent, call } = harness();
    expect(await call("context_everything", {})).toEqual({
      error: "invalid_arguments",
    });
    expect(
      await call("context_neighbors", { ...neighbors, chat: "other" }),
    ).toEqual({ error: "invalid_arguments" });
    expect(
      await call("context_offset", {
        anchor,
        offset: 0,
        limit: 2,
        continuation: null,
      }),
    ).toEqual({ error: "invalid_arguments" });
    expect(
      await call("context_neighbors", { ...neighbors, continuation: "{" }),
    ).toEqual({ error: "invalid_arguments" });
    expect(sent).toEqual([]);
  });

  test("the per-job budget is shared by every loop and concurrent call; exhaustion answers without a frame", async () => {
    const { calls, sent, call } = harness({ callsPerJob: 3 });
    const concurrent = [
      call("context_ids", { sources: [anchor] }),
      call("context_ids", { sources: [anchor] }),
    ];
    expect(calls.toolLoop(CONTEXT_SCOPE).maxCalls).toBe(1);
    void call("context_ids", { sources: [anchor] });
    expect(await call("context_ids", { sources: [anchor] })).toEqual({
      error: "call_budget_exhausted",
    });
    expect(calls.toolLoop(CONTEXT_SCOPE).maxCalls).toBe(0);
    expect(sent).toHaveLength(3);
    expect(calls.used).toBe(3);
    calls.close();
    expect(await Promise.all(concurrent)).toEqual([
      { error: "stream_closed" },
      { error: "stream_closed" },
    ]);
  });

  test("a suggestion target's loop gets its own budget within what the job has left", () => {
    const { calls, call } = harness({ callsPerJob: 6 });
    expect(calls.toolLoop(CONTEXT_SCOPE, SUGGEST_CONTEXT_CALLS).maxCalls).toBe(
      SUGGEST_CONTEXT_CALLS,
    );
    for (let index = 0; index < 4; index++)
      void call("context_ids", { sources: [anchor] });
    expect(calls.toolLoop(CONTEXT_SCOPE, SUGGEST_CONTEXT_CALLS).maxCalls).toBe(
      2,
    );
    const tools = targetTools({ calls, scope: CONTEXT_SCOPE }, "message-9");
    expect(tools.maxCalls).toBe(2);
    expect(tools.definitions).toBe(calls.toolLoop(CONTEXT_SCOPE).definitions);
  });

  test("a suggestion's target id resolves to the target's source message; other ids pass through", () => {
    const { calls, sent } = harness();
    const tools = targetTools({ calls, scope: CONTEXT_SCOPE }, "message-9");
    expect(tools.maxCalls).toBe(SUGGEST_CONTEXT_CALLS);
    const signal = new AbortController().signal;
    void tools.onToolCall(
      {
        name: "context_neighbors",
        arguments: {
          ...neighbors,
          anchor: { messageId: "target", partId: null, revisionId: null },
        },
      },
      signal,
    );
    void tools.onToolCall(
      {
        name: "context_ids",
        arguments: {
          sources: [
            { messageId: "target", partId: null, revisionId: null },
            anchor,
          ],
        },
      },
      signal,
    );
    expect(sent.map((frame) => frame.query)).toMatchObject([
      {
        kind: "local_neighbors",
        chat: CONTEXT_SCOPE.chat,
        anchor: { chat: CONTEXT_SCOPE.chat, messageId: "message-9" },
      },
      {
        kind: "ids",
        sources: [{ messageId: "message-9" }, { messageId: "message-1" }],
      },
    ]);
  });

  test("a call larger than the call bound, an unanswered call and an aborted job each end the call", async () => {
    const big = harness({ callBytes: 200 });
    expect(await big.call("context_ids", { sources: [anchor] })).toEqual({
      error: "call_too_large",
    });
    const slow = harness({ callMs: 1 });
    expect(await slow.call("context_ids", { sources: [anchor] })).toEqual({
      error: "context_timeout",
    });
    const aborted = harness();
    const controller = new AbortController();
    const pending = aborted.call(
      "context_ids",
      { sources: [anchor] },
      controller.signal,
    );
    controller.abort(new Error("job ended"));
    await expect(pending).rejects.toThrow("job ended");
  });
});
