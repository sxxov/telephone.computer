import { expect, test } from "bun:test";
import {
  assertLocalContextResult,
  LocalContextDateCursor,
  LocalContextTimeCursor,
  LocalContextTimeOrder,
  LocalContextUtcInstant,
  LocalOwnerContextQuery,
  LocalOwnerContextResult,
  localContextTimeOrder,
  type LocalContextFound as Found,
  type LocalOwnerContextQuery as Query,
  type LocalOwnerContextResult as Result,
} from "../../packages/contracts/src/context.js";

const chat = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} as const;
const scope = {
  version: 1,
  connectionId: "0123456789abcdef0123456789abcdef0123456789abcdef",
  generation: "abcdef0123456789abcdef0123456789abcdef0123456789",
  accountId: chat.accountId,
  chat,
} as const;
const start = "2026-10-02T00:00:00Z";
const end = "2026-10-03T00:00:00Z";

test("UTC instants and fixed-nine-digit ordering have distinct canonical forms", () => {
  for (const value of [
    start,
    "2026-10-02T12:34:56.1Z",
    "2026-10-02T12:34:56.123456789Z",
  ])
    expect(LocalContextUtcInstant.allows(value)).toBe(true);
  for (const value of [
    "2026-10-02T12:34:56.0Z",
    "2026-10-02T12:34:56.120Z",
    "2026-10-02T12:34:56+00:00",
    "2026-02-30T12:34:56Z",
  ])
    expect(LocalContextUtcInstant.allows(value)).toBe(false);

  expect(localContextTimeOrder("2026-10-02T12:34:56.1Z")).toBe(
    "2026-10-02T12:34:56.100000000Z",
  );
  expect(LocalContextTimeOrder.allows("2026-10-02T12:34:56.100000000Z")).toBe(
    true,
  );
  expect(LocalContextTimeOrder.allows("2026-10-02T12:34:56Z")).toBe(false);
});

test("time cursors bind the requested bounds and date cursors bind date and zone", () => {
  const base = {
    sourceTimeOrder: "2026-10-02T12:00:00.000000001Z",
    sequence: "9",
    fromInclusive: "2026-10-02T00:00:00.000000000Z",
    toExclusive: "2026-10-03T00:00:00.000000000Z",
  };
  expect(LocalContextTimeCursor.allows(base)).toBe(true);
  expect(
    LocalContextTimeCursor.allows({
      ...base,
      sourceTimeOrder: base.toExclusive,
    }),
  ).toBe(false);
  const dateCursor = {
    ...base,
    date: "2026-10-02",
    timeZone: "Asia/Kuala_Lumpur",
  };
  expect(LocalContextDateCursor.allows(dateCursor)).toBe(true);
  expect(
    LocalContextDateCursor.allows({ ...dateCursor, timeZone: "Not/AZone" }),
  ).toBe(false);
});

test("offset, local date, and date-range queries have strict cursor and bound shapes", () => {
  const offset: Query = {
    ...scope,
    throughSequence: null,
    kind: "local_offset",
    anchor: { chat, messageId: "anchor", partId: "part" },
    offset: -1,
    limit: 8,
    cursorSequence: null,
  };
  const date: Query = {
    ...scope,
    throughSequence: null,
    kind: "local_date",
    date: "2026-10-02",
    timeZone: "Asia/Kuala_Lumpur",
    limit: 8,
    cursor: null,
  };
  const range: Query = {
    ...scope,
    throughSequence: null,
    kind: "local_date_range",
    fromInclusive: start,
    toExclusive: end,
    limit: 8,
    cursor: null,
  };
  for (const query of [offset, date, range])
    expect(LocalOwnerContextQuery.allows(query)).toBe(true);
  expect(LocalOwnerContextQuery.allows({ ...offset, offset: 0 })).toBe(false);
  expect(
    LocalOwnerContextQuery.allows({ ...date, timeZone: "Not/AZone" }),
  ).toBe(false);
  expect(LocalOwnerContextQuery.allows({ ...range, toExclusive: start })).toBe(
    false,
  );
  expect(
    LocalOwnerContextQuery.allows({
      ...range,
      toExclusive: "2026-11-03T00:00:00Z",
    }),
  ).toBe(false);
  expect(LocalOwnerContextQuery.allows({ ...range, unexpected: true })).toBe(
    false,
  );

  const dateCursor = {
    sourceTimeOrder: "2026-10-02T12:00:00.000000000Z",
    sequence: "9",
    fromInclusive: "2026-10-02T00:00:00.000000000Z",
    toExclusive: "2026-10-03T00:00:00.000000000Z",
    date: "2026-10-02",
    timeZone: "Asia/Kuala_Lumpur",
  };
  expect(
    LocalOwnerContextQuery.allows({
      ...date,
      throughSequence: "10",
      cursor: dateCursor,
    }),
  ).toBe(true);
  expect(
    LocalOwnerContextQuery.allows({
      ...date,
      throughSequence: "10",
      cursor: { ...dateCursor, date: "2026-10-01" },
    }),
  ).toBe(false);
  expect(
    LocalOwnerContextQuery.allows({
      ...date,
      throughSequence: "10",
      cursor: { ...dateCursor, timeZone: "UTC" },
    }),
  ).toBe(false);
  const rangeCursor = {
    sourceTimeOrder: dateCursor.sourceTimeOrder,
    sequence: dateCursor.sequence,
    fromInclusive: dateCursor.fromInclusive,
    toExclusive: dateCursor.toExclusive,
  };
  expect(
    LocalOwnerContextQuery.allows({
      ...range,
      throughSequence: "10",
      cursor: rangeCursor,
    }),
  ).toBe(true);
  expect(
    LocalOwnerContextQuery.allows({
      ...range,
      throughSequence: "10",
      cursor: { ...rangeCursor, toExclusive: "2026-10-04T00:00:00.000000000Z" },
    }),
  ).toBe(false);
});

