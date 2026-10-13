import {
  scopeOf,
  sourceRange,
  type ExtractWindowInput,
} from "@server/common/memory/extract";
import { renderMemory } from "@server/common/memory/render";
import {
  validateMemories,
  type ValidationScope,
} from "@server/common/memory/validate";
import { expect, test } from "bun:test";

const CHAT = "a".repeat(64);
const OTHER = "b".repeat(64);

// A window of three messages from Aisha, with two prior memories: m1 (two calendar entries)
// and m2, which Ben stated; Ben sent nothing in the window.
const input: ExtractWindowInput = {
  maxMemories: 8,
  participants: [
    { id: "p1", name: "Aisha", self: false },
    { id: "p2", name: "Ben", self: false },
  ],
  messages: ["01:00", "01:05", "01:10"].map((time, index) => ({
    id: `s${index + 1}`,
    sentAt: `2026-09-30T${time}:00.000Z`,
    sender: "p1",
    text: `Message ${index + 1}`,
  })),
  memories: [
    {
      id: "m1",
      memory: renderMemory({
        speaker: "p1",
        time: "2026-09-20T00:00:00.000Z",
        text: "The workshop is on 2026-10-05; the call is at 10:00 UTC+08:00 on 2026-10-08.",
      }),
      calendar: [
        {
          id: "c1",
          kind: "date",
          fromDate: "2026-10-05",
          toDate: "2026-10-06",
        },
        {
          id: "c2",
          kind: "instant",
          fromAt: "2026-10-08T02:00:00.000Z",
          toAt: "2026-10-08T02:00:00.000Z",
          timeZone: "+08:00",
        },
      ],
    },
    {
      id: "m2",
      memory: renderMemory({
        speaker: "p2",
        subject: "p2",
        time: "2026-09-20T00:00:00.000Z",
        text: "Ben prefers tea.",
      }),
      calendar: [],
    },
  ],
};
const range = sourceRange(input.messages.map((message) => message.sentAt));
const base = scopeOf(input, CHAT, range);
/** The window's scope plus messages it does not admit as evidence of this window. */
const scope: ValidationScope = {
  ...base,
  messages: new Map([
    ...base.messages,
    // A message of another chat, and one shown only as context (not primary).
    [
      "s8",
      {
        chatKey: OTHER,
        sentAt: "2026-09-30T01:01:00.000Z",
        sender: "p1",
        primary: true,
      },
    ],
    [
      "s9",
      {
        chatKey: CHAT,
        sentAt: "2026-09-29T09:00:00.000Z",
        sender: "p2",
        primary: false,
      },
    ],
  ]),
  memories: new Map([...base.memories, ["m9", OTHER]]),
};

function memory(fields: Record<string, unknown> = {}) {
  return {
    content: "Aisha booked the court.",
    sourceRefIds: ["s1"],
    speakerRef: "p1",
    subjectRef: null,
    supersedesIds: [],
    calendar: [],
    ...fields,
  };
}
const moved = {
  kind: "date",
  previousEntryId: "c1",
  fromDate: "2026-10-07",
  toDate: "2026-10-08",
};
const call = {
  kind: "instant",
  previousEntryId: null,
  fromAt: "2026-10-09T02:00:00.000Z",
  toAt: "2026-10-09T02:00:00.000Z",
  timeZone: "+08:00",
  timeZoneSourceRefId: "s2",
};

test("each memory is judged alone: valid memories stand beside the dropped ones, which are counted", () => {
  const checked = validateMemories(
    [
      memory(),
      memory({ sourceRefIds: ["s1", "s99"] }),
      memory({ sourceRefIds: ["s8"] }),
      memory({ supersedesIds: ["m42"] }),
      memory({ calendar: [moved] }),
      memory({
        content: "Aisha moved the workshop.",
        supersedesIds: ["m1"],
        calendar: [moved],
      }),
    ],
    scope,
    new Set(),
  );
  expect(checked.accepted.map((item) => item.content)).toEqual([
    "Aisha booked the court.",
    "Aisha moved the workshop.",
  ]);
  expect(checked.rejected).toEqual({
    citation_not_admitted: 2,
    invalid_supersession: 1,
    calendar_not_admitted: 1,
  });
});

test("citations are shown messages of the job's chat, with a primary one inside the window; the memory spans its primary citations", () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ sourceRefIds: ["s99"] }, "citation_not_admitted"],
    // Another chat's message, even beside a valid one.
    [{ sourceRefIds: ["s1", "s8"] }, "citation_not_admitted"],
    // Context alone dates nothing.
    [{ sourceRefIds: ["s9"] }, "no_primary_citation"],
  ];
  for (const [fields, reason] of cases)
    expect(
      validateMemories([memory(fields)], scope, new Set()).rejected,
    ).toEqual({
      [reason]: 1,
    });
  // A primary message outside the window's range is not this window's evidence.
  const narrow = {
    ...scope,
    range: { startAt: range.startAt, endAt: "2026-09-30T01:05:00.000Z" },
  };
  expect(
    validateMemories([memory({ sourceRefIds: ["s3"] })], narrow, new Set())
      .rejected,
  ).toEqual({ citation_not_admitted: 1 });
  const [accepted] = validateMemories(
    [memory({ sourceRefIds: ["s3", "s9", "s1"] })],
    scope,
    new Set(),
  ).accepted;
  expect([accepted?.sourceStartAt, accepted?.sourceEndAt]).toEqual([
    "2026-09-30T01:00:00.000Z",
    "2026-09-30T01:10:00.001Z",
  ]);
});

