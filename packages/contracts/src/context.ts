import { type } from "arktype";
import { IngestScope } from "./control.js";
import { IngestSocketGrant } from "./ingest.js";
import { HexSha256 } from "./upload.js";

import {
  LocalSourceInstanceId,
  SourceNetwork,
  sourcePartKey,
  type SourceNetwork as SourceNetworkValue,
} from "./source.js";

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

export const MAX_CONTEXT_CALL_BYTES = 16_384;
export const MAX_CONTEXT_RESULT_BYTES = 81_920;
export const MAX_CONTEXT_CALLS = 8;
export const CONTEXT_CALL_RESERVED_BYTES =
  MAX_CONTEXT_CALL_BYTES + MAX_CONTEXT_RESULT_BYTES;
export const MAX_CONTEXT_CALL_MS = 5000;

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
        result.direction !== query.direction))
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
  if (result.kind === "ids" && query.kind === "ids") {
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
    result.kind === "local_neighbors" &&
    query.kind === "local_neighbors"
  ) {
    if (
      query.anchor.partId === undefined ||
      query.anchor.revisionId === "0" ||
      (query.cursorSequence !== null &&
        BigInt(query.cursorSequence) > BigInt(result.throughSequence))
    )
      throw new Error("Native local context anchor mismatch");
    let previous = query.cursorSequence;
    for (const row of result.rows) {
      if (
        !validContextRow(row, query.chat, result.throughSequence) ||
        sameContextSource(row.source, query.anchor) ||
        (previous !== null &&
          (query.direction === "before"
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
  }
  return result;
}
