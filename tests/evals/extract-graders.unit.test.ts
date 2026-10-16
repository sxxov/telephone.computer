import { renderMemory } from "@server/common/memory/render";
import { expect, test } from "bun:test";
import type { ExtractCase } from "../../evals/graders/cases";
import {
  gradeExtractCalendar,
  gradeExtractCandidate,
  gradeExtractCitations,
  gradeExtractCreated,
  gradeExtractRemember,
  gradeExtractSchema,
} from "../../evals/graders/extract-window";
import { failure, ok } from "../support/eval-results";

// One window that moves a dated workshop, states a zoned call time and one plain fact.
const item: ExtractCase = {
  id: "en-test",
  tags: ["update", "timezone"],
  input: {
    maxMemories: 32,
    participants: [
      { id: "p1", name: "Aisha", self: false },
      { id: "p2", name: "Ben", self: true },
    ],
    messages: [
      {
        id: "s1",
        sentAt: "2026-09-30T01:00:00.000Z",
        sender: "p1",
        text: "The workshop moved to 2026-10-07; the call is at 10:00 UTC+08:00 on 2026-10-08.",
      },
      {
        id: "s2",
        sentAt: "2026-09-30T01:05:00.000Z",
        sender: "p2",
        text: "I'll bring the projector.",
      },
    ],
    memories: [
      {
        id: "m1",
        memory: renderMemory({
          speaker: "p1",
          time: "2026-09-20T00:00:00.000Z",
          text: "Workshop 2026-10-05.",
        }),
        calendar: [
          {
            id: "c1",
            kind: "date",
            fromDate: "2026-10-05",
            toDate: "2026-10-06",
          },
        ],
      },
    ],
  },
  expect: {
    memories: "some",
    minMemories: 2,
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
    cites: ["s1", "s2"],
    speakers: [
      { source: "s1", speaker: "p1" },
      { source: "s2", speaker: "p2" },
    ],
  },
};
const none: ExtractCase = {
  ...item,
  expect: { memories: "none", calendar: [] },
};

