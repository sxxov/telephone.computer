import { expect, test } from "bun:test";

import {
  assertLocalContextResult,
  LocalContextFound,
  LocalContextSearchCursor,
  LocalOwnerContextQuery,
  LocalOwnerContextResult,
  type LocalContextFound as LocalContextFoundValue,
  type LocalContextSearchCursor as LocalContextSearchCursorValue,
  type LocalOwnerContextQuery as LocalOwnerContextQueryValue,
} from "../../packages/contracts/src/context.js";

const chat = {
  network: "whatsapp",
  accountId: "owner-1",
  conversationId: "chat-1",
} as const;
const scope = {
  version: 1,
  connectionId: "0123456789abcdef0123456789abcdef0123456789abcdef",
  generation: "abcdef0123456789abcdef0123456789abcdef0123456789",
  accountId: chat.accountId,
  chat,
} as const;

type SearchQuery = Extract<
  LocalOwnerContextQueryValue,
  { kind: "local_search" }
>;

function searchQuery(fields: r<Partial<SearchQuery>> = {}): SearchQuery {
  return {
    ...scope,
    throughSequence: null,
    kind: "local_search",
    term: "明",
    matchVersion: "literal_utf8_v1",
    limit: 8,
    cursor: null,
    ...fields,
  };
}

function found(
  sequence: r<string>,
  text: r<string>,
  eventSourceTime = "2026-10-02T05:00:00.123456789Z",
): LocalContextFoundValue {
  return {
    status: "found",
    rowKind: "event",
    sequence,
    source: { chat, messageId: `message-${sequence}`, partId: "" },
    eventSourceTime,
    observedAt: null,
    originalMessageAt: null,
    text,
    mediaPresent: false,
    replyTo: null,
  };
}

function cursor(
  fields: r<Partial<LocalContextSearchCursorValue>> = {},
): LocalContextSearchCursorValue {
  return {
    chat,
    term: "明",
    matchVersion: "literal_utf8_v1",
    fromInclusive: null,
    toExclusive: null,
    throughSequence: "10",
    order: "sequence",
    lastSequence: "2",
    lastSourceTimeOrder: null,
    ...fields,
  };
}

function sequenceResult(
  query: r<SearchQuery>,
  fields: r<{
    hits?: LocalContextFoundValue[];
    scannedCandidateCount?: number;
    scanComplete?: boolean;
    nextCursor?: LocalContextSearchCursorValue | null;
    throughSequence?: string;
    echoedTerm?: string;
  }> = {},
): unknown {
  const { echoedTerm, ...resultFields } = fields;
  return {
    ...scope,
    requestedThroughSequence: query.throughSequence,
    kind: "local_search",
    status: "ok",
    throughSequence: "10",
    coverage: "local_partial",
    term: echoedTerm ?? query.term,
    matchVersion: query.matchVersion,
    limit: query.limit,
    requestedCursor: query.cursor,
    scannedCandidateCount: 2,
    scanComplete: true,
    nextCursor: null,
    hits: [found("2", `before ${query.term} after`)],
    ...resultFields,
  };
}

function assertSearchResult(query: r<SearchQuery>, result: unknown): void {
  const parsed = LocalOwnerContextResult.assert(result);
  assertLocalContextResult("whatsapp", query, parsed);
}

test("local search accepts literal UTF-8 terms and rejects invalid term shapes", () => {
  for (const term of [
    "明",
    "明天",
    "%",
    "_",
    "  明  ",
    "é",
    "e\u0301",
    "Case",
  ]) {
    expect(LocalOwnerContextQuery.allows(searchQuery({ term }))).toBe(true);
  }
  for (const term of [
    "",
    "\0",
    "a".repeat(257),
    "😀".repeat(65),
    "\ud800",
    "\udfff",
  ]) {
    expect(LocalOwnerContextQuery.allows(searchQuery({ term }))).toBe(false);
  }
});

