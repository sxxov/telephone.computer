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

// The magic wand on the device (P3-07, U06): a content-free request, the draft
// streamed by the sync service, and a revision that fills the composer only
// while the draft is still the revision it was asked for.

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

/** A wand over a draft store and scripted API and sync service answers. */
function wand(answer: RefineAnswer = { kind: "enqueued", jobId: "job-1" }) {
  const drafts = new DraftStore();
  const calls: {
    requests: RefineSuggestion[];
    streams: r<StreamJobRequest>[];
    reads: ReadJobStreamRequest[];
  } = { requests: [], streams: [], reads: [] };
  const job: { state: JobStreamState } = { state: streaming };
  const refinements = new Refinements(drafts, {
    request: async (body: r<RefineSuggestion>) => {
      calls.requests.push({ ...body });
      return answer;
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
  });
  drafts.selectGroup("owner-a", chat, "group-a");
  drafts.setText("owner-a", chat, "ok i come at 8");
  const state = () => refinements.state("owner-a", chat);
  const text = () => drafts.read("owner-a", chat).text;
  return { drafts, refinements, calls, job, state, text };
}

function refined(draftRevision: number, value: string): JobStreamState {
  return { state: "done", code: null, refined: { draftRevision, text: value } };
}

test("the wand asks without the draft, streams it to the job, and fills the composer with the revision", async () => {
  const run = wand();
  const revision = run.drafts.read("owner-a", chat).revision;
  await run.refinements.start(input);
  expect(run.state()).toEqual({ kind: "running" });
  // The API hears no draft text or instruction; the sync service streams both.
  expect(run.calls.requests).toEqual([
    {
      groupId: "group-a",
      chatKey: input.chatKey,
      targetKey: input.target.targetKey,
      draftRevision: revision,
    },
  ]);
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
  expect(run.state()).toEqual({ kind: "running" });
  run.job.state = refined(revision, "Yes! I'll be there at 8.");
  await Promise.all([run.refinements.check(), run.refinements.check()]);
  expect(run.state()).toEqual({ kind: "filled" });
  expect(run.text()).toBe("Yes! I'll be there at 8.");
  // Sending stays explicit: nothing was sent, and the ended refinement clears.
  expect(run.drafts.read("owner-a", chat).send).toBeUndefined();
  run.refinements.dismiss("owner-a", chat);
  expect(run.state()).toEqual({ kind: "idle" });
});

test("a stale refinement is discarded: newer typing and another draft revision are never overwritten", async () => {
  const typed = wand();
  const revision = typed.drafts.read("owner-a", chat).revision;
  await typed.refinements.start(input);
  typed.drafts.setText("owner-a", chat, "ok i come at 8, cake too");
  typed.job.state = refined(revision, "Outdated revision");
  await typed.refinements.check();
  expect(typed.state()).toEqual({ kind: "stale" });
  expect(typed.text()).toBe("ok i come at 8, cake too");

  const other = wand();
  const asked = other.drafts.read("owner-a", chat).revision;
  await other.refinements.start(input);
  other.job.state = refined(asked - 1, "For an older draft");
  await other.refinements.check();
  expect(other.state()).toEqual({ kind: "stale" });
  expect(other.text()).toBe("ok i come at 8");

  // Switching group views binds the draft to another group: the answer is late.
  const moved = wand();
  const before = moved.drafts.read("owner-a", chat).revision;
  await moved.refinements.start(input);
  moved.drafts.selectGroup("owner-a", chat, "group-b");
  moved.job.state = refined(before, "From the old group");
  await moved.refinements.check();
  expect(moved.state()).toEqual({ kind: "stale" });
  expect(moved.text()).toBe("ok i come at 8");
});

test("the wand says why it cannot refine, and a failed job keeps the draft", async () => {
  const refused = wand({ kind: "not_authorized" });
  await refused.refinements.start(input);
  expect(refused.state()).toEqual({
    kind: "failed",
    reason: "This chat is not shared with this group.",
  });
  expect(refused.calls.streams).toEqual([]);

  const outside = wand();
  outside.drafts.selectGroup("owner-a", chat, null);
  await outside.refinements.start(input);
  expect(outside.state()).toMatchObject({ kind: "failed" });
  expect(outside.calls.requests).toEqual([]);

  const empty = wand();
  empty.drafts.setText("owner-a", chat, " ");
  await empty.refinements.start({ ...input, instruction: "" });
  expect(empty.state()).toEqual({
    kind: "failed",
    reason: "Write a draft or say what to write.",
  });

  const long = wand();
  long.drafts.setText("owner-a", chat, "x".repeat(4_001));
  await long.refinements.start(input);
  expect(long.state()).toEqual({
    kind: "failed",
    reason: "This draft is too long to refine.",
  });
  expect(long.calls.requests).toEqual([]);

  const failed = wand();
  await failed.refinements.start(input);
  failed.job.state = { state: "failed", code: "invalid_output", refined: null };
  await failed.refinements.check();
  expect(failed.state()).toEqual({
    kind: "failed",
    reason: "The draft could not be refined. Try again",
  });
  expect(failed.text()).toBe("ok i come at 8");
});
