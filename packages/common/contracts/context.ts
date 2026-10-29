import { type } from "arktype";
import { MAX_LOCAL_TEXT_BYTES, MAX_LOCAL_TEXT_LENGTH } from "./connector";
import { CalendarDate, CalendarTimeZone } from "./memory";
import { LocalSourceInstanceId, SourceNetwork } from "./source";

const ContextString = type("string")
  .atMostLength(256)
  .narrow(
    (value: r<string>) =>
      !value.includes("\0") &&
      new TextEncoder().encode(value).byteLength <= 256 &&
      new TextDecoder().decode(new TextEncoder().encode(value)) === value,
  );
const ContextId = ContextString.atLeastLength(1);
const LocalContextSearchTerm = ContextId;

export const LocalContextChat = type({
  "+": "reject",
  network: SourceNetwork,
  accountId: ContextId,
  conversationId: ContextId,
});
export type LocalContextChat = typeof LocalContextChat.infer;

const LocalContextSource = type({
  "+": "reject",
  chat: LocalContextChat,
  messageId: ContextId,
  "partId?": ContextString,
  "revisionId?": ContextId,
});

const LocalContextSequence = type("string")
  .matching(/^[1-9][0-9]{0,18}$/)
  .narrow(
    (value: r<string>) => value.length < 19 || value <= "9223372036854775807",
  );
const LocalContextWatermark = LocalContextSequence.or("'0'");

const Scope = {
  version: "1",
  connectionId: LocalSourceInstanceId,
  generation: LocalSourceInstanceId,
  accountId: ContextId,
  chat: LocalContextChat,
} as const;
const QueryScope = {
  ...Scope,
  throughSequence: LocalContextWatermark.or("null"),
} as const;

const contextInstantPattern =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{0,8}[1-9])?Z$/;
const contextTimeOrderPattern =
  /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{9}Z$/;
const LocalContextUtcInstant = type("string").narrow(
  (value: r<string>) =>
    contextInstantPattern.test(value) &&
    CalendarDate.allows(value.slice(0, 10)),
);
const LocalContextTimeOrder = type("string").narrow(
  (value: r<string>) =>
    contextTimeOrderPattern.test(value) &&
    CalendarDate.allows(value.slice(0, 10)),
);
export const LocalContextSearchCursor = type({
  "+": "reject",
  chat: LocalContextChat,
  term: LocalContextSearchTerm,
  matchVersion: "'literal_utf8_v1'",
  fromInclusive: LocalContextTimeOrder.or("null"),
  toExclusive: LocalContextTimeOrder.or("null"),
  throughSequence: LocalContextSequence,
  order: "'sequence' | 'source_time_sequence'",
  lastSequence: LocalContextSequence,
  lastSourceTimeOrder: LocalContextTimeOrder.or("null"),
}).narrow(
  (
    cursor: r<{
      fromInclusive: string | null;
      toExclusive: string | null;
      throughSequence: string;
      lastSequence: string;
      order: "sequence" | "source_time_sequence";
      lastSourceTimeOrder: string | null;
    }>,
  ) => {
    const from = cursor.fromInclusive;
    const to = cursor.toExclusive;
    return (
      (from !== null) === (to !== null) &&
      BigInt(cursor.lastSequence) <= BigInt(cursor.throughSequence) &&
      (from !== null && to !== null
        ? cursor.order === "source_time_sequence" &&
          cursor.lastSourceTimeOrder !== null &&
          cursor.lastSourceTimeOrder >= from &&
          cursor.lastSourceTimeOrder < to
        : cursor.order === "sequence" && cursor.lastSourceTimeOrder === null)
    );
  },
);
export type LocalContextSearchCursor = typeof LocalContextSearchCursor.infer;

export function localContextTimeOrder(value: r<string>): string {
  const instant = LocalContextUtcInstant.assert(value);
  const fraction = instant.slice(19, -1);
  return `${instant.slice(0, 19)}.${fraction.slice(1).padEnd(9, "0")}Z`;
}

function contextInstantNanoseconds(value: r<string>): bigint {
  const normalized = localContextTimeOrder(value);
  const month = Number(normalized.slice(5, 7));
  const year = Number(normalized.slice(0, 4)) - (month <= 2 ? 1 : 0);
  const era = Math.floor(year / 400);
  const yearOfEra = year - era * 400;
  const dayOfYear =
    Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) +
    Number(normalized.slice(8, 10)) -
    1;
  const days =
    era * 146097 +
    yearOfEra * 365 +
    Math.floor(yearOfEra / 4) -
    Math.floor(yearOfEra / 100) +
    dayOfYear;
  const seconds =
    BigInt(days) * 86400n +
    BigInt(Number(normalized.slice(11, 13))) * 3600n +
    BigInt(Number(normalized.slice(14, 16))) * 60n +
    BigInt(Number(normalized.slice(17, 19)));
  return seconds * 1000000000n + BigInt(normalized.slice(20, 29));
}

