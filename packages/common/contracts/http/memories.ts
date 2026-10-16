import { type } from "arktype";
import {
  GROUP_PAGE_DEFAULT,
  GROUP_PAGE_MAX,
  MEMORY_PAGE_DEFAULT,
  MEMORY_PAGE_MAX,
  MEMORY_SEARCH_QUERY_MAX_LENGTH,
} from "../limits";
import {
  CanonicalUtcInstant,
  MAX_MEMORY_SOURCE_REFS,
  MemoryContent,
} from "../memory";
import { ChatKey } from "../primitives";
import {
  MAX_OPAQUE_ID_LENGTH,
  OpaqueId,
  SafeNonnegativeRevision,
} from "../source";
import { Unauthenticated } from "./errors";

// Memory browsing (C17, C31, C33): an owner reads one of their chats'
// memories, and a group member reads one assignment's shared memories, newest
// first by when their evidence was sent. Every memory carries its status:
// superseded ones link their replacements and invalidated ones their reasons.

const SafeInteger = String.raw`(0|[1-9]\d{0,15})`;
const Instant = String.raw`(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)`;
// A memory's place in the newest-first order: `${sourceStartAt}.${recordedAt}.${id}`.
const POSITION = `${Instant}\\.${SafeInteger}\\.([^]+)`;
const OWNER_CURSOR = new RegExp(`^${POSITION}$`);
// A group page also binds the access epoch it was read under: `${accessEpoch}.${position}`.
const GROUP_CURSOR = new RegExp(`^${SafeInteger}\\.${POSITION}$`);
// The server writes `${accessEpoch}.${createdAt}.${assignmentId}`; clients pass it back unread.
const ASSIGNMENT_CURSOR = new RegExp(
  `^${SafeInteger}\\.${SafeInteger}\\.([^]+)$`,
);
const CURSOR_MAX_LENGTH = 64 + MAX_OPAQUE_ID_LENGTH;

const PageLimit = (max: number) =>
  type("string.numeric.parse").narrow(
    (value) => Number.isInteger(value) && value >= 1 && value <= max,
  );
const OwnerCursor = type("string")
  .atMostLength(CURSOR_MAX_LENGTH)
  .matching(OWNER_CURSOR);
const GroupCursor = type("string")
  .atMostLength(CURSOR_MAX_LENGTH)
  .matching(GROUP_CURSOR);
const AssignmentCursor = type("string")
  .atMostLength(CURSOR_MAX_LENGTH)
  .matching(ASSIGNMENT_CURSOR);

/** A memory's position, or undefined when a part is out of range. */
function position(instant: string, recorded: string, id: string) {
  const recordedAt = Number(recorded);
  return CanonicalUtcInstant.allows(instant) &&
    Number.isSafeInteger(recordedAt) &&
    OpaqueId.allows(id)
    ? { sourceStartAt: instant, recordedAt, id }
    : undefined;
}

const ParsedOwnerCursor = OwnerCursor.pipe((text, context) => {
  const [, instant, recorded, id] = OWNER_CURSOR.exec(text)!;
  return position(instant!, recorded!, id!) ?? context.error("a memory cursor");
});
const ParsedGroupCursor = GroupCursor.pipe((text, context) => {
  const [, epoch, instant, recorded, id] = GROUP_CURSOR.exec(text)!;
  const accessEpoch = Number(epoch);
  const at = position(instant!, recorded!, id!);
  return at !== undefined && Number.isSafeInteger(accessEpoch)
    ? { accessEpoch, ...at }
    : context.error("a group memory cursor");
});
const ParsedAssignmentCursor = AssignmentCursor.pipe((text, context) => {
  const [, epoch, created, assignmentId] = ASSIGNMENT_CURSOR.exec(text)!;
  const accessEpoch = Number(epoch);
  const createdAt = Number(created);
  return Number.isSafeInteger(accessEpoch) &&
    Number.isSafeInteger(createdAt) &&
    OpaqueId.allows(assignmentId)
    ? { accessEpoch, createdAt, assignmentId: assignmentId! }
    : context.error("an assignment cursor");
});

/** `GET /v2/memories?chatKey=&cursor=&limit=`: one of the caller's chats. */
export const OwnerMemoriesPage = type({
  "+": "reject",
  chatKey: ChatKey,
  "cursor?": ParsedOwnerCursor,
  limit: PageLimit(MEMORY_PAGE_MAX).default(String(MEMORY_PAGE_DEFAULT)),
});
export type OwnerMemoriesPage = typeof OwnerMemoriesPage.infer;

/**
 * `GET /v2/memories/search?q=&chatKey=&limit=`: the caller's active memories
 * of one chat that best match typed text, by meaning and by its words (C105).
 */
export const MemorySearchQuery = type({
  "+": "reject",
  q: type("string")
    .atLeastLength(1)
    .atMostLength(MEMORY_SEARCH_QUERY_MAX_LENGTH),
  chatKey: ChatKey,
  limit: PageLimit(MEMORY_PAGE_MAX).default(String(MEMORY_PAGE_DEFAULT)),
});
export type MemorySearchQuery = typeof MemorySearchQuery.infer;

/** `GET /v2/groups/{groupId}/assignments?cursor=&limit=`: the chats members share, newest first. */
export const SharedAssignmentsPage = type({
  "+": "reject",
  "cursor?": ParsedAssignmentCursor,
  limit: PageLimit(GROUP_PAGE_MAX).default(String(GROUP_PAGE_DEFAULT)),
});
export type SharedAssignmentsPage = typeof SharedAssignmentsPage.infer;

export const GroupMemoriesParams = type({
  "+": "reject",
  groupId: OpaqueId,
  assignmentId: OpaqueId,
});