test("supersessions name only the given prior memories of the job's chat", () => {
  const checked = validateMemories(
    [
      memory({ supersedesIds: ["m2"] }),
      memory({ supersedesIds: ["m1", "m2"] }),
      memory({ supersedesIds: ["m3"] }),
      memory({ supersedesIds: ["m9"] }),
    ],
    scope,
    new Set(),
  );
  expect(checked.accepted).toHaveLength(2);
  expect(checked.rejected).toEqual({ invalid_supersession: 2 });
});

test("calendar entries cite their zone, and replace only current entries of superseded memories, once per window", () => {
  const superseding = { supersedesIds: ["m1"], sourceRefIds: ["s1", "s2"] };
  const claimed = new Set<string>();
  const first = validateMemories(
    [
      // A timed entry citing its zone, beside a move of c1: kept.
      memory({ ...superseding, calendar: [moved, call] }),
      // c1 is already replaced by the first memory.
      memory({
        ...superseding,
        calendar: [{ ...moved, fromDate: "2026-10-09", toDate: "2026-10-10" }],
      }),
      // c9 is no current entry of the context.
      memory({
        ...superseding,
        calendar: [{ ...moved, previousEntryId: "c9" }],
      }),
      // A cancellation of c2 without superseding m1.
      memory({ calendar: [{ kind: "cancel", previousEntryId: "c2" }] }),
    ],
    scope,
    claimed,
  );
  expect(first.accepted).toHaveLength(1);
  expect(first.rejected).toEqual({ calendar_not_admitted: 3 });
  expect([...claimed]).toEqual(["c1"]);
  // A later call of the same window shares the claims: c1 stays taken, c2 can be cancelled.
  const second = validateMemories(
    [
      memory({ ...superseding, calendar: [moved] }),
      memory({
        ...superseding,
        calendar: [{ kind: "cancel", previousEntryId: "c2" }],
      }),
    ],
    scope,
    claimed,
  );
  expect(second.accepted).toHaveLength(1);
  expect(second.rejected).toEqual({ calendar_not_admitted: 1 });
});

test("memories that break the memory contract are dropped as invalid_shape", () => {
  const shapes = [
    memory({ content: "   " }),
    memory({ sourceRefIds: [] }),
    memory({ sourceRefIds: ["s1", "s1"] }),
    memory({ supersedesIds: ["m1", "m1"] }),
    memory({
      calendar: [{ ...moved, previousEntryId: null, toDate: "2026-10-07" }],
    }),
    memory({ calendar: [{ ...call, toAt: "2026-10-09T01:00:00.000Z" }] }),
    // Abbreviations do not name a zone (C87).
    memory({ sourceRefIds: ["s2"], calendar: [{ ...call, timeZone: "MYT" }] }),
    // A timed entry must cite the message that states its zone.
    memory({ calendar: [call] }),
    // Every memory names its speaker, and its subject or null.
    { ...memory(), speakerRef: undefined },
    memory({ speakerRef: 1 }),
    memory({ subjectRef: undefined }),
    { content: "Missing fields." },
    "not a memory",
  ];
  const checked = validateMemories(shapes, scope, new Set());
  expect(checked).toEqual({
    accepted: [],
    rejected: { invalid_shape: shapes.length },
  });
});

test("valid memories past the call's limit are dropped as over_limit; invalid ones do not use it up", () => {
  const limited = { ...scope, maxMemories: 2 };
  const checked = validateMemories(
    [
      memory({ sourceRefIds: ["s99"] }),
      memory(),
      memory({ sourceRefIds: ["s2"] }),
      memory({ sourceRefIds: ["s3"] }),
    ],
    limited,
    new Set(),
  );
  expect(checked.accepted.map((item) => item.sourceRefIds)).toEqual([
    ["s1"],
    ["s2"],
  ]);
  expect(checked.rejected).toEqual({
    citation_not_admitted: 1,
    over_limit: 1,
  });
});

test("a memory's speaker is a listed participant who sent one of its cited messages; its subject is a listed participant or none", () => {
  const checked = validateMemories(
    [
      memory(),
      memory({ subjectRef: "p2", content: "Aisha will drive Ben." }),
      // Ben is listed but sent none of the cited messages: Aisha's report is hers.
      memory({ speakerRef: "p2", content: "Ben said the court is booked." }),
      // Refs the call never listed.
      memory({ speakerRef: "p9" }),
      memory({ subjectRef: "p9" }),
      // A cited context message Ben sent makes him a speaker the evidence supports.
      memory({ speakerRef: "p2", sourceRefIds: ["s1", "s9"] }),
    ],
    scope,
    new Set(),
  );
  expect(
    checked.accepted.map((item) => [item.speakerRef, item.subjectRef]),
  ).toEqual([
    ["p1", null],
    ["p1", "p2"],
    ["p2", null],
  ]);
  expect(checked.rejected).toEqual({ attribution_not_admitted: 3 });
  // A call that lists only Aisha admits no ref to Ben.
  const alone = { ...scope, participants: new Set(["p1"]) };
  expect(
    validateMemories([memory({ subjectRef: "p2" })], alone, new Set()).rejected,
  ).toEqual({ attribution_not_admitted: 1 });
});