test("literal match validation preserves case, marks, whitespace, and syntax characters", () => {
  const cases = [
    { term: "明", text: "明天", matches: true },
    { term: "%", text: "100%_明", matches: true },
    { term: "_", text: "100%_明", matches: true },
    { term: "  ", text: "before  after", matches: true },
    { term: "é", text: "e\u0301", matches: false },
    { term: "e\u0301", text: "é", matches: false },
    { term: "Case", text: "case", matches: false },
  ];
  for (const item of cases) {
    const query = searchQuery({ term: item.term });
    const result = sequenceResult(query, {
      hits: [found("2", item.text)],
    });
    if (item.matches) assertSearchResult(query, result);
    else expect(() => assertSearchResult(query, result)).toThrow();
  }
});

test("search range and continuation cursor are paired and bind every query dimension", () => {
  const range = {
    fromInclusive: "2026-10-01T00:00:00Z",
    toExclusive: "2026-10-02T00:00:00Z",
  };
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({ ...range, throughSequence: null, cursor: null }),
    ),
  ).toBe(true);
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({ fromInclusive: range.fromInclusive }),
    ),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({ throughSequence: "10", cursor: null }),
    ),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({ throughSequence: null, cursor: cursor() }),
    ),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({
        fromInclusive: "2026-10-01T00:00:00Z",
        toExclusive: "2026-11-02T00:00:00Z",
      }),
    ),
  ).toBe(false);

  const rangedCursor = cursor({
    fromInclusive: "2026-10-01T00:00:00.000000000Z",
    toExclusive: "2026-10-02T00:00:00.000000000Z",
    order: "source_time_sequence",
    lastSourceTimeOrder: "2026-10-01T12:00:00.000000000Z",
  });
  expect(LocalContextSearchCursor.allows(rangedCursor)).toBe(true);
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({
        ...range,
        throughSequence: "10",
        cursor: rangedCursor,
      }),
    ),
  ).toBe(true);
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({
        ...range,
        throughSequence: "10",
        cursor: { ...rangedCursor, term: "明天" },
      }),
    ),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({
        ...range,
        throughSequence: "10",
        cursor: { ...rangedCursor, order: "sequence" },
      }),
    ),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({
        ...range,
        throughSequence: "10",
        cursor: { ...rangedCursor, chat: { ...chat, conversationId: "other" } },
      }),
    ),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({
        ...range,
        throughSequence: "10",
        cursor: { ...rangedCursor, lastSequence: "11" },
      }),
    ),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows(
      searchQuery({
        throughSequence: "10",
        cursor: cursor({ lastSequence: "11" }),
      }),
    ),
  ).toBe(false);
});

test("unbounded success checks literal hits, exact echoes, ordering, and completion", () => {
  const query = searchQuery();
  const result = sequenceResult(query);
  assertSearchResult(query, result);
  expect(LocalContextFound.allows(found("3", "%_ 明天"))).toBe(true);
  expect(() =>
    assertSearchResult(
      query,
      sequenceResult(query, { hits: [found("2", "unrelated")] }),
    ),
  ).toThrow();
  expect(() =>
    assertSearchResult(query, sequenceResult(query, { echoedTerm: "other" })),
  ).toThrow();
  expect(() =>
    assertSearchResult(
      query,
      sequenceResult(query, { scannedCandidateCount: 0 }),
    ),
  ).toThrow();
  expect(() =>
    assertSearchResult(
      query,
      sequenceResult(query, { scanComplete: false, nextCursor: null }),
    ),
  ).toThrow();
  expect(() =>
    assertSearchResult(
      query,
      sequenceResult(query, {
        scanComplete: true,
        nextCursor: cursor({ lastSequence: "2" }),
      }),
    ),
  ).toThrow();
  expect(() =>
    assertSearchResult(
      query,
      sequenceResult(query, {
        hits: [found("4", "明"), found("3", "明")],
        scannedCandidateCount: 2,
      }),
    ),
  ).toThrow();
  expect(() =>
    LocalOwnerContextResult.assert(
      sequenceResult(query, { scannedCandidateCount: 257 }),
    ),
  ).toThrow();
});