export const LocalContextTimeCursor = type({
  "+": "reject",
  sourceTimeOrder: LocalContextTimeOrder,
  sequence: LocalContextSequence,
  fromInclusive: LocalContextTimeOrder,
  toExclusive: LocalContextTimeOrder,
}).narrow(
  (
    cursor: r<{
      sourceTimeOrder: string;
      fromInclusive: string;
      toExclusive: string;
    }>,
  ) =>
    cursor.fromInclusive <= cursor.sourceTimeOrder &&
    cursor.sourceTimeOrder < cursor.toExclusive,
);
export type LocalContextTimeCursor = typeof LocalContextTimeCursor.infer;
export const LocalContextDateCursor = LocalContextTimeCursor.merge({
  date: CalendarDate,
  timeZone: CalendarTimeZone,
});
export type LocalContextDateCursor = typeof LocalContextDateCursor.infer;

const ContextOffset = type("number.integer >= -16")
  .atMost(16)
  .narrow((value: number) => value !== 0);

const OffsetQuery = type({
  "+": "reject",
  ...QueryScope,
  kind: "'local_offset'",
  anchor: LocalContextSource,
  offset: ContextOffset,
  limit: type("number.integer >= 1").atMost(16),
  cursorSequence: LocalContextSequence.or("null"),
}).narrow(
  (
    query: r<{ throughSequence: string | null; cursorSequence: string | null }>,
  ) => (query.throughSequence === null) === (query.cursorSequence === null),
);
const DateQuery = type({
  "+": "reject",
  ...QueryScope,
  kind: "'local_date'",
  date: CalendarDate,
  timeZone: CalendarTimeZone,
  limit: type("number.integer >= 1").atMost(16),
  cursor: LocalContextDateCursor.or("null"),
}).narrow(
  (
    query: r<{
      throughSequence: string | null;
      cursor: LocalContextDateCursor | null;
      date: string;
      timeZone: string;
    }>,
  ) =>
    (query.throughSequence === null) === (query.cursor === null) &&
    (query.cursor === null ||
      (query.cursor.date === query.date &&
        query.cursor.timeZone === query.timeZone)),
);
const DateRangeQuery = type({
  "+": "reject",
  ...QueryScope,
  kind: "'local_date_range'",
  fromInclusive: LocalContextUtcInstant,
  toExclusive: LocalContextUtcInstant,
  limit: type("number.integer >= 1").atMost(16),
  cursor: LocalContextTimeCursor.or("null"),
}).narrow(
  (
    query: r<{
      throughSequence: string | null;
      cursor: LocalContextTimeCursor | null;
      fromInclusive: string;
      toExclusive: string;
    }>,
  ) => {
    const elapsed =
      contextInstantNanoseconds(query.toExclusive) -
      contextInstantNanoseconds(query.fromInclusive);
    return (
      (query.throughSequence === null) === (query.cursor === null) &&
      elapsed > 0n &&
      elapsed <= 31n * 86400n * 1000000000n &&
      (query.cursor === null ||
        (query.cursor.fromInclusive ===
          localContextTimeOrder(query.fromInclusive) &&
          query.cursor.toExclusive ===
            localContextTimeOrder(query.toExclusive)))
    );
  },
);
const SearchQuery = type({
  "+": "reject",
  ...QueryScope,
  kind: "'local_search'",
  term: LocalContextSearchTerm,
  matchVersion: "'literal_utf8_v1'",
  "fromInclusive?": LocalContextUtcInstant,
  "toExclusive?": LocalContextUtcInstant,
  limit: type("number.integer >= 1").atMost(16),
  cursor: LocalContextSearchCursor.or("null"),
}).narrow(
  (
    query: r<{
      chat: LocalContextChat;
      throughSequence: string | null;
      term: string;
      matchVersion: "literal_utf8_v1";
      fromInclusive?: string;
      toExclusive?: string;
      cursor: LocalContextSearchCursor | null;
    }>,
  ) => {
    const hasRange = query.fromInclusive !== undefined;
    const cursor = query.cursor;
    if (
      hasRange !== (query.toExclusive !== undefined) ||
      (query.throughSequence === null) !== (cursor === null)
    )
      return false;
    if (hasRange) {
      const from = query.fromInclusive;
      const to = query.toExclusive;
      if (from === undefined || to === undefined) return false;
      const elapsed =
        contextInstantNanoseconds(to) - contextInstantNanoseconds(from);
      if (elapsed <= 0n || elapsed > 31n * 86400n * 1000000000n) return false;
    }
    return (
      cursor === null ||
      (cursor.chat.network === query.chat.network &&
        cursor.chat.accountId === query.chat.accountId &&
        cursor.chat.conversationId === query.chat.conversationId &&
        cursor.term === query.term &&
        cursor.matchVersion === query.matchVersion &&
        cursor.throughSequence === query.throughSequence &&
        cursor.fromInclusive ===
          (query.fromInclusive === undefined
            ? null
            : localContextTimeOrder(query.fromInclusive)) &&
        cursor.toExclusive ===
          (query.toExclusive === undefined
            ? null
            : localContextTimeOrder(query.toExclusive)) &&
        cursor.order === (hasRange ? "source_time_sequence" : "sequence"))
    );
  },
);

