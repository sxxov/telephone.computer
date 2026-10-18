import { expect, test } from "bun:test";
import type { RefineSuggestion } from "@common/contracts/http/refine";
import type {
  JobStreamState,
  ReadJobStreamRequest,
  StreamJobRequest,
} from "@common/contracts/native/jobs";
import { DraftStore } from "../../../packages/client/messenger/src/data/drafts";
import {
  Refinements,
  type RefinementInput,
} from "../../../packages/client/messenger/src/features/suggestions/refinements";
import type { RefineAnswer } from "../../../packages/client/messenger/src/features/suggestions/requests";
import { fakeTimers } from "./timers.support";

/** The pause the app waits for (limits.ts ASK_PAUSE_MS). */
const PAUSE = 600;

// The reply sheet's Ask field on the device (C137, on P3-07's refine
// request): one content-free request once the person pauses typing, the draft
// and what they typed streamed by the sync service, the answer held as a
// suggestion (never filling the composer), and a newer ask cancelling the one
// before. The clock is a fake one the test moves by hand.

const chat = {
  network: "whatsapp" as const,
  accountId: "account-a",
  conversationId: "chat-a",
};
const connection = {
  network: "whatsapp" as const,
  connectionId: "c".repeat(48),
  generation: "g".repeat(48),
};
const input: RefinementInput = {
  owner: "owner-a",
  chat,
  connection,
  chatKey: "k".repeat(64),
  target: {
    targetKey: "a".repeat(64),
    messageId: "message-7",
    sentAt: "2026-10-14T01:02:03.000Z",
    sequence: "42",
  },
  instruction: "warmer",
};
const streaming: JobStreamState = {
  state: "streaming",
  code: null,
  refined: null,
};

/** The Ask engine over a draft store, a fake clock, and scripted API and sync service answers. */
function asker(answer: RefineAnswer = { kind: "enqueued", jobId: "job-1" }) {
  const drafts = new DraftStore();
  const timers = fakeTimers();
  const calls: {
    requests: RefineSuggestion[];
    signals: AbortSignal[];
    streams: r<StreamJobRequest>[];
    reads: ReadJobStreamRequest[];
  } = { requests: [], signals: [], streams: [], reads: [] };
  const job: { state: JobStreamState } = { state: streaming };
  // Each request waits until the test answers it, so one can be overtaken by a newer ask.
  const pending: ((value: r<RefineAnswer>) => void)[] = [];
  const refinements = new Refinements(
    drafts,
    {
      request: (body: r<RefineSuggestion>, signal: AbortSignal) => {
        calls.requests.push({ ...body });
        calls.signals.push(signal);
        return new Promise<RefineAnswer>((resolve) =>
          pending.push((value: r<RefineAnswer>) => resolve({ ...value })),
        );
      },
      stream: async (request: r<StreamJobRequest>) => {
        calls.streams.push(request);
        return streaming;
      },
      read: async (request: r<ReadJobStreamRequest>) => {
        calls.reads.push({ ...request });
        return job.state;
      },
      onError: (error: unknown) => {
        throw error;
      },
    },
    timers,
    PAUSE,
  );
  drafts.selectGroup("owner-a", chat, "group-a");
  drafts.setText("owner-a", chat, "ok i come at 8");
  const state = () => refinements.state("owner-a", chat);
  const text = () => drafts.read("owner-a", chat).text;
  /** Answers the oldest request still waiting, and lets its promise settle. */
  const respond = async (value: r<RefineAnswer> = answer) => {
    pending.shift()?.(value);
    await Bun.sleep(0);
  };
  return { drafts, refinements, calls, job, state, text, timers, respond };
}

function refined(draftRevision: number, value: string): JobStreamState {
  return { state: "done", code: null, refined: { draftRevision, text: value } };
}

test("an ask goes out once the person pauses for 600 ms, without the draft, and its answer is held as a suggestion, never put in the composer", async () => {
  const run = asker();
  const revision = run.drafts.read("owner-a", chat).revision;
  run.refinements.ask(input);
  expect(run.state()).toEqual({
    answer: null,
    status: "waiting",
    reason: null,
  });
  run.timers.advance(PAUSE - 1);
  expect(run.calls.requests).toEqual([]);
  run.timers.advance(1);
  expect(run.state().status).toBe("asking");
  // The API hears no draft text or instruction; the sync service streams both.
  expect(run.calls.requests).toEqual([
    {
      groupId: "group-a",
      chatKey: input.chatKey,
      targetKey: input.target.targetKey,
      draftRevision: revision,
    },
  ]);
  await run.respond();
  expect(run.calls.streams).toEqual([
    {
      ...connection,
      jobId: "job-1",
      kind: "refine",
      accountId: chat.accountId,
      conversationId: chat.conversationId,
      targetMessageId: "message-7",
      draft: {
        draftRevision: revision,
        text: "ok i come at 8",
        instruction: "warmer",
      },
    },
  ]);
  // A hint before the job ends changes nothing.
  await run.refinements.check();
  expect(run.state().status).toBe("asking");
  run.job.state = refined(revision, "Yes! I'll be there at 8.");
  await Promise.all([run.refinements.check(), run.refinements.check()]);
  expect(run.state()).toEqual({
    answer: "Yes! I'll be there at 8.",
    status: "idle",
    reason: null,
  });
  // The composer is untouched and nothing was sent: the answer is a suggestion to pick.
  expect(run.text()).toBe("ok i come at 8");
  expect(run.drafts.read("owner-a", chat).send).toBeUndefined();
});

