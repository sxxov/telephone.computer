import { type } from "arktype";
import { IngestScope } from "./control";
import { IngestSocketGrant } from "./ingest";
import { HexSha256 } from "./upload";
import { CalendarDate, CalendarTimeZone } from "./memory";
import {
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_CALL_MS,
  MAX_CONTEXT_RESULT_BYTES,
} from "./limits";

import {
  LocalSourceInstanceId,
  SourceNetwork,
  sourcePartKey,
  type SourceNetwork as SourceNetworkValue,
} from "./source";

export const MAX_LOCAL_CONTEXT_ITEMS = 16;
export const MAX_LOCAL_CONTEXT_REQUEST_BYTES = 8192;
export const MAX_LOCAL_CONTEXT_RESULT_BYTES = 65536;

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

export const LocalContextSource = type({
  "+": "reject",
  chat: LocalContextChat,
  messageId: ContextId,
  "partId?": ContextString,
  "revisionId?": ContextId,
});
export type LocalContextSource = typeof LocalContextSource.infer;

export const LocalContextSequence = type("string")
  .matching(/^[1-9][0-9]{0,18}$/)
  .narrow(
    (value: r<string>) => value.length < 19 || value <= "9223372036854775807",
  );
export const LocalContextWatermark = LocalContextSequence.or("'0'");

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
export const LocalContextUtcInstant = type("string").narrow(
  (value: r<string>) =>
    contextInstantPattern.test(value) &&
    CalendarDate.allows(value.slice(0, 10)),
);
export const LocalContextTimeOrder = type("string").narrow(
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
export const LocalContextFound = type({
  "+": "reject",
  status: "'found'",
  rowKind: "'event'",
  sequence: LocalContextSequence,
  source: EventSource,
  eventSourceTime: Instant,
  observedAt: Instant.or("null"),
  originalMessageAt: Instant.or("null"),
  text: type("string")
    .atMostLength(32000)
    .narrow(
      (value: r<string>) =>
        !value.includes("\0") &&
        new TextEncoder().encode(value).byteLength <= 32000 &&
        new TextDecoder().decode(new TextEncoder().encode(value)) === value,
    ),
  mediaPresent: "boolean",
  replyTo: LocalContextSource.or("null"),
});
export type LocalContextFound = typeof LocalContextFound.infer;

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
export const LocalContextDeleted = DeletedEvent.or(DeletedRemoval);
export type LocalContextDeleted = typeof LocalContextDeleted.infer;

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
export type LocalContextIdItem = typeof IdItem.infer;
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

export {
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_CALL_MS,
  MAX_CONTEXT_RESULT_BYTES,
} from "./limits";
export const MAX_CONTEXT_CALLS = 8;
export const CONTEXT_CALL_RESERVED_BYTES =
  MAX_CONTEXT_CALL_BYTES + MAX_CONTEXT_RESULT_BYTES;

const ContextOrdinal = type("number.integer >= 1").atMost(MAX_CONTEXT_CALLS);
const SocketRemaining = type("number.integer > 0").atMost(30_000);
const CallRemaining = type("number.integer > 0").atMost(MAX_CONTEXT_CALL_MS);

export const ContextSocketGrant = IngestSocketGrant.merge({
  "+": "reject",
  purpose: "'context_read'",
});
export type ContextSocketGrant = typeof ContextSocketGrant.infer;
export const ContextSocketAuthority = type({
  "+": "reject",
  kind: "'context_authorized'",
  grant: ContextSocketGrant,
  remainingMs: SocketRemaining,
});
export type ContextSocketAuthority = typeof ContextSocketAuthority.infer;

export const ContextSocketIdentity = type({
  "+": "reject",
  grantId: ContextId,
  socketId: ContextId,
});
export type ContextSocketIdentity = typeof ContextSocketIdentity.infer;
export const ContextCallIdentity = ContextSocketIdentity.merge({
  "+": "reject",
  callId: ContextId,
  ordinal: ContextOrdinal,
});
export type ContextCallIdentity = typeof ContextCallIdentity.infer;
export const AuthorizeContextCall = ContextSocketIdentity.merge({
  "+": "reject",
  callId: ContextId,
  requestEnvelopeBytes: type("number.integer > 0").atMost(
    MAX_CONTEXT_CALL_BYTES,
  ),
});
export type AuthorizeContextCall = typeof AuthorizeContextCall.infer;

export const ContextCallAuthorization = ContextCallIdentity.merge({
  "+": "reject",
  kind: "'context_call_authorized'",
  grant: ContextSocketGrant,
  authorizedAt: "string.date.iso",
  expiresAt: "string.date.iso",
  remainingMs: CallRemaining,
});
export type ContextCallAuthorization = typeof ContextCallAuthorization.infer;
export const ContextCallSettlement = ContextCallIdentity.merge({
  "+": "reject",
  kind: "'context_settled'",
  grant: ContextSocketGrant,
  remainingMs: CallRemaining,
});
export type ContextCallSettlement = typeof ContextCallSettlement.infer;

export const CloseContext = ContextSocketIdentity.merge({
  "+": "reject",
  kind: "'close_socket'",
}).or(ContextCallIdentity.merge({ "+": "reject", kind: "'cancel_call'" }));
export type CloseContext = typeof CloseContext.infer;
export const ContextClosed = ContextSocketIdentity.merge({
  "+": "reject",
  kind: "'context_closed'",
}).or(
  ContextCallIdentity.merge({
    "+": "reject",
    kind: "'context_call_cancelled'",
  }),
);
export type ContextClosed = typeof ContextClosed.infer;

const CallEcho = ContextCallIdentity.merge({
  "+": "reject",
  requestDigest: HexSha256,
  deadlineToken: ContextId,
});
export const ContextClientFrame = ContextSocketIdentity.merge({
  "+": "reject",
  version: "1",
  kind: "'context_ready'",
})
  .or(
    CallEcho.merge({
      "+": "reject",
      version: "1",
      kind: "'context_result'",
      result: LocalOwnerContextResult,
    }),
  )
  .or(
    CallEcho.merge({
      "+": "reject",
      version: "1",
      kind: "'context_cancelled'",
    }),
  );
export type ContextClientFrame = typeof ContextClientFrame.infer;
export const ContextServerFrame = type({
  "+": "reject",
  version: "1",
  kind: "'context_connected'",
  authority: ContextSocketAuthority,
})
  .or(
    CallEcho.merge({
      "+": "reject",
      version: "1",
      kind: "'context_call'",
      remainingMs: CallRemaining,
      query: LocalOwnerContextQuery,
    }),
  )
  .or(
    ContextCallIdentity.merge({
      "+": "reject",
      version: "1",
      kind: "'context_cancel'",
    }),
  );
export type ContextServerFrame = typeof ContextServerFrame.infer;

export const ContextSocketSelection = ContextSocketIdentity.merge({
  "+": "reject",
  scope: IngestScope,
});
export type ContextSocketSelection = typeof ContextSocketSelection.infer;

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

function sameContextSource(
  left: r<LocalContextSource>,
  right: r<LocalContextSource>,
): boolean {
  return (
    sourcePartKey(left) === sourcePartKey(right) &&
    left.revisionId === right.revisionId
  );
}

function sameSearchCursor(
  left: r<LocalContextSearchCursor>,
  right: r<LocalContextSearchCursor>,
): boolean {
  return (
    sameLocalContextChat(left.chat, right.chat) &&
    left.term === right.term &&
    left.matchVersion === right.matchVersion &&
    left.fromInclusive === right.fromInclusive &&
    left.toExclusive === right.toExclusive &&
    left.throughSequence === right.throughSequence &&
    left.order === right.order &&
    left.lastSequence === right.lastSequence &&
    left.lastSourceTimeOrder === right.lastSourceTimeOrder
  );
}

function validContextRow(
  row: r<LocalContextFound | LocalContextDeleted>,
  chat: r<LocalContextChat>,
  through: string,
): boolean {
  return (
    sameLocalContextChat(row.source.chat, chat) &&
    BigInt(row.sequence) <= BigInt(through) &&
    (row.status !== "found" ||
      row.replyTo === null ||
      sameLocalContextChat(row.replyTo.chat, chat))
  );
}

export function assertLocalContextResult(
  network: SourceNetworkValue,
  query: r<LocalOwnerContextQuery>,
  result: re<LocalOwnerContextResult>,
): LocalOwnerContextResult {
  if (
    result.connectionId !== query.connectionId ||
    result.generation !== query.generation ||
    result.accountId !== query.accountId ||
    !sameLocalContextChat(result.chat, query.chat) ||
    result.requestedThroughSequence !== query.throughSequence ||
    result.kind !== query.kind ||
    (result.kind === "local_neighbors" &&
      (query.kind !== "local_neighbors" ||
        !sameContextSource(result.anchor, query.anchor) ||
        result.direction !== query.direction)) ||
    (result.kind === "local_offset" &&
      (query.kind !== "local_offset" ||
        !sameContextSource(result.anchor, query.anchor) ||
        result.offset !== query.offset ||
        result.limit !== query.limit)) ||
    (result.kind === "local_date" &&
      (query.kind !== "local_date" ||
        result.date !== query.date ||
        result.timeZone !== query.timeZone ||
        result.limit !== query.limit)) ||
    (result.kind === "local_date_range" &&
      (query.kind !== "local_date_range" ||
        result.fromInclusive !== query.fromInclusive ||
        result.toExclusive !== query.toExclusive ||
        result.limit !== query.limit)) ||
    (result.kind === "local_search" &&
      result.status === "ok" &&
      (query.kind !== "local_search" ||
        result.term !== query.term ||
        result.matchVersion !== query.matchVersion ||
        result.limit !== query.limit ||
        !(
          (result.requestedCursor === null && query.cursor === null) ||
          (result.requestedCursor !== null &&
            query.cursor !== null &&
            sameSearchCursor(result.requestedCursor, query.cursor))
        ) ||
        "fromInclusive" in result !== (query.fromInclusive !== undefined) ||
        "toExclusive" in result !== (query.toExclusive !== undefined) ||
        ("fromInclusive" in result &&
          result.fromInclusive !== query.fromInclusive) ||
        ("toExclusive" in result && result.toExclusive !== query.toExclusive)))
  )
    throw new Error("Native local context echo mismatch");
  const matchesScope =
    query.chat.network === network && query.chat.accountId === query.accountId;
  if (
    (result.status === "scope_mismatch") === matchesScope ||
    (result.status === "changed" && query.throughSequence === null)
  )
    throw new Error("Native local context scope mismatch");
  if (result.status !== "ok") return result;
  if (
    query.chat.network !== network ||
    query.chat.accountId !== query.accountId ||
    (query.throughSequence !== null &&
      query.throughSequence !== result.throughSequence)
  )
    throw new Error("Native local context scope mismatch");
  if (result.kind === "local_search" && query.kind === "local_search") {
    const hasRange = query.fromInclusive !== undefined;
    const from =
      query.fromInclusive === undefined
        ? null
        : localContextTimeOrder(query.fromInclusive);
    const to =
      query.toExclusive === undefined
        ? null
        : localContextTimeOrder(query.toExclusive);
    if (
      hasRange !== (from !== null) ||
      hasRange !== (to !== null) ||
      result.scannedCandidateCount < result.hits.length ||
      result.hits.length > query.limit ||
      result.scannedCandidateCount > 256 ||
      result.scanComplete !== (result.nextCursor === null) ||
      (!result.scanComplete && result.scannedCandidateCount === 0) ||
      (result.throughSequence === "0" &&
        (result.scannedCandidateCount !== 0 || result.hits.length !== 0)) ||
      !(
        (result.requestedCursor === null && query.cursor === null) ||
        (result.requestedCursor !== null &&
          query.cursor !== null &&
          sameSearchCursor(result.requestedCursor, query.cursor))
      ) ||
      (query.cursor !== null &&
        query.cursor.throughSequence !== result.throughSequence)
    )
      throw new Error("Native local context search progress mismatch");

    const requested = query.cursor;
    let previousSequence = requested?.lastSequence ?? "0";
    let previousTime = requested?.lastSourceTimeOrder ?? null;
    const sequences = new Set<string>();
    if (requested !== null) sequences.add(requested.lastSequence);
    for (const hit of result.hits) {
      if (
        !validContextRow(hit, query.chat, result.throughSequence) ||
        hit.status !== "found" ||
        !hit.text.includes(query.term) ||
        sequences.has(hit.sequence)
      )
        throw new Error("Native local context search hit mismatch");
      if (hasRange) {
        if (
          result.kind !== "local_search" ||
          from === null ||
          to === null ||
          !("sourceTimeOrder" in hit) ||
          hit.sourceTimeOrder !== localContextTimeOrder(hit.eventSourceTime) ||
          hit.sourceTimeOrder < from ||
          hit.sourceTimeOrder >= to ||
          (previousTime !== null &&
            (hit.sourceTimeOrder < previousTime ||
              (hit.sourceTimeOrder === previousTime &&
                BigInt(hit.sequence) <= BigInt(previousSequence))))
        )
          throw new Error("Native local context search order mismatch");
        previousTime = hit.sourceTimeOrder;
      } else if (BigInt(hit.sequence) <= BigInt(previousSequence)) {
        throw new Error("Native local context search order mismatch");
      }
      previousSequence = hit.sequence;
      sequences.add(hit.sequence);
    }

    const next = result.nextCursor;
    if (next !== null) {
      const nextTime = next.lastSourceTimeOrder;
      const requestedTime = requested?.lastSourceTimeOrder ?? null;
      const advancesRequest = hasRange
        ? nextTime !== null &&
          (requestedTime === null ||
            nextTime > requestedTime ||
            (nextTime === requestedTime &&
              requested !== null &&
              BigInt(next.lastSequence) > BigInt(requested.lastSequence)))
        : requested === null ||
          BigInt(next.lastSequence) > BigInt(requested.lastSequence);
      const notBeforeLastHit =
        result.hits.length === 0 ||
        (hasRange
          ? nextTime !== null &&
            previousTime !== null &&
            (nextTime > previousTime ||
              (nextTime === previousTime &&
                BigInt(next.lastSequence) >= BigInt(previousSequence)))
          : BigInt(next.lastSequence) >= BigInt(previousSequence));
      if (
        !sameLocalContextChat(next.chat, query.chat) ||
        next.term !== query.term ||
        next.matchVersion !== query.matchVersion ||
        next.fromInclusive !== from ||
        next.toExclusive !== to ||
        next.throughSequence !== result.throughSequence ||
        next.order !== (hasRange ? "source_time_sequence" : "sequence") ||
        (hasRange &&
          (from === null ||
            to === null ||
            nextTime === null ||
            nextTime < from ||
            nextTime >= to)) ||
        !advancesRequest ||
        !notBeforeLastHit
      )
        throw new Error("Native local context search cursor mismatch");
    }
  } else if (result.kind === "ids" && query.kind === "ids") {
    if (
      result.items.length !== query.sources.length ||
      result.items.some((item: r<LocalContextIdItem>, index: number) => {
        const requested = query.sources[index];
        if (!requested || !sameContextSource(item.requested, requested))
          return true;
        if (
          (requested.partId === undefined || requested.revisionId === "0") &&
          item.status !== "unavailable"
        )
          return true;
        if (item.status !== "found" && item.status !== "deleted") return false;
        if (!validContextRow(item.row, query.chat, result.throughSequence))
          return true;
        return item.row.rowKind === "event"
          ? !sameContextSource(item.row.source, requested)
          : item.row.source.messageId !== requested.messageId;
      })
    )
      throw new Error("Native local context ID mismatch");
  } else if (
    (result.kind === "local_neighbors" && query.kind === "local_neighbors") ||
    (result.kind === "local_offset" && query.kind === "local_offset")
  ) {
    if (
      query.anchor.partId === undefined ||
      query.anchor.revisionId === "0" ||
      (query.cursorSequence !== null &&
        BigInt(query.cursorSequence) > BigInt(result.throughSequence))
    )
      throw new Error("Native local context anchor mismatch");
    if (
      result.kind === "local_offset" &&
      (query.kind !== "local_offset" ||
        result.requestedCursorSequence !== query.cursorSequence)
    )
      throw new Error("Native local context cursor mismatch");
    const direction =
      query.kind === "local_neighbors"
        ? query.direction
        : query.offset < 0
          ? "before"
          : "after";
    let previous = query.cursorSequence;
    for (const row of result.rows) {
      if (
        !validContextRow(row, query.chat, result.throughSequence) ||
        sameContextSource(row.source, query.anchor) ||
        (previous !== null &&
          (direction === "before"
            ? BigInt(row.sequence) >= BigInt(previous)
            : BigInt(row.sequence) <= BigInt(previous)))
      )
        throw new Error("Native local context row mismatch");
      previous = row.sequence;
    }
    if (
      result.rows.length > query.limit ||
      (result.nextCursorSequence !== null &&
        (result.rows.length === 0 || result.nextCursorSequence !== previous))
    )
      throw new Error("Native local context cursor mismatch");
  } else if (
    (result.kind === "local_date" && query.kind === "local_date") ||
    (result.kind === "local_date_range" && query.kind === "local_date_range")
  ) {
    const from =
      result.kind === "local_date"
        ? result.fromInclusive
        : localContextTimeOrder(result.fromInclusive);
    const to =
      result.kind === "local_date"
        ? result.toExclusive
        : localContextTimeOrder(result.toExclusive);
    const requested = query.cursor;
    const echoed = result.requestedCursor;
    if (
      from >= to ||
      result.rows.length > query.limit ||
      (requested === null) !== (echoed === null) ||
      (requested !== null &&
        echoed !== null &&
        (requested.sequence !== echoed.sequence ||
          requested.sourceTimeOrder !== echoed.sourceTimeOrder ||
          requested.fromInclusive !== echoed.fromInclusive ||
          requested.toExclusive !== echoed.toExclusive)) ||
      (requested !== null &&
        (requested.fromInclusive !== from || requested.toExclusive !== to)) ||
      (result.kind === "local_date" &&
        query.kind === "local_date" &&
        result.requestedCursor !== null &&
        (result.requestedCursor.date !== query.date ||
          result.requestedCursor.timeZone !== query.timeZone))
    )
      throw new Error("Native local context cursor mismatch");
    let previousKey = requested?.sourceTimeOrder ?? null;
    let previousSequence = requested?.sequence ?? null;
    const sequences = new Set<string>();
    if (requested !== null) sequences.add(requested.sequence);
    for (const row of result.rows) {
      if (
        !validContextRow(row, query.chat, result.throughSequence) ||
        sequences.has(row.sequence) ||
        row.sourceTimeOrder !== localContextTimeOrder(row.eventSourceTime) ||
        row.sourceTimeOrder < from ||
        row.sourceTimeOrder >= to ||
        (previousKey !== null &&
          (row.sourceTimeOrder < previousKey ||
            (row.sourceTimeOrder === previousKey &&
              previousSequence !== null &&
              BigInt(row.sequence) <= BigInt(previousSequence))))
      )
        throw new Error("Native local context row mismatch");
      previousKey = row.sourceTimeOrder;
      previousSequence = row.sequence;
      sequences.add(row.sequence);
    }
    const next = result.nextCursor;
    if (
      next !== null &&
      (result.rows.length === 0 ||
        next.sourceTimeOrder !== previousKey ||
        next.sequence !== previousSequence ||
        next.fromInclusive !== from ||
        next.toExclusive !== to ||
        (result.kind === "local_date" &&
          query.kind === "local_date" &&
          result.nextCursor !== null &&
          (result.nextCursor.date !== query.date ||
            result.nextCursor.timeZone !== query.timeZone)))
    )
      throw new Error("Native local context cursor mismatch");
  }
  return result;
}
