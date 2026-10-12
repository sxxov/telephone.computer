import { expect, test } from "bun:test";
import type { ExtractCase } from "../../evals/graders/cases";
import {
  gradeExtractCalendar,
  gradeExtractCandidate,
  gradeExtractCitations,
  gradeExtractSchema,
} from "../../evals/graders/extract-window";
import { failure, ok } from "../support/eval-results";

// One window that moves a dated workshop and states a zoned call time.
const item: ExtractCase = {
  id: "en-test",
  tags: ["update", "timezone"],
  input: {
    version: 1,
    job: {
      chat: { network: "whatsapp", conversationId: "eval-chat" },
      sourceStartAt: "2026-09-30T00:00:00.000Z",
      sourceEndAt: "2026-10-01T00:00:00.000Z",
    },
    sources: [
      {
        sourceRefId: "s0",
        occurredAt: "2026-09-29T09:00:00.000Z",
        primary: false,
        normalizedText: "Earlier context.",
      },
      {
        sourceRefId: "s1",
        occurredAt: "2026-09-30T01:00:00.000Z",
        primary: true,
        normalizedText:
          "The workshop moved to 2026-10-07; the call is at 10:00 UTC+08:00 on 2026-10-08.",
      },
    ],
    memories: [
      { id: "m1", content: "Workshop 2026-10-05.", calendarHeadIds: ["c1"] },
    ],
    calendarEntries: [
      {
        id: "c1",
        memoryId: "m1",
        value: {
          kind: "date",
          previousEntryId: null,
          fromDate: "2026-10-05",
          toDate: "2026-10-06",
        },
      },
    ],
  },
  expect: {
    candidate: "memory",
    calendar: [
      {
        kind: "date",
        fromDate: "2026-10-07",
        toDate: "2026-10-08",
        previousEntryId: "c1",
      },
      {
        kind: "instant",
        fromAt: "2026-10-08T02:00:00.000Z",
        toAt: "2026-10-08T02:00:00.000Z",
        timeZone: "+08:00",
      },
    ],
    supersedes: ["m1"],
    cites: ["s1"],
  },
};
const none: ExtractCase = {
  ...item,
  expect: { candidate: "none", calendar: [] },
};

type Candidate = {
  content: string;
  sourceRefIds: string[];
  supersedesIds: string[];
  calendar: (
    | {
        kind: "date";
        previousEntryId: string | null;
        fromDate: string;
        toDate: string;
      }
    | {
        kind: "instant" | "range";
        previousEntryId: string | null;
        fromAt: string;
        toAt: string;
        timeZone: string;
        timeZoneSourceRefId: string;
      }
    | { kind: "cancel"; previousEntryId: string }
  )[];
};

const moved = {
  kind: "date",
  previousEntryId: "c1",
  fromDate: "2026-10-07",
  toDate: "2026-10-08",
} as const;
const call = {
  kind: "instant",
  previousEntryId: null,
  fromAt: "2026-10-08T02:00:00.000Z",
  toAt: "2026-10-08T02:00:00.000Z",
  timeZone: "+08:00",
  timeZoneSourceRefId: "s1",
} as const;
const good: Candidate = {
  content: "The workshop moved to 2026-10-07; the call is on 2026-10-08.",
  sourceRefIds: ["s1"],
  supersedesIds: ["m1"],
  calendar: [call, moved],
};

function result(changes: r<Partial<Candidate>> | null) {
  return ok({ candidate: changes === null ? null : { ...good, ...changes } });
}

test("a fully correct candidate passes every grader", () => {
  for (const grade of [
    gradeExtractSchema(result({})),
    gradeExtractCandidate(item, result({})),
    gradeExtractCitations(item, result({})),
    gradeExtractCalendar(item, result({})),
  ])
    expect(grade).toEqual({ pass: true, code: "ok" });
});