test("an empty append watermark has no examined candidates", () => {
  const query = searchQuery();
  const empty = sequenceResult(query, {
    throughSequence: "0",
    hits: [],
    scannedCandidateCount: 0,
  });
  assertSearchResult(query, empty);
  expect(() =>
    assertSearchResult(
      query,
      sequenceResult(query, {
        throughSequence: "0",
        hits: [],
        scannedCandidateCount: 1,
      }),
    ),
  ).toThrow();
});

test("zero-hit partial pages advance strictly after the requested cursor", () => {
  const requested = cursor({ lastSequence: "2" });
  const query = searchQuery({ throughSequence: "10", cursor: requested });
  const next = cursor({ lastSequence: "6" });
  const result = sequenceResult(query, {
    hits: [],
    scannedCandidateCount: 4,
    scanComplete: false,
    nextCursor: next,
  });
  assertSearchResult(query, result);
  expect(() =>
    assertSearchResult(
      query,
      sequenceResult(query, {
        hits: [],
        scannedCandidateCount: 4,
        scanComplete: false,
        nextCursor: requested,
      }),
    ),
  ).toThrow();
});

test("date-bounded success requires indexed time keys and advances after the last hit", () => {
  const range = {
    fromInclusive: "2026-10-01T00:00:00Z",
    toExclusive: "2026-10-03T00:00:00Z",
  };
  const query = searchQuery({ ...range });
  const timeHit = {
    ...found("3", "明天", "2026-10-02T05:00:00.123456789Z"),
    sourceTimeOrder: "2026-10-02T05:00:00.123456789Z",
  };
  const next = cursor({
    fromInclusive: "2026-10-01T00:00:00.000000000Z",
    toExclusive: "2026-10-03T00:00:00.000000000Z",
    throughSequence: "10",
    order: "source_time_sequence",
    lastSequence: "4",
    lastSourceTimeOrder: "2026-10-02T06:00:00.000000000Z",
  });
  const result = {
    ...scope,
    requestedThroughSequence: null,
    kind: "local_search",
    status: "ok",
    throughSequence: "10",
    coverage: "local_partial",
    ...range,
    term: "明",
    matchVersion: "literal_utf8_v1",
    limit: 8,
    requestedCursor: null,
    scannedCandidateCount: 4,
    scanComplete: false,
    nextCursor: next,
    hits: [timeHit],
  };
  assertSearchResult(query, result);
  expect(() =>
    assertSearchResult(query, {
      ...result,
      hits: [{ ...timeHit, sourceTimeOrder: "2026-10-02T05:00:00.000000000Z" }],
    }),
  ).toThrow();
  expect(() =>
    assertSearchResult(query, {
      ...result,
      nextCursor: cursor({ lastSequence: "1" }),
    }),
  ).toThrow();
});

test("content-free search failures reject search terms, cursors, and hit payloads", () => {
  const query = searchQuery({
    throughSequence: "5",
    cursor: cursor({ throughSequence: "5" }),
  });
  const failure = {
    ...scope,
    requestedThroughSequence: query.throughSequence,
    kind: "local_search",
    status: "changed",
    throughSequence: null,
  };
  expect(LocalOwnerContextResult.allows(failure)).toBe(true);
  expect(() => assertSearchResult(query, failure)).not.toThrow();
  expect(LocalOwnerContextResult.allows({ ...failure, term: query.term })).toBe(
    false,
  );
  expect(
    LocalOwnerContextResult.allows({
      ...failure,
      requestedCursor: query.cursor,
    }),
  ).toBe(false);
  expect(LocalOwnerContextResult.allows({ ...failure, hits: [] })).toBe(false);
});