export const LocalOwnerContextQuery = type({
  "+": "reject",
  ...QueryScope,
  kind: "'ids'",
  sources: LocalContextSource.array().atLeastLength(1).atMostLength(16),
})
  .or(
    type({
      "+": "reject",
      ...QueryScope,
      kind: "'local_neighbors'",
      anchor: LocalContextSource,
      direction: "'before' | 'after'",
      limit: type("number.integer >= 1").atMost(16),
      cursorSequence: LocalContextSequence.or("null"),
    }).narrow(
      (
        query: r<{
          throughSequence: string | null;
          cursorSequence: string | null;
        }>,
      ) => (query.throughSequence === null) === (query.cursorSequence === null),
    ),
  )
  .or(OffsetQuery)
  .or(DateQuery)
  .or(DateRangeQuery)
  .or(SearchQuery);
export type LocalOwnerContextQuery = typeof LocalOwnerContextQuery.infer;

const Instant = type("string.date.iso").matching(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/,
);
const EventSource = type({
  "+": "reject",
  chat: LocalContextChat,
  messageId: ContextId,
  partId: ContextString,
  "revisionId?": ContextId.narrow((value: r<string>) => value !== "0"),
});
const RemovalSource = type({
  "+": "reject",
  chat: LocalContextChat,
  messageId: ContextId,
});
const LocalContextFound = type({
  "+": "reject",
  status: "'found'",
  rowKind: "'event'",
  sequence: LocalContextSequence,
  source: EventSource,
  eventSourceTime: Instant,
  observedAt: Instant.or("null"),
  originalMessageAt: Instant.or("null"),
  text: type("string")
    .atMostLength(MAX_LOCAL_TEXT_LENGTH)
    .narrow(
      (value: r<string>) =>
        !value.includes("\0") &&
        new TextEncoder().encode(value).byteLength <= MAX_LOCAL_TEXT_BYTES &&
        new TextDecoder().decode(new TextEncoder().encode(value)) === value,
    ),
  mediaPresent: "boolean",
  replyTo: LocalContextSource.or("null"),
});

const DeletedEvent = type({
  "+": "reject",
  status: "'deleted'",
  rowKind: "'event'",
  sequence: LocalContextSequence,
  source: EventSource,
  observedAt: Instant.or("null"),
});
const DeletedRemoval = type({
  "+": "reject",
  status: "'deleted'",
  rowKind: "'removal'",
  sequence: LocalContextSequence,
  source: RemovalSource,
  observedAt: Instant.or("null"),
});
const LocalContextDeleted = DeletedEvent.or(DeletedRemoval);

const IdItem = type({
  "+": "reject",
  requested: LocalContextSource,
  status: "'found'",
  row: LocalContextFound,
})
  .or({
    "+": "reject",
    requested: LocalContextSource,
    status: "'deleted'",
    row: LocalContextDeleted,
  })
  .or({
    "+": "reject",
    requested: LocalContextSource,
    status: "'missing' | 'ambiguous' | 'unavailable'",
  });