test("each keystroke restarts the pause, so typing sends one ask, for the last text", async () => {
  const run = asker();
  for (const typed of ["s", "sa", "say", "say la", "say late"]) {
    run.refinements.ask({ ...input, instruction: typed });
    run.timers.advance(PAUSE / 2);
  }
  expect(run.calls.requests).toHaveLength(0);
  run.timers.advance(PAUSE);
  expect(run.calls.requests).toHaveLength(1);
  await run.respond();
  expect(run.calls.streams.map((stream) => stream.draft?.instruction)).toEqual([
    "say late",
  ]);
  expect(run.timers.pending()).toBe(0);
});

test("a newer ask cancels the one before: its request is aborted, its answer dropped, and only one is ever waited on", async () => {
  const run = asker();
  const revision = run.drafts.read("owner-a", chat).revision;
  run.refinements.ask({ ...input, instruction: "shorter" });
  run.timers.advance(PAUSE);
  expect(run.calls.signals[0]?.aborted).toBe(false);
  // The person types again while the first is out: the first is aborted as the next pause starts.
  run.refinements.ask({ ...input, instruction: "shorter and warmer" });
  expect(run.calls.signals[0]?.aborted).toBe(true);
  run.timers.advance(PAUSE);
  expect(run.calls.requests).toHaveLength(2);
  // The aborted request answering late starts no stream; the newer one streams.
  await run.respond({ kind: "enqueued", jobId: "job-old" });
  expect(run.calls.streams).toEqual([]);
  await run.respond({ kind: "enqueued", jobId: "job-new" });
  expect(run.calls.streams.map((stream) => stream.jobId)).toEqual(["job-new"]);
  run.job.state = refined(revision, "Short and warm");
  await run.refinements.check();
  expect(run.calls.reads.map((read) => read.jobId)).toEqual(["job-new"]);
  expect(run.state().answer).toBe("Short and warm");
});

test("an answer stays on screen while a newer ask is out, and an emptied field drops it and cancels what is out", async () => {
  const run = asker();
  const revision = run.drafts.read("owner-a", chat).revision;
  run.refinements.now(input);
  await run.respond();
  run.job.state = refined(revision, "First answer");
  await run.refinements.check();
  run.refinements.ask({ ...input, instruction: "warmer still" });
  expect(run.state()).toEqual({
    answer: "First answer",
    status: "waiting",
    reason: null,
  });
  run.timers.advance(PAUSE);
  expect(run.state()).toMatchObject({
    answer: "First answer",
    status: "asking",
  });
  run.refinements.ask({ ...input, instruction: "  " });
  expect(run.state()).toEqual({ answer: null, status: "idle", reason: null });
  expect(run.calls.signals.at(-1)?.aborted).toBe(true);
  expect(run.timers.pending()).toBe(0);
});

test("the return key asks at once, and clearing ends everything for the draft", async () => {
  const run = asker();
  run.refinements.ask(input);
  run.refinements.now(input);
  expect(run.calls.requests).toHaveLength(1);
  // The pause the keystroke started was dropped: no second ask follows it.
  run.timers.advance(PAUSE * 2);
  expect(run.calls.requests).toHaveLength(1);
  run.refinements.clear("owner-a", chat);
  expect(run.calls.signals[0]?.aborted).toBe(true);
  expect(run.state()).toEqual({ answer: null, status: "idle", reason: null });
  await run.respond();
  expect(run.calls.streams).toEqual([]);
});

test("an ask says why it cannot be answered, and a failed job keeps the last answer", async () => {
  const refused = asker({ kind: "not_authorized" });
  refused.refinements.now(input);
  await refused.respond();
  expect(refused.state()).toEqual({
    answer: null,
    status: "failed",
    reason: "This chat is not shared with this Space.",
  });
  expect(refused.calls.streams).toEqual([]);

  const outside = asker();
  outside.drafts.selectGroup("owner-a", chat, null);
  outside.refinements.now(input);
  expect(outside.state()).toEqual({
    answer: null,
    status: "failed",
    reason: "Open this chat in a Space to ask.",
  });
  expect(outside.calls.requests).toEqual([]);

  const long = asker();
  long.drafts.setText("owner-a", chat, "x".repeat(4_001));
  long.refinements.now(input);
  expect(long.state().reason).toBe("This draft is too long to ask about.");
  expect(long.calls.requests).toEqual([]);

  const failed = asker();
  failed.refinements.now(input);
  await failed.respond();
  failed.job.state = { state: "failed", code: "invalid_output", refined: null };
  await failed.refinements.check();
  expect(failed.state()).toEqual({
    answer: null,
    status: "failed",
    reason: "No answer came. Try again",
  });
  expect(failed.text()).toBe("ok i come at 8");

  // An answer for another draft revision is not this ask's.
  const stale = asker();
  const revision = stale.drafts.read("owner-a", chat).revision;
  stale.refinements.now(input);
  await stale.respond();
  stale.job.state = refined(revision - 1, "For an older draft");
  await stale.refinements.check();
  expect(stale.state()).toMatchObject({ answer: null, status: "failed" });
});