/** `GET /v2/groups/{groupId}/assignments/{assignmentId}/memories?cursor=&limit=`. */
export const GroupMemoriesPage = type({
  "+": "reject",
  "cursor?": ParsedGroupCursor,
  limit: PageLimit(MEMORY_PAGE_MAX).default(String(MEMORY_PAGE_DEFAULT)),
});
export type GroupMemoriesPage = typeof GroupMemoriesPage.infer;

const InvalidationReason = type(
  "'source_deleted' | 'source_edited' | 'user_deleted'",
);

/**
 * A memory's history (C31, C33): `active`; `superseded` by the memories in
 * `supersededBy`; or `invalidated` for `reasons`, whether or not it was also
 * superseded. Ordinary retrieval reads active memories only.
 */
const MemoryHistory = {
  status: "'active' | 'superseded' | 'invalidated'",
  supersededBy: OpaqueId.array(),
  reasons: InvalidationReason.array().atMostLength(3),
} as const;

const MemoryShape = {
  "+": "reject",
  id: OpaqueId,
  /** Derived memory text, never a raw message. */
  text: MemoryContent,
  sourceStartAt: CanonicalUtcInstant,
  sourceEndAt: CanonicalUtcInstant,
  /** When the memory was committed, in epoch milliseconds. */
  recordedAt: SafeNonnegativeRevision,
  ...MemoryHistory,
} as const;

/** The owner's view of a memory: its speaker and subject refs (`sender_ref` digests of the chat) and citations' revisions. */
const OwnerFields = {
  speakerRef: OpaqueId.or("null"),
  subjectRef: OpaqueId.or("null"),
  citations: type({
    "+": "reject",
    sourceMessageId: OpaqueId,
    revision: OpaqueId,
    sentAt: CanonicalUtcInstant,
  })
    .array()
    .atMostLength(MAX_MEMORY_SOURCE_REFS),
} as const;

/** The owner's own memory, with its speaker and subject refs. */
const OwnerMemory = type({ ...MemoryShape, ...OwnerFields });

/** A memory a search found: active, so it carries no history. */
const FoundMemory = type({
  "+": "reject",
  id: OpaqueId,
  /** Derived memory text, never a raw message. */
  text: MemoryContent,
  sourceStartAt: CanonicalUtcInstant,
  sourceEndAt: CanonicalUtcInstant,
  ...OwnerFields,
});

/**
 * Another member's shared memory. Citations carry source message ids and
 * times only: the messages stay on their owner's device, and a citation
 * reveals no one's original conversation.
 */
const SharedMemory = type({
  ...MemoryShape,
  citations: type({
    "+": "reject",
    sourceMessageId: OpaqueId,
    sentAt: CanonicalUtcInstant,
  })
    .array()
    .atMostLength(MAX_MEMORY_SOURCE_REFS),
});

export const OwnerMemoriesResult = type({
  "+": "reject",
  kind: "'memories'",
  items: OwnerMemory.array().atMostLength(MEMORY_PAGE_MAX),
  next: OwnerCursor.or("null"),
})
  // One branch per kind, so `parseResponse` reads a kind a newer server adds as `unsupported` (AP-11).
  .or({ "+": "reject", kind: "'tenant_unavailable'" })
  .or(Unauthenticated);
export type OwnerMemoriesResult = typeof OwnerMemoriesResult.infer;

/**
 * The best matches first. A query with nothing to search for (only
 * punctuation or symbols) finds nothing; `search_unavailable` means the query
 * could not be embedded just now, and the client may ask again.
 */
export const MemorySearchResult = type({
  "+": "reject",
  kind: "'memories'",
  items: FoundMemory.array().atMostLength(MEMORY_PAGE_MAX),
})
  .or({ "+": "reject", kind: "'tenant_unavailable'" })
  .or({ "+": "reject", kind: "'search_unavailable'" })
  .or(Unauthenticated);
export type MemorySearchResult = typeof MemorySearchResult.infer;

/** A chat or Select All one member shares with the group; its chats are never named to others. */
export const SharedAssignmentsResult = type({
  "+": "reject",
  kind: "'assignments'",
  accessEpoch: SafeNonnegativeRevision,
  items: type({
    "+": "reject",
    assignmentId: OpaqueId,
    memberTenantId: OpaqueId,
    mode: "'chat' | 'select_all'",
    assignedAt: SafeNonnegativeRevision,
  })
    .array()
    .atMostLength(GROUP_PAGE_MAX),
  next: AssignmentCursor.or("null"),
})
  .or({ "+": "reject", kind: "'not_authorized'" })
  .or({ "+": "reject", kind: "'access_changed'" })
  .or(Unauthenticated);
export type SharedAssignmentsResult = typeof SharedAssignmentsResult.infer;

/**
 * One page of an assignment's memories, read under `accessEpoch`. A cursor
 * from another epoch, or an access change while the page was read, answers
 * `access_changed` and the client starts again; `not_found` is an
 * assignment the group does not share (removed, or never in the group).
 */
export const GroupMemoriesResult = type({
  "+": "reject",
  kind: "'memories'",
  accessEpoch: SafeNonnegativeRevision,
  items: SharedMemory.array().atMostLength(MEMORY_PAGE_MAX),
  next: GroupCursor.or("null"),
})
  .or({ "+": "reject", kind: "'not_authorized'" })
  .or({ "+": "reject", kind: "'not_found'" })
  .or({ "+": "reject", kind: "'access_changed'" })
  .or({ "+": "reject", kind: "'tenant_unavailable'" })
  .or(Unauthenticated);
export type GroupMemoriesResult = typeof GroupMemoriesResult.infer;

export const InvalidMemoriesRequest = type({
  "+": "reject",
  kind: "'invalid_request'",
});
export type InvalidMemoriesRequest = typeof InvalidMemoriesRequest.infer;