const Echo = {
  ...Scope,
  requestedThroughSequence: LocalContextWatermark.or("null"),
} as const;
const NeighborEcho = {
  ...Echo,
  anchor: LocalContextSource,
  direction: "'before' | 'after'",
} as const;
const OffsetEcho = {
  ...Echo,
  anchor: LocalContextSource,
  offset: ContextOffset,
  limit: type("number.integer >= 1").atMost(16),
} as const;
const DateEcho = {
  ...Echo,
  date: CalendarDate,
  timeZone: CalendarTimeZone,
  limit: type("number.integer >= 1").atMost(16),
} as const;
const DateRangeEcho = {
  ...Echo,
  fromInclusive: LocalContextUtcInstant,
  toExclusive: LocalContextUtcInstant,
  limit: type("number.integer >= 1").atMost(16),
} as const;
const SearchEcho = {
  ...Echo,
  kind: "'local_search'",
} as const;
const SearchSuccessBase = {
  "+": "reject",
  ...SearchEcho,
  status: "'ok'",
  throughSequence: LocalContextWatermark,
  coverage: "'local_partial'",
  term: LocalContextSearchTerm,
  matchVersion: "'literal_utf8_v1'",
  limit: type("number.integer >= 1").atMost(16),
  requestedCursor: LocalContextSearchCursor.or("null"),
  scannedCandidateCount: type("number.integer >= 0").atMost(256),
  scanComplete: "boolean",
  nextCursor: LocalContextSearchCursor.or("null"),
} as const;
const SearchSequenceSuccess = type({
  ...SearchSuccessBase,
  hits: LocalContextFound.array().atMostLength(16),
});
const SearchTimeSuccess = type({
  ...SearchSuccessBase,
  fromInclusive: LocalContextUtcInstant,
  toExclusive: LocalContextUtcInstant,
  hits: LocalContextFound.merge({ sourceTimeOrder: LocalContextTimeOrder })
    .array()
    .atMostLength(16),
});
const TimePage = {
  status: "'ok'",
  throughSequence: LocalContextWatermark,
  coverage: "'local_partial'",
  requestedCursor: LocalContextTimeCursor.or("null"),
  rows: LocalContextFound.merge({ sourceTimeOrder: LocalContextTimeOrder })
    .array()
    .atMostLength(16),
  nextCursor: LocalContextTimeCursor.or("null"),
} as const;

export const LocalOwnerContextResult = type({
  "+": "reject",
  ...Echo,
  kind: "'ids'",
  status: "'ok'",
  throughSequence: LocalContextWatermark,
  coverage: "'local_partial'",
  items: IdItem.array().atLeastLength(1).atMostLength(16),
})
  .or({
    "+": "reject",
    ...NeighborEcho,
    kind: "'local_neighbors'",
    status: "'ok'",
    throughSequence: LocalContextWatermark,
    coverage: "'local_partial'",
    rows: LocalContextFound.or(LocalContextDeleted).array().atMostLength(16),
    nextCursorSequence: LocalContextSequence.or("null"),
  })
  .or({
    "+": "reject",
    ...Echo,
    kind: "'ids'",
    status: "'changed' | 'scope_mismatch' | 'budget_exceeded'",
    throughSequence: "null",
  })
  .or({
    "+": "reject",
    ...NeighborEcho,
    kind: "'local_neighbors'",
    status:
      "'changed' | 'scope_mismatch' | 'anchor_missing' | 'budget_exceeded'",
    throughSequence: "null",
  })
  .or({
    "+": "reject",
    ...OffsetEcho,
    kind: "'local_offset'",
    status: "'ok'",
    throughSequence: LocalContextWatermark,
    coverage: "'local_partial'",
    requestedCursorSequence: LocalContextSequence.or("null"),
    rows: LocalContextFound.or(LocalContextDeleted).array().atMostLength(16),
    nextCursorSequence: LocalContextSequence.or("null"),
  })
  .or({
    "+": "reject",
    ...OffsetEcho,
    kind: "'local_offset'",
    status:
      "'changed' | 'scope_mismatch' | 'anchor_missing' | 'offset_unavailable' | 'budget_exceeded'",
    throughSequence: "null",
  })
  .or({
    "+": "reject",
    ...DateEcho,
    ...TimePage,
    kind: "'local_date'",
    fromInclusive: LocalContextTimeOrder,
    toExclusive: LocalContextTimeOrder,
    requestedCursor: LocalContextDateCursor.or("null"),
    nextCursor: LocalContextDateCursor.or("null"),
  })
  .or({
    "+": "reject",
    ...DateRangeEcho,
    ...TimePage,
    kind: "'local_date_range'",
  })
  .or({
    "+": "reject",
    ...DateEcho,
    kind: "'local_date'",
    status:
      "'changed' | 'scope_mismatch' | 'timezone_unavailable' | 'source_time_unavailable' | 'index_incomplete' | 'budget_exceeded'",
    throughSequence: "null",
  })
  .or({
    "+": "reject",
    ...DateRangeEcho,
    kind: "'local_date_range'",
    status:
      "'changed' | 'scope_mismatch' | 'source_time_unavailable' | 'index_incomplete' | 'budget_exceeded'",
    throughSequence: "null",
  })
  .or(SearchSequenceSuccess)
  .or(SearchTimeSuccess)
  .or({
    "+": "reject",
    ...SearchEcho,
    status:
      "'changed' | 'scope_mismatch' | 'index_incomplete' | 'source_time_unavailable' | 'budget_exceeded'",
    throughSequence: "null",
  });
export type LocalOwnerContextResult = typeof LocalOwnerContextResult.infer;

export function sameLocalContextChat(
  left: r<LocalContextChat>,
  right: r<LocalContextChat>,
): boolean {
  return (
    left.network === right.network &&
    left.accountId === right.accountId &&
    left.conversationId === right.conversationId
  );
}
