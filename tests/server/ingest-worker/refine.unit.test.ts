import {
  MAX_REFINE_DRAFT_LENGTH,
  MAX_REFINE_INSTRUCTION_LENGTH,
} from "@common/contracts/limits";
import { SUGGESTION_CONTEXT_BYTES } from "@server/api/limits";
import { STRUCTURED_TASKS } from "@server/common/llm/tasks";
import { renderMemory } from "@server/common/memory/render";
import { createLogger } from "@server/common/platform/logger";
import {
  REFINE_REPLY_LANGUAGE,
  refineInput,
} from "@server/common/suggest/refine";
import {
  SUGGEST_CONTEXT_MESSAGES,
  SUGGEST_RECENT_BYTES,
  SUGGEST_TARGET_BYTES,
  WINDOW_BUFFER_BYTES,
} from "@server/ingest-worker/limits";
import { createJobSession } from "@server/ingest-worker/session";
import { expect, test } from "bun:test";
import {
  callOptions,
  createLlmHarness,
  json,
  textOutput,
} from "../../support/llm-fake";
import {
  syntheticEvents,
  windowBegin,
  windowDescriptor,
} from "../../support/worker-device";

const invalidFrame = { kind: "rejected", code: "invalid_frame" } as const;
const draft = {
  kind: "draft",
  draftRevision: 4,
  text: "ok i come at 8",
  instruction: "warmer",
} as const;

function session() {
  const lines: string[] = [];
  const created = createJobSession(
    WINDOW_BUFFER_BYTES,
    () => undefined,
    createLogger({
      service: "test",
      strict: true,
      sink: (line: string) => {
        lines.push(line);
      },
    }),
  );
  return { session: created, lines };
}

test("a refine job takes one draft for its revision, before or after its window; other jobs take none", async () => {
  const refine = session();
  const events = syntheticEvents(3);
  const window = windowDescriptor(events);
  const admitted = refine.session.expect(
    { chatKey: window.chatKey, maxMessages: SUGGEST_CONTEXT_MESSAGES + 1 },
    false,
  );
  const drafted = refine.session.expectDraft(4);
  refine.session.receive(JSON.stringify(draft));
  // A second draft changes nothing: the job revises the draft it was asked about.
  refine.session.receive(JSON.stringify({ ...draft, text: "another" }));
  refine.session.receive(JSON.stringify(windowBegin(window)));
  refine.session.receive(
    JSON.stringify({ kind: "events", sourceMessageEvents: events }),
  );
  refine.session.receive(JSON.stringify({ kind: "window_end" }));
  expect(await drafted).toEqual({ kind: "draft", draft });
  expect((await admitted).kind).toBe("admitted");
  expect(
    refine.lines.filter((line) => line.includes("worker.draft_ignored")),
  ).toHaveLength(1);

  // A draft for another revision than the job's is refused.
  const stale = session();
  const refused = stale.session.expectDraft(4);
  stale.session.receive(JSON.stringify({ ...draft, draftRevision: 3 }));
  expect(await refused).toEqual(invalidFrame);

  // A window job never takes a draft: it fails the window.
  const windowJob = session();
  const result = windowJob.session.expect(window, false);
  windowJob.session.receive(JSON.stringify(draft));
  expect(await result).toEqual(invalidFrame);
});

test("the refine input bounds the target, its messages and memories as a suggestion's, keeps the draft and instruction whole", () => {
  const input = refineInput(
    {
      target: "t".repeat(SUGGEST_TARGET_BYTES + 100),
      recent: Array.from({ length: 3 }, (_, index) => ({
        sender: "a participant",
        time: "2026-10-12T00:00:00.000Z",
        text: `message ${index}`,
      })),
      memories: ['<memory speaker="unknown" time="t">m</memory>'],
      draft: "",
      instruction: "say I'm running late",
    },
    { targetBytes: SUGGEST_TARGET_BYTES, recentBytes: SUGGEST_RECENT_BYTES },
  );
  expect(input.replyLanguage).toBe(REFINE_REPLY_LANGUAGE);
  expect(input.target).toBe("t".repeat(SUGGEST_TARGET_BYTES));
  expect(input.recentMessages).toEqual([
    '<message sender="a participant" time="2026-10-12T00:00:00.000Z">message 0</message>',
    '<message sender="a participant" time="2026-10-12T00:00:00.000Z">message 1</message>',
    '<message sender="a participant" time="2026-10-12T00:00:00.000Z">message 2</message>',
  ]);
  expect(input).toMatchObject({
    draft: "",
    instruction: "say I'm running late",
  });
});

test("a worst-case refinement fits the task's request bound, so the gateway never refuses one", async () => {
  // A control character escapes to 7 bytes after the input's and the body's JSON encodings,
  // a backslash doubles in the body; both are the worst case for their bound.
  const control = "\u0001";
  const memories: string[] = [];
  // The API fills the context by each element's single-encoded bytes (suggest/context.ts).
  let left = SUGGESTION_CONTEXT_BYTES;
  for (;;) {
    const memory = renderMemory({
      speaker: "a participant in another chat",
      time: "2026-10-12T00:00:00.000Z",
      text: "\\".repeat(200),
    });
    const bytes = Buffer.byteLength(JSON.stringify(memory), "utf8") + 1;
    if (bytes > left) break;
    left -= bytes;
    memories.push(memory);
  }
  const input = refineInput(
    {
      target: control.repeat(SUGGEST_TARGET_BYTES),
      recent: Array.from({ length: SUGGEST_CONTEXT_MESSAGES }, () => ({
        sender: "a participant",
        time: "2026-10-12T00:00:00.000Z",
        text: control.repeat(1000),
      })),
      memories,
      draft: control.repeat(MAX_REFINE_DRAFT_LENGTH),
      instruction: control.repeat(MAX_REFINE_INSTRUCTION_LENGTH),
    },
    { targetBytes: SUGGEST_TARGET_BYTES, recentBytes: SUGGEST_RECENT_BYTES },
  );
  const harness = createLlmHarness([
    () => json(textOutput({ text: "Revised." })),
  ]);
  const result = await harness.gateway.callStructured(
    "refine_suggestion",
    input,
    callOptions(),
  );
  expect(result.kind).toBe("ok");
  const bytes = (await harness.requests[0]!.clone().arrayBuffer()).byteLength;
  // Every part is at its bound: about 47 KiB.
  expect(bytes).toBeGreaterThan(46 * 1024);
  expect(bytes).toBeLessThanOrEqual(
    STRUCTURED_TASKS.refine_suggestion.maxRequestBytes,
  );
});
