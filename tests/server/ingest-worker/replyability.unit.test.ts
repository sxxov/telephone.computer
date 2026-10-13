import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import { createLlmGateway } from "@server/common/llm/gateway";
import { createLogger } from "@server/common/platform/logger";
import type { ClassifyReplyabilityInput } from "@server/common/suggest/replyability";
import { createContextCalls } from "@server/ingest-worker/context-calls";
import { runPipeline, type WindowState } from "@server/ingest-worker/pipeline";
import { embedStep } from "@server/ingest-worker/pipeline/embed";
import { replyabilityStep } from "@server/ingest-worker/pipeline/replyability";
import { attemptUsage } from "@server/ingest-worker/pipeline/usage";
import { expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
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

type Answer = (input: r<ClassifyReplyabilityInput>) => Response;

/** The real gateway on a fake provider; each classify call takes the next answer, embeddings `embeddings`. */
function gateway(answers: readonly Answer[], embeddings?: () => Response) {
  const inputs: ClassifyReplyabilityInput[] = [];
  const transport = async (request: Request) => {
    if (
      embeddings !== undefined &&
      new URL(request.url).pathname.endsWith("/embeddings")
    )
      return embeddings();
    const body = (await request.json()) as {
      input: { content: string }[];
      text: { format: { name: string } };
    };
    expect(body.text.format.name).toBe("window_replyability_v1");
    const input = JSON.parse(
      body.input[1]!.content,
    ) as ClassifyReplyabilityInput;
    const answer = answers[inputs.length];
    inputs.push(input);
    if (answer === undefined) throw new Error("Unexpected classify call");
    return answer(input);
  };
  const llm = createLlmGateway(
    "test-key",
    transport,
    createManualClock(1_000_000),
    createLogger({ service: "test", strict: true, sink: () => undefined }),
    { retry: { attempts: 1 } },
  );
  return { llm, inputs };
}

/** A window whose extraction already ran and found nothing to remember. */
function stateOf(events: readonly SourceMessageEvent[]): WindowState {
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
    window: { begin: windowBegin(window), events: [...events], bytes: 0 },
    results: {
      extractionKey: "e".repeat(64),
      modelRev: "gpt-6-luna",
      promptRev: "prompt",
      memories: [],
      citations: [],
      supersessions: [],
      invalidations: [],
      calendar: [],
      replyability: [],
      suggestions: [],
      usage: [],
    },
    committed: false,
  };
}

/** Every target replyable when its text ends with a question mark, plus a foreign id. */
const byQuestion: Answer = (input) =>
  json(
    textOutput({
      targets: [
        ...input.targets.map((id) => ({
          id,
          replyable: input.messages
            .find((message) => message.id === id)!
            .text.endsWith("?"),
        })),
        { id: "s1", replyable: true },
      ],
    }),
  );
const malformed: Answer = () => json(textOutput({ targets: "none" }));
const refused: Answer = () =>
  json(responsesJson([messageItem({ type: "refusal", refusal: "no" })]));
const signal = new AbortController().signal;

function asked(count: number) {
  return syntheticEvents(count).map((event, index) => ({
    ...event,
    text: index % 2 === 0 ? `note ${index}` : `question ${index}?`,
  }));
}

test("one call classifies the window's incoming messages; flagged ones join the results with counts and usage", async () => {
  const { llm, inputs } = gateway([byQuestion]);
  const state = stateOf(asked(6));
  expect(await replyabilityStep(llm).run(state, signal)).toEqual({
    kind: "ok",
  });
  expect(inputs).toHaveLength(1);
  // Senders 0 and 3 are the owner's: context, never targets.
  expect(inputs[0]!.targets).toEqual(["s2", "s3", "s5", "s6"]);
  expect(state.results?.replyability).toEqual([
    { sourceMessageId: "message-2" },
    { sourceMessageId: "message-6" },
  ]);
  expect(state.results?.replyabilityCounts).toEqual({
    targets: 4,
    flagged: 2,
    withoutText: 0,
    unanswered: 0,
    // s1 is the owner's message.
    foreignIds: 1,
    duplicateIds: 0,
  });
  // The call's usage joins the attempt's as it returns; the commit sends the running totals.
  expect(state.usage.map((usage) => [usage.task, usage.inputTokens])).toEqual([
    ["classify_replyability", 100],
  ]);
  expect(state.results?.usage).toEqual([]);
});