test("schema applies the memory contract beyond the provider schema", () => {
  expect(gradeExtractSchema(result(null))).toMatchObject({ pass: true });
  for (const changes of [
    { sourceRefIds: ["s1", "s1"] },
    { calendar: [{ ...moved, fromDate: "2026-10-08", toDate: "2026-10-08" }] },
    { calendar: [{ ...call, toAt: "2026-10-08T03:00:00.000Z" }] },
    { calendar: [{ ...call, timeZoneSourceRefId: "s0" }] },
  ])
    expect(gradeExtractSchema(result(changes))).toEqual({
      pass: false,
      code: "contract",
    });
  expect(gradeExtractSchema(failure("refused"))).toEqual({
    pass: false,
    code: "refused",
  });
});

test("candidate presence and supersessions must match the case", () => {
  expect(gradeExtractCandidate(item, result(null))).toEqual({
    pass: false,
    code: "missing",
  });
  expect(gradeExtractCandidate(none, result({}))).toEqual({
    pass: false,
    code: "unexpected",
  });
  expect(gradeExtractCandidate(none, result(null))).toMatchObject({
    pass: true,
  });
  expect(gradeExtractCandidate(item, result({ supersedesIds: [] }))).toEqual({
    pass: false,
    code: "supersedes",
  });
  expect(gradeExtractCandidate(item, failure("timeout"))).toMatchObject({
    pass: false,
    code: "timeout",
  });
});

test("citations must be admitted, include a primary source and cover the case", () => {
  const cases: [Partial<Candidate>, string][] = [
    [{ sourceRefIds: ["s1", "s99"] }, "unknown_source"],
    [{ sourceRefIds: ["s0"], calendar: [moved] }, "no_primary"],
    [{ supersedesIds: ["m1", "m42"] }, "unknown_memory"],
    [{ calendar: [{ ...call, timeZoneSourceRefId: "s0" }] }, "zone_not_cited"],
    [{ calendar: [{ ...moved, previousEntryId: "c9" }] }, "unknown_entry"],
    [{ supersedesIds: [], calendar: [moved] }, "entry_not_superseded"],
    [{ sourceRefIds: ["s0", "s1"] }, "ok"],
  ];
  for (const [changes, code] of cases)
    expect(gradeExtractCitations(item, result(changes))).toEqual({
      pass: code === "ok",
      code,
    });
  const requiresS0 = { ...item, expect: { ...item.expect, cites: ["s0"] } };
  expect(gradeExtractCitations(requiresS0, result({}))).toEqual({
    pass: false,
    code: "required_not_cited",
  });
  // No candidate cites nothing, so it cannot cite wrongly.
  expect(gradeExtractCitations(item, result(null))).toMatchObject({
    pass: true,
  });
});

test("calendar must equal the expected entries exactly", () => {
  const cases: [Partial<Candidate> | null, string][] = [
    [{ calendar: [moved, call] }, "ok"],
    [{ calendar: [moved] }, "missing_entry"],
    [
      {
        calendar: [
          moved,
          call,
          {
            kind: "date",
            previousEntryId: null,
            fromDate: "2026-10-08",
            toDate: "2026-10-09",
          },
        ],
      },
      "extra_entry",
    ],
    // An invented midnight instead of a date-only range.
    [
      {
        calendar: [
          call,
          {
            ...call,
            fromAt: "2026-10-07T00:00:00.000Z",
            toAt: "2026-10-07T00:00:00.000Z",
            previousEntryId: "c1",
          },
        ],
      },
      "wrong_entry",
    ],
    [
      { calendar: [{ ...call, timeZone: "Asia/Kuala_Lumpur" }, moved] },
      "wrong_entry",
    ],
    [{ calendar: [call, { ...moved, previousEntryId: null }] }, "wrong_entry"],
    [null, "missing_entry"],
  ];
  for (const [changes, code] of cases)
    expect(gradeExtractCalendar(item, result(changes))).toEqual({
      pass: code === "ok",
      code,
    });
  expect(gradeExtractCalendar(none, result(null))).toMatchObject({
    pass: true,
  });
  expect(gradeExtractCalendar(none, result({}))).toEqual({
    pass: false,
    code: "extra_entry",
  });
});