test("temporal result pages require timestamp order and exact request echoes", () => {
  const row: Found & { sourceTimeOrder: string } = {
    status: "found",
    rowKind: "event",
    sequence: "9",
    source: { chat, messageId: "message-a", partId: "part-a" },
    eventSourceTime: "2026-10-02T12:00:00.1Z",
    observedAt: null,
    originalMessageAt: null,
    text: "text",
    mediaPresent: false,
    replyTo: null,
    sourceTimeOrder: "2026-10-02T12:00:00.100000000Z",
  };
  const dateResult: Result = {
    ...scope,
    requestedThroughSequence: null,
    kind: "local_date",
    status: "ok",
    throughSequence: "10",
    coverage: "local_partial",
    date: "2026-10-02",
    timeZone: "Asia/Kuala_Lumpur",
    limit: 8,
    fromInclusive: "2026-10-01T16:00:00.000000000Z",
    toExclusive: "2026-10-02T16:00:00.000000000Z",
    requestedCursor: null,
    rows: [row],
    nextCursor: null,
  };
  expect(LocalOwnerContextResult.allows(dateResult)).toBe(true);
  expect(
    LocalOwnerContextResult.allows({
      ...dateResult,
      rows: [{ ...row, sourceTimeOrder: "2026-10-02T12:00:00.1Z" }],
    }),
  ).toBe(false);
  expect(
    LocalOwnerContextResult.allows({
      ...dateResult,
      requestedCursor: {
        sourceTimeOrder: row.sourceTimeOrder,
        sequence: "9",
        fromInclusive: dateResult.fromInclusive,
        toExclusive: dateResult.toExclusive,
        date: "2026-10-02",
        timeZone: "UTC",
      },
    }),
  ).toBe(true);

  const rangeResult: Extract<
    Result,
    { kind: "local_date_range"; status: "ok" }
  > = {
    ...scope,
    requestedThroughSequence: null,
    kind: "local_date_range",
    status: "ok",
    throughSequence: "10",
    coverage: "local_partial",
    fromInclusive: start,
    toExclusive: end,
    limit: 8,
    requestedCursor: null,
    rows: [row],
    nextCursor: null,
  };
  expect(LocalOwnerContextResult.allows(rangeResult)).toBe(true);
  expect(LocalOwnerContextResult.allows({ ...rangeResult, extra: true })).toBe(
    false,
  );

  const rangeQuery: Extract<Query, { kind: "local_date_range" }> = {
    ...scope,
    throughSequence: null,
    kind: "local_date_range",
    fromInclusive: start,
    toExclusive: end,
    limit: 8,
    cursor: null,
  };
  const repeatedSequence: Found & { sourceTimeOrder: string } = {
    ...row,
    source: { ...row.source, messageId: "message-b" },
    eventSourceTime: "2026-10-02T12:00:00.2Z",
    sourceTimeOrder: "2026-10-02T12:00:00.200000000Z",
  };
  expect(() =>
    assertLocalContextResult("whatsapp", rangeQuery, {
      ...rangeResult,
      rows: [row, repeatedSequence],
    }),
  ).toThrow("Native local context row mismatch");

  const cursor = {
    sourceTimeOrder: row.sourceTimeOrder,
    sequence: row.sequence,
    fromInclusive: "2026-10-02T00:00:00.000000000Z",
    toExclusive: "2026-10-03T00:00:00.000000000Z",
  };
  const continuedQuery: Extract<Query, { kind: "local_date_range" }> = {
    ...scope,
    throughSequence: "10",
    kind: "local_date_range",
    fromInclusive: start,
    toExclusive: end,
    limit: 8,
    cursor,
  };
  expect(() =>
    assertLocalContextResult("whatsapp", continuedQuery, {
      ...rangeResult,
      requestedThroughSequence: "10",
      throughSequence: "10",
      requestedCursor: cursor,
      rows: [repeatedSequence],
    }),
  ).toThrow("Native local context row mismatch");
});
