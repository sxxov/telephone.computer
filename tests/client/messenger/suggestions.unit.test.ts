import { expect, test } from "bun:test";
import type { JobStreamState } from "@common/contracts/native/jobs";
import {
  readSuggestion,
  type SuggestionRead,
} from "../../../packages/client/messenger/src/features/suggestions/requests";
import {
  slotView,
  slotWait,
  sourcesText,
  type SlotView,
} from "../../../packages/client/messenger/src/features/suggestions/slot";
import { scriptedClient } from "./api.support";
import { option } from "./suggestion-options.support";

// Each state of a target's suggestion slot (P3-06, C104): what the API's read
// says and what the slot shows while the sync service streams a pending job.
// The inline card that draws a slot is tested in conversation-cards.unit.test.ts.

const GROUP = "group-a";
const CHAT_KEY = "c".repeat(64);
const target = {
  targetKey: "a".repeat(64),
  messageId: "message-7",
  sentAt: "2026-10-14T01:02:03.000Z",
  sequence: "42",
};

async function read(status: number, body: unknown) {
  const { client, sent } = scriptedClient(() =>
    Response.json(body, { status }),
  );
  const result = await readSuggestion(client, GROUP, CHAT_KEY, target);
  return { result, sent };
}

test("a suggestion read keeps each state the API answers, and a newer kind as unsupported", async () => {
  const ready = await read(200, {
    kind: "ready",
    options: [
      {
        text: "See you at 8!",
        sources: {
          total: 3,
          memories: [{ ownerId: "user-2", memoryId: "mem-1" }],
        },
      },
      { text: "Running late", sources: { total: 0, memories: [] } },
    ],
    generatedAt: "2026-10-14T01:05:00.000Z",
    coverage: { owners: 2, ownersSearched: 2, timedOut: 0, truncated: false },
  });
  expect(ready.result).toEqual({
    kind: "ready",
    options: [
      option("See you at 8!", [{ ownerId: "user-2", memoryId: "mem-1" }], 3),
      option("Running late"),
    ],
  });
  // The read names the caller's chat, the message's time and its local sequence.
  const url = new URL(ready.sent[0]!.url);
  expect(url.pathname).toBe(
    `/v2/groups/${GROUP}/suggestions/${target.targetKey}`,
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    chatKey: CHAT_KEY,
    sentAt: target.sentAt,
    sequence: "42",
  });
  expect((await read(202, { kind: "pending", jobId: "job-9" })).result).toEqual(
    { kind: "pending", jobId: "job-9" },
  );
  for (const [status, kind] of [
    [200, "not_replyable"],
    [200, "not_processed"],
    [403, "not_authorized"],
    [409, "unknown_chat"],
    [409, "device_registration_required"],
  ] as const)
    expect((await read(status, { kind })).result).toEqual({ kind });
  expect((await read(200, { kind: "regenerating", eta: 3 })).result).toEqual({
    kind: "unsupported",
  });
});

const streaming: JobStreamState = {
  state: "streaming",
  code: null,
  refined: null,
};

function view(
  read: r<SuggestionRead> | undefined,
  job?: r<JobStreamState>,
  rereading = false,
  overdue = false,
): SlotView {
  return slotView({ read, readFailed: false, job, rereading, overdue });
}

test("each suggestion state has its own slot view, and a failed job waits for the person", () => {
  expect(view(undefined)).toEqual({ kind: "loading" });
  expect(view({ kind: "ready", options: [option("Yes")] })).toEqual({
    kind: "options",
    options: [option("Yes")],
  });
  const pending: SuggestionRead = { kind: "pending", jobId: "job-1" };
  expect(view(pending)).toEqual({ kind: "generating" });
  expect(view(pending, streaming)).toEqual({ kind: "generating" });
  // The job ended: the options are read again, and a read that is still pending afterwards can be retried.
  const done = { ...streaming, state: "done" as const };
  expect(view(pending, done, true)).toEqual({ kind: "generating" });
  expect(view(pending, done, false)).toMatchObject({
    kind: "unavailable",
    retry: true,
  });
  expect(
    view(pending, { ...streaming, state: "failed", code: "invalid_window" }),
  ).toEqual({
    kind: "unavailable",
    text: "Suggestions could not be prepared. Try again",
    retry: true,
  });
  expect(
    view(pending, {
      ...streaming,
      state: "failed",
      code: "not_requesting_device",
    }),
  ).toMatchObject({ kind: "unavailable", retry: true });
  expect(view({ kind: "not_processed" })).toEqual({
    kind: "note",
    text: "This message has not been read yet.",
  });
  expect(view({ kind: "not_replyable" })).toEqual({
    kind: "note",
    text: "No reply needed.",
  });
  expect(view({ kind: "not_authorized" })).toMatchObject({
    kind: "unavailable",
    retry: false,
  });
  expect(view({ kind: "unknown_chat" })).toMatchObject({
    kind: "unavailable",
    retry: true,
  });
  expect(view({ kind: "unsupported" })).toEqual({ kind: "neutral" });
  expect(
    slotView({
      read: undefined,
      readFailed: true,
      job: undefined,
      rereading: false,
      overdue: false,
    }),
  ).toMatchObject({ kind: "unavailable", retry: true });
});

test("a read or a job that outlasts its budget says so and offers a retry; an answer in time is untouched", () => {
  const pending: SuggestionRead = { kind: "pending", jobId: "job-1" };
  // "Reading suggestions…" past its budget.
  expect(view(undefined, undefined, false, false)).toEqual({ kind: "loading" });
  expect(view(undefined, undefined, false, true)).toEqual({
    kind: "unavailable",
    text: "Suggestions could not be read yet. Try again",
    retry: true,
    stuck: "read",
  });
  // "Preparing suggestions…" past its budget, in each state that shows it.
  const prepared: SlotView = {
    kind: "unavailable",
    text: "Suggestions are taking longer than expected. Try again",
    retry: true,
    stuck: "prepare",
  };
  expect(view(pending, undefined, false, true)).toEqual(prepared);
  expect(view(pending, streaming, false, true)).toEqual(prepared);
  const done = { ...streaming, state: "done" as const };
  expect(view(pending, done, true, true)).toEqual(prepared);
  // A wait that already ended is not late, however long it took.
  expect(
    view({ kind: "ready", options: [option("Yes")] }, undefined, false, true),
  ).toEqual({ kind: "options", options: [option("Yes")] });
  expect(view({ kind: "not_processed" }, undefined, false, true)).toMatchObject(
    {
      kind: "note",
    },
  );
  expect(
    view(
      pending,
      { ...streaming, state: "failed", code: "stopped" },
      false,
      true,
    ),
  ).not.toHaveProperty("stuck");
});

test("only reading and preparing are waits with a budget", () => {
  expect(slotWait({ kind: "loading" })).toBe("read");
  expect(slotWait({ kind: "generating" })).toBe("prepare");
  for (const waiting of [
    { kind: "options", options: [option("Yes")] },
    { kind: "note", text: "No reply needed." },
    { kind: "unavailable", text: "x", retry: true },
    { kind: "neutral" },
  ] as const)
    expect(slotWait(waiting)).toBeNull();
});

test("the sources caption counts the memories a suggestion came from, and says nothing when there are none", () => {
  expect(sourcesText(0)).toBeNull();
  expect(sourcesText(1)).toBe("From 1 memory");
  expect(sourcesText(3)).toBe("From 3 memories");
});