test("an unusable output is asked for again once; a second one fails the window, retryable unless refused, keeping both calls' usage", async () => {
  const again = gateway([malformed, byQuestion]);
  const state = stateOf(asked(3));
  expect(await replyabilityStep(again.llm).run(state, signal)).toEqual({
    kind: "ok",
  });
  expect(again.inputs).toHaveLength(2);
  expect(state.usage[0]?.inputTokens).toBe(200);
  for (const [answers, retryable] of [
    [[malformed, malformed], true],
    [[malformed, refused], false],
  ] as const) {
    const failing = gateway(answers);
    const window = stateOf(asked(3));
    expect(await replyabilityStep(failing.llm).run(window, signal)).toEqual({
      kind: "failed",
      code: "invalid_output",
      retryable,
    });
    expect(window.results?.replyability).toEqual([]);
    // Both calls were paid for: the job's fail reports them.
    expect(
      window.usage.map((usage) => [usage.task, usage.inputTokens]),
    ).toEqual([["classify_replyability", 200]]);
  }
  const unavailable = gateway([() => status(400)]);
  expect(
    await replyabilityStep(unavailable.llm).run(stateOf(asked(3)), signal),
  ).toEqual({ kind: "failed", code: "llm_unavailable", retryable: false });
});

test("a step failing after classification still reports its cost: the attempt's usage keeps the classify call", async () => {
  const { llm } = gateway(
    [byQuestion],
    () => new Response("{}", { status: 503 }),
  );
  const state = stateOf(asked(3));
  state.results = {
    ...state.results!,
    memories: [
      {
        content: "Me said synthetic text 1.",
        sourceStartAt: "2026-10-12T00:00:00.000Z",
        sourceEndAt: "2026-10-12T00:00:00.001Z",
      },
    ],
  };
  // Classification, then embedding the window's memory, which the provider refuses.
  expect(
    await runPipeline(
      [replyabilityStep(llm), embedStep(llm)],
      state,
      signal,
      () => undefined,
    ),
  ).toEqual({ kind: "failed", code: "llm_unavailable", retryable: true });
  expect(state.committed).toBe(false);
  // What the job's fail sends: the classify call's tokens, and the embedding attempt.
  expect(
    attemptUsage(state).map((usage) => [usage.task, usage.inputTokens]),
  ).toEqual([
    ["classify_replyability", 100],
    ["embed", 0],
  ]);
});

test("a window with only the owner's messages and captionless media calls no model", async () => {
  const events = syntheticEvents(4).map((event) =>
    event.senderId === "self"
      ? event
      : { ...event, text: "", mediaHandle: `media-${event.sequence}` },
  );
  const { llm, inputs } = gateway([]);
  const state = stateOf(events);
  expect(await replyabilityStep(llm).run(state, signal)).toEqual({
    kind: "ok",
  });
  expect(inputs).toHaveLength(0);
  expect(state.results?.replyabilityCounts).toEqual({
    targets: 0,
    flagged: 0,
    withoutText: 2,
    unanswered: 0,
    foreignIds: 0,
    duplicateIds: 0,
  });
  expect(state.usage).toEqual([]);
});

test("the window is read as extraction reads it: latest edit, deleted messages left out, media as text", async () => {
  const [first, second, third, fourth] = asked(4);
  const events: SourceMessageEvent[] = [
    first!,
    second!,
    { ...third!, text: "", mediaHandle: "voice-1" },
    fourth!,
    {
      kind: "edit",
      sequence: 5,
      eventId: "event-5",
      observedAt: null,
      source: { ...second!.source, revisionId: "revision-2" },
      text: "edited question?",
    },
    {
      kind: "delete_message",
      sequence: 6,
      eventId: "event-6",
      observedAt: null,
      source: {
        chat: fourth!.source.chat,
        messageId: fourth!.source.messageId,
      },
    },
  ];
  const { llm, inputs } = gateway([byQuestion]);
  const state = stateOf(events);
  state.mediaText = new Map([
    [third!.eventId, { kind: "audio", text: "can you call me back?" }],
  ]);
  expect(await replyabilityStep(llm).run(state, signal)).toEqual({
    kind: "ok",
  });
  // Message 4 was deleted; message 2 reads as its edit, message 3 as its transcript.
  expect(inputs[0]!.messages.map((message) => message.text)).toEqual([
    "note 0",
    "edited question?",
    '[audio transcript] "can you call me back?"',
  ]);
  expect(inputs[0]!.targets).toEqual(["s2", "s3"]);
  expect(state.results?.replyability).toEqual([
    { sourceMessageId: "message-2" },
  ]);
});
