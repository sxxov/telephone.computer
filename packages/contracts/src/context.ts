import { type } from "arktype";

import { LocalSourceInstanceId, SourceNetwork } from "./source.js";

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

export const LocalOwnerContextQuery = type({
  "+": "reject",
  ...QueryScope,
  kind: "'ids'",
  sources: LocalContextSource.array().atLeastLength(1).atMostLength(16),
}).or(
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
);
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
  });
export type LocalOwnerContextResult = typeof LocalOwnerContextResult.infer;