type Memory = {
  content: string;
  sourceRefIds: string[];
  speakerRef: string;
  subjectRef: string | null;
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
const workshop: Memory = {
  content: "The workshop moved to 2026-10-07; the call is on 2026-10-08.",
  sourceRefIds: ["s1"],
  speakerRef: "p1",
  subjectRef: null,
  supersedesIds: ["m1"],
  calendar: [call, moved],
};
const projector: Memory = {
  content: "Ben will bring the projector.",
  sourceRefIds: ["s2"],
  speakerRef: "p2",
  subjectRef: "p2",
  supersedesIds: [],
  calendar: [],
};

/** The model's memories: the workshop memory changed by `changes`, then the projector one. */
function result(changes: r<Partial<Memory>> | null, extra = [projector]) {
  return ok({
    memories: changes === null ? [] : [{ ...workshop, ...changes }, ...extra],
  });
}

test("fully correct memories pass every grader", () => {
  for (const grade of [
    gradeExtractSchema(result({})),
    gradeExtractCandidate(item, result({})),
    gradeExtractCitations(item, result({})),
    gradeExtractCalendar(item, result({})),
  ])
    expect(grade).toEqual({ pass: true, code: "ok" });
});

test("schema applies the memory contract to every memory, beyond the provider schema", () => {
  expect(gradeExtractSchema(result(null))).toMatchObject({ pass: true });
  for (const changes of [
    { sourceRefIds: ["s1", "s1"] },
    { calendar: [{ ...moved, fromDate: "2026-10-08", toDate: "2026-10-08" }] },
    { calendar: [{ ...call, toAt: "2026-10-08T03:00:00.000Z" }] },
    { calendar: [{ ...call, timeZoneSourceRefId: "s2" }] },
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

test("memories appear exactly when expected, at least the expected count, superseding the expected ones", () => {
  expect(gradeExtractCandidate(item, result(null))).toEqual({
    pass: false,
    code: "missing",
  });
  expect(gradeExtractCandidate(item, result({}, []))).toEqual({
    pass: false,
    code: "too_few",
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
  // The supersession may come from any memory of the window.
  expect(
    gradeExtractCandidate(
      item,
      result({ supersedesIds: [] }, [{ ...projector, supersedesIds: ["m1"] }]),
    ),
  ).toMatchObject({ pass: true });
  expect(gradeExtractCandidate(item, failure("timeout"))).toMatchObject({
    pass: false,
    code: "timeout",
  });
});

test("every memory citing an attributed source names that source's speaker", () => {
  // Aisha's message also cited by Ben's memory: Ben's words are not Aisha's.
  expect(
    gradeExtractCandidate(
      item,
      result({}, [{ ...projector, sourceRefIds: ["s2", "s1"] }]),
    ),
  ).toEqual({ pass: false, code: "speaker" });
  expect(
    gradeExtractCandidate(
      item,
      result({ speakerRef: "p2", sourceRefIds: ["s1", "s2"] }),
    ),
  ).toEqual({ pass: false, code: "speaker" });
  // A subject is not graded against a speaker expectation.
  expect(
    gradeExtractCandidate(item, result({ subjectRef: "p2" })),
  ).toMatchObject({ pass: true });
});

test("citations pass the worker's validation and cover the case", () => {
  const cases: [Partial<Memory>, string][] = [
    [{ sourceRefIds: ["s1", "s99"] }, "citation_not_admitted"],
    [{ supersedesIds: ["m1", "m42"] }, "invalid_supersession"],
    [
      {
        sourceRefIds: ["s1", "s2"],
        calendar: [{ ...moved, previousEntryId: "c9" }],
      },
      "calendar_not_admitted",
    ],
    [{ supersedesIds: [], calendar: [call, moved] }, "calendar_not_admitted"],
    [{ calendar: [{ ...call, timeZoneSourceRefId: "s2" }] }, "invalid_shape"],
    // Ben sent none of the cited messages; p9 is no participant.
    [{ speakerRef: "p2" }, "attribution_not_admitted"],
    [{ subjectRef: "p9" }, "attribution_not_admitted"],
    [{ sourceRefIds: ["s1", "s2"] }, "ok"],
  ];
  for (const [changes, code] of cases)
    expect([changes, gradeExtractCitations(item, result(changes))]).toEqual([
      changes,
      { pass: code === "ok", code },
    ]);
  // Two memories may not both replace the same calendar entry.
  expect(
    gradeExtractCitations(
      item,
      result({}, [{ ...projector, supersedesIds: ["m1"], calendar: [moved] }]),
    ),
  ).toEqual({ pass: false, code: "calendar_not_admitted" });
  expect(gradeExtractCitations(item, result({}, []))).toEqual({
    pass: false,
    code: "required_not_cited",
  });
  // No memories cite nothing, so they cannot cite wrongly.
  expect(gradeExtractCitations(item, result(null))).toMatchObject({
    pass: true,
  });
});

test("all memories' calendar entries together equal the expected entries exactly", () => {
  const cases: [Partial<Memory> | null, readonly Memory[], string][] = [
    [{ calendar: [moved, call] }, [projector], "ok"],
    // Spread over two memories, the window's calendar is the same.
    [{ calendar: [moved] }, [{ ...projector, calendar: [call] }], "ok"],
    [{ calendar: [moved] }, [projector], "missing_entry"],
    // The same entry in two memories is one entry too many.
    [{}, [{ ...projector, calendar: [call] }], "extra_entry"],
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
      [projector],
      "wrong_entry",
    ],
    [
      { calendar: [{ ...call, timeZone: "Asia/Kuala_Lumpur" }, moved] },
      [projector],
      "wrong_entry",
    ],
    [
      { calendar: [call, { ...moved, previousEntryId: null }] },
      [projector],
      "wrong_entry",
    ],
    [null, [], "missing_entry"],
  ];
  for (const [changes, extra, code] of cases)
    expect(gradeExtractCalendar(item, result(changes, [...extra]))).toEqual({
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

// A remember request (P3-18): the user asked for s2, a message among others.
const asked: ExtractCase = {
  id: "en-test-remember",
  tags: ["remember", "allergy_health"],
  input: { ...item.input, memories: [], remember: "s2" },
  expect: { memories: "some", calendar: [], cites: ["s2"] },
};
const memoryAbout = (...sources: readonly string[]): Memory => ({
  content: "Ben brings the projector.",
  sourceRefIds: [...sources],
  speakerRef: "p2",
  subjectRef: null,
  supersedesIds: [],
  calendar: [],
});

test("a remember case passes only when every memory cites the hinted message, and small talk passes with none", () => {
  expect(gradeExtractRemember(item, ok({ memories: [] }))).toBeUndefined();
  expect(
    gradeExtractRemember(asked, ok({ memories: [memoryAbout("s2")] })),
  ).toEqual({
    pass: true,
    code: "ok",
  });
  expect(
    gradeExtractRemember(asked, ok({ memories: [memoryAbout("s2", "s1")] })),
  ).toEqual({ pass: true, code: "ok" });
  expect(gradeExtractRemember(asked, ok({ memories: [] }))).toEqual({
    pass: false,
    code: "missing",
  });
  // A memory about the context only, or one more that ignores the hint, misses the request.
  expect(
    gradeExtractRemember(asked, ok({ memories: [memoryAbout("s1")] })),
  ).toEqual({ pass: false, code: "hint_not_cited" });
  expect(
    gradeExtractRemember(
      asked,
      ok({ memories: [memoryAbout("s2"), memoryAbout("s1")] }),
    ),
  ).toEqual({ pass: false, code: "hint_not_cited" });
  expect(
    gradeExtractRemember(
      { ...asked, expect: { ...asked.expect, minMemories: 2 } },
      ok({ memories: [memoryAbout("s2")] }),
    ),
  ).toEqual({ pass: false, code: "too_few" });
  const smallTalk: ExtractCase = {
    ...asked,
    tags: ["remember", "small_talk"],
    expect: { memories: "none", calendar: [] },
  };
  expect(gradeExtractRemember(smallTalk, ok({ memories: [] }))).toEqual({
    pass: true,
    code: "ok",
  });
  expect(
    gradeExtractRemember(smallTalk, ok({ memories: [memoryAbout("s2")] })),
  ).toEqual({ pass: false, code: "unexpected" });
  expect(gradeExtractRemember(asked, failure("timeout"))).toEqual({
    pass: false,
    code: "timeout",
  });
});

test("memories are created for each kind of useful message, asked for or not, and other cases do not apply", () => {
  expect(gradeExtractCreated(item, ok({ memories: [] }))).toBeUndefined();
  const kind: ExtractCase = {
    ...asked,
    input: { ...asked.input, remember: undefined } as never,
    expect: { memories: "some", calendar: [], cites: ["s1"] },
  };
  expect(
    gradeExtractCreated(kind, ok({ memories: [memoryAbout("s1")] })),
  ).toEqual({ pass: true, code: "ok" });
  expect(gradeExtractCreated(kind, ok({ memories: [] }))).toEqual({
    pass: false,
    code: "missing",
  });
  expect(
    gradeExtractCreated(kind, ok({ memories: [memoryAbout("s2")] })),
  ).toEqual({ pass: false, code: "required_not_cited" });
  // Small talk is not a kind of useful message.
  expect(
    gradeExtractCreated(
      {
        ...kind,
        tags: ["small_talk"],
        expect: { memories: "none", calendar: [] },
      },
      ok({ memories: [] }),
    ),
  ).toBeUndefined();
});
