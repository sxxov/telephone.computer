import { expect, test } from "bun:test";

import {
  LocalContextSearchCursor,
  LocalOwnerContextQuery,
  LocalOwnerContextResult,
  type LocalContextSearchCursor as LocalContextSearchCursorValue,
  type LocalOwnerContextQuery as LocalOwnerContextQueryValue,
  type LocalOwnerContextResult as LocalOwnerContextResultValue,
} from "@common/contracts/context";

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
type LocalContextFoundValue = Extract<
  Extract<
    LocalOwnerContextResultValue,
    { kind: "ids"; status: "ok" }
  >["items"][number],
  { status: "found" }
>["row"];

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

test("unbounded success pages parse and bound the scanned candidate count", () => {
  const query = searchQuery();
  expect(LocalOwnerContextResult.allows(sequenceResult(query))).toBe(true);
  expect(
    LocalOwnerContextResult.allows(
      sequenceResult(query, { hits: [found("3", "%_ 明天")] }),
    ),
  ).toBe(true);
  expect(
    LocalOwnerContextResult.allows(
      sequenceResult(query, { scannedCandidateCount: 256 }),
    ),
  ).toBe(true);
  expect(() =>
    LocalOwnerContextResult.assert(
      sequenceResult(query, { scannedCandidateCount: 257 }),
    ),
  ).toThrow();
});

test("date-bounded success requires indexed time keys on every hit", () => {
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
  expect(LocalOwnerContextResult.allows(result)).toBe(true);
  expect(
    LocalOwnerContextResult.allows({
      ...result,
      hits: [found("3", "明天", "2026-10-02T05:00:00.123456789Z")],
    }),
  ).toBe(false);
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
