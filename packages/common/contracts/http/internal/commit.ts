import { type } from "arktype";
import {
  MAX_COMMIT_INVALIDATIONS,
  MAX_COMMIT_MEMORIES,
  MAX_COMMIT_SOURCE_MESSAGES,
  MAX_COMMIT_SUGGESTIONS,
  MAX_COMMIT_USAGE_TASKS,
  MAX_EMBEDDING_DIMS,
  MAX_SUGGESTION_DEPENDENCIES,
  MAX_SUGGESTION_OPTION_LENGTH,
  SUGGESTION_OPTIONS,
} from "../../limits";
import {
  CalendarDate,
  CalendarTimeZone,
  CanonicalUtcInstant,
  ExtractionCounts,
  MAX_CALENDAR_CANDIDATES,
  MAX_MEMORY_SOURCE_REFS,
  MAX_MEMORY_SUPERSESSIONS,
  MemoryContent,
} from "../../memory";
import { ChatKey } from "../../primitives";
import { OpaqueId } from "../../source";
import { HexSha256 } from "../../upload";
import { JobProgress, TaskUsage, WindowDescriptor } from "./jobs";

// `POST /internal/v2/jobs/{id}/commit`: one window's derived results (target §5.4).
// Results carry derived text, ids and digests only, never message content.

/**
 * The result digest is SHA-256 over this domain, a NUL byte and the canonical
 * JSON of `commitResultValue(body)`: everything the tenant batch writes.
 */
export const COMMIT_RESULT_DOMAIN = "commit_result.v1";
/** A message's first revision; source changes (P2-07) name later ones. */
export const ORIGINAL_REVISION = "original";

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const Positive = type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER);
const Token = type("string > 0")
  .atMostLength(128)
  .matching(/^[A-Za-z0-9_.:/-]+$/);
const MemoryIndex = type("number.integer >= 0").lessThan(MAX_COMMIT_MEMORIES);
const SourceRef = { sourceMessageId: OpaqueId, revision: OpaqueId } as const;
const SourceIdentity = type({ "+": "reject", ...SourceRef });

/** One source message: identity, revision and digests only (target §5.2). */
const SourceMessage = type({
  "+": "reject",
  ...SourceRef,
  sentAt: CanonicalUtcInstant,
  senderRef: HexSha256,
  contentDigest: HexSha256,
});

/** A new memory; its citations and other links name it by its index in `memories`. */
const Memory = type({
  "+": "reject",
  content: MemoryContent,
  sourceStartAt: CanonicalUtcInstant,
  sourceEndAt: CanonicalUtcInstant,
  "subjectRef?": OpaqueId,
  "speakerRef?": OpaqueId,
}).narrow((memory) => memory.sourceStartAt < memory.sourceEndAt);

/** The base64 length of `bytes` bytes, with padding. */
export function base64Length(bytes: number): number {
  return 4 * Math.ceil(bytes / 3);
}
/** One vector's float32 bytes as base64; its length is checked against its `dims`. */
export const VectorBase64 = type(/^[A-Za-z0-9+/]*={0,2}$/).atMostLength(
  base64Length(MAX_EMBEDDING_DIMS * 4),
);

/**
 * The new memories' vectors, in `memories` order. Each is base64 of `dims`
 * little-endian float32 values: the `F32_BLOB` bytes the API stores, exact,
 * and less than half the size of a JSON number array.
 */
const Embeddings = type({
  "+": "reject",
  model: Token,
  dims: type("number.integer > 0").atMost(MAX_EMBEDDING_DIMS),
  vectors: VectorBase64.array().atMostLength(MAX_COMMIT_MEMORIES),
}).narrow((embeddings) =>
  embeddings.vectors.every(
    (vector) => vector.length === base64Length(embeddings.dims * 4),
  ),
);

const Citation = type({ "+": "reject", memory: MemoryIndex, ...SourceRef });
const Supersession = type({
  "+": "reject",
  memory: MemoryIndex,
  supersedesMemoryId: OpaqueId,
});
/** Every memory citing this source revision is invalidated, in the commit batch. */
const Invalidation = type({
  "+": "reject",
  ...SourceRef,
  reason: "'source_edited' | 'source_deleted'",
});

const CalendarDateEntry = type({
  "+": "reject",
  memory: MemoryIndex,
  kind: "'date'",
  previousEntryId: OpaqueId.or("null"),
  fromDate: CalendarDate,
  toDate: CalendarDate,
}).narrow((entry) => entry.fromDate < entry.toDate);
/** A timed entry cites the source that states its timezone (C86, C87). */
const CalendarTimedEntry = type({
  "+": "reject",
  memory: MemoryIndex,
  kind: "'instant' | 'range'",
  previousEntryId: OpaqueId.or("null"),
  fromAt: CanonicalUtcInstant,
  toAt: CanonicalUtcInstant,
  timeZone: CalendarTimeZone,
  timeZoneSource: SourceIdentity,
}).narrow((entry) =>
  entry.kind === "instant"
    ? entry.fromAt === entry.toAt
    : entry.fromAt < entry.toAt,
);
const CalendarCancellation = type({
  "+": "reject",
  memory: MemoryIndex,
  kind: "'cancel'",
  previousEntryId: OpaqueId,
});
const CalendarEntry =
  CalendarDateEntry.or(CalendarTimedEntry).or(CalendarCancellation);

/** A replyable incoming message of the window; its flag never clears (C47). */
const Replyable = type({ "+": "reject", sourceMessageId: OpaqueId });

/**
 * Content-free counts of a window's replyability classification (P2-06): the
 * incoming messages it classified and flagged, those it had no text for, the
 * targets the model left out, and the ids it answered that were not targets
 * (foreign) or answered twice; dropped ids are counted, never silent.
 */
export const ReplyabilityCounts = type({
  "+": "reject",
  targets: Count,
  flagged: Count,
  withoutText: Count,
  unanswered: Count,
  foreignIds: Count,
  duplicateIds: Count,
}).narrow((counts) => counts.flagged + counts.unanswered <= counts.targets);
export type ReplyabilityCounts = typeof ReplyabilityCounts.infer;

/**
 * Coverage of a group search: `owners` eligible, `ownersSearched` ranked,
 * `timedOut` ended by a deadline, `truncated` when an owner held more
 * memories than its search ranks exactly (target §6.2).
 */
const SearchCoverage = type({
  "+": "reject",
  owners: Count,
  ownersSearched: Count,
  timedOut: Count,
  truncated: "boolean",
});

/**
 * One target's options for one group (C104), in the model's order, with the
 * revisions that made them, the access epoch the group search authorized
 * them under, its coverage, and the memories they depend on (§4.2, §5.5).
 * Fewer than `SUGGESTION_OPTIONS` valid options are stored as they are.
 */
export const GeneratedOptions = type({
  "+": "reject",
  modelRev: Token,
  promptRev: Token,
  accessEpoch: Count,
  options: type({
    "+": "reject",
    text: type("string > 0").atMostLength(MAX_SUGGESTION_OPTION_LENGTH),
  })
    .array()
    .atLeastLength(1)
    .atMostLength(SUGGESTION_OPTIONS),
  coverage: SearchCoverage,
  dependencies: type({
    "+": "reject",
    ownerTenantId: Token,
    chatKey: ChatKey,
    memoryId: OpaqueId,
  })
    .array()
    .atMostLength(MAX_SUGGESTION_DEPENDENCIES),
});
export type GeneratedOptions = typeof GeneratedOptions.infer;

/**
 * Content-free counts of a window's generation (P3-06): the flagged targets
 * it generated options for, the valid options short of `SUGGESTION_OPTIONS`
 * across them, and the targets left to a read miss (no usable output, an
 * access change during the search, or past the window's bound).
 */
export const SuggestionCounts = type({
  "+": "reject",
  generated: Count,
  shortfall: Count,
  skipped: Count,
});
export type SuggestionCounts = typeof SuggestionCounts.infer;

/** Options for one replyable target of the window in the job's funding group. */
const Suggestion = GeneratedOptions.merge({
  "+": "reject",
  sourceMessageId: OpaqueId,
  groupId: Token,
});

const CommitShape = type({
  "+": "reject",
  leaseGeneration: Positive,
  fenceGeneration: Positive,
  extractionKey: HexSha256,
  resultDigest: HexSha256,
  modelRev: Token,
  promptRev: Token,
  windowRef: WindowDescriptor,
  sourceMessages: SourceMessage.array().atMostLength(
    MAX_COMMIT_SOURCE_MESSAGES,
  ),
  memories: Memory.array().atMostLength(MAX_COMMIT_MEMORIES),
  /** Required when `memories` is not empty: every new memory is indexed in its commit. */
  "embeddings?": Embeddings,
  citations: Citation.array().atMostLength(
    MAX_COMMIT_MEMORIES * MAX_MEMORY_SOURCE_REFS,
  ),
  supersessions: Supersession.array().atMostLength(
    MAX_COMMIT_MEMORIES * MAX_MEMORY_SUPERSESSIONS,
  ),
  invalidations: Invalidation.array().atMostLength(MAX_COMMIT_INVALIDATIONS),
  calendar: CalendarEntry.array().atMostLength(
    MAX_COMMIT_MEMORIES * MAX_CALENDAR_CANDIDATES,
  ),
  replyability: Replyable.array().atMostLength(MAX_COMMIT_SOURCE_MESSAGES),
  suggestions: Suggestion.array().atMostLength(MAX_COMMIT_SUGGESTIONS),
  usage: TaskUsage.array().atMostLength(MAX_COMMIT_USAGE_TASKS),
  /** What the window's extraction left out, counted for the job's summary and metrics (P2-05). */
  "extraction?": ExtractionCounts,
  /** What the window's replyability classification flagged and dropped, counted for metrics (P2-06). */
  "replyabilityCounts?": ReplyabilityCounts,
  /** What the window's suggestion generation produced and left out, counted for metrics (P3-06). */
  "suggestionCounts?": SuggestionCounts,
  /** A history job checkpoints with its progress; without it the commit completes the job. */
  "progress?": JobProgress,
});
type CommitShape = typeof CommitShape.infer;

function sourceKey(source: r<{ sourceMessageId: string; revision: string }>) {
  return JSON.stringify([source.sourceMessageId, source.revision]);
}

function distinct<T>(items: readonly T[], key: (item: T) => string): boolean {
  return new Set(items.map(key)).size === items.length;
}

function perMemory(
  items: readonly { memory: number }[],
  memories: number,
  bounds: r<{ min: number; max: number }>,
): boolean {
  const counts = new Array<number>(memories).fill(0);
  for (const item of items) {
    if (item.memory >= memories) return false;
    counts[item.memory]! += 1;
  }
  return counts.every((count) => count >= bounds.min && count <= bounds.max);
}

/** Every link names a memory of this commit, within the per-memory bounds of the legacy candidate. */
function memoriesLinked(body: r<CommitShape>): boolean {
  const count = body.memories.length;
  return (
    perMemory(body.citations, count, { min: 1, max: MAX_MEMORY_SOURCE_REFS }) &&
    perMemory(body.supersessions, count, {
      min: 0,
      max: MAX_MEMORY_SUPERSESSIONS,
    }) &&
    perMemory(body.calendar, count, { min: 0, max: MAX_CALENDAR_CANDIDATES })
  );
}

/** One vector per memory, and none without memories. */
function memoriesEmbedded(body: r<CommitShape>): boolean {
  return body.embeddings === undefined
    ? body.memories.length === 0
    : body.embeddings.vectors.length === body.memories.length;
}

/** Citations, timezone evidence and targets name source messages this commit lists. */
function sourcesListed(body: r<CommitShape>): boolean {
  const listed = new Set(body.sourceMessages.map(sourceKey));
  const ids = new Set(body.sourceMessages.map((s) => s.sourceMessageId));
  const cited = new Set(
    body.citations.map((c) => `${c.memory}:${sourceKey(c)}`),
  );
  return (
    listed.size === body.sourceMessages.length &&
    body.citations.every((citation) => listed.has(sourceKey(citation))) &&
    body.replyability.every((target) => ids.has(target.sourceMessageId)) &&
    body.calendar.every(
      (entry) =>
        (entry.kind !== "instant" && entry.kind !== "range") ||
        cited.has(`${entry.memory}:${sourceKey(entry.timeZoneSource)}`),
    )
  );
}

/** No row is listed twice, and options go only to targets flagged here. */
function entriesDistinct(body: r<CommitShape>): boolean {
  const targets = new Set(body.replyability.map((t) => t.sourceMessageId));
  const predecessors = body.calendar.flatMap((entry) =>
    entry.previousEntryId === null ? [] : [entry.previousEntryId],
  );
  return (
    distinct(body.citations, (c) => `${c.memory}:${sourceKey(c)}`) &&
    distinct(
      body.supersessions,
      (s) => `${s.memory}:${s.supersedesMemoryId}`,
    ) &&
    distinct(body.invalidations, (i) => `${sourceKey(i)}:${i.reason}`) &&
    distinct(predecessors, (id) => id) &&
    distinct(body.replyability, (t) => t.sourceMessageId) &&
    distinct(body.suggestions, (s) => `${s.groupId}:${s.sourceMessageId}`) &&
    body.suggestions.every((s) => targets.has(s.sourceMessageId)) &&
    distinct(body.usage, (u) => u.task)
  );
}

export const CommitJob = CommitShape.narrow(
  (body) =>
    memoriesLinked(body) &&
    memoriesEmbedded(body) &&
    sourcesListed(body) &&
    entriesDistinct(body),
);
export type CommitJob = typeof CommitJob.infer;

/** What the result digest covers: the commit without its lease, fence, usage, counts and progress. */
export function commitResultValue(body: r<CommitJob>) {
  return {
    extractionKey: body.extractionKey,
    modelRev: body.modelRev,
    promptRev: body.promptRev,
    windowRef: body.windowRef,
    sourceMessages: body.sourceMessages,
    memories: body.memories,
    ...(body.embeddings === undefined ? {} : { embeddings: body.embeddings }),
    citations: body.citations,
    supersessions: body.supersessions,
    invalidations: body.invalidations,
    calendar: body.calendar,
    replyability: body.replyability,
    suggestions: body.suggestions,
  };
}

/**
 * Why a source change was refused: the legacy source-change rules (P2-07),
 * and `stale_revision` for an edit older than the message's current
 * revision (P2-13).
 */
export const SourceChangeRejection = type(
  "'head_conflict' | 'parent_deleted' | 'source_time_conflict' | 'stale_revision'",
);
export type SourceChangeRejection = typeof SourceChangeRejection.infer;

/**
 * `committed`: the results were written. `already_committed`: the extraction
 * key already has a receipt, so these results were dropped and the job ended
 * with the committed ones. `stale_fence`: a newer claim took the chat's fence.
 * `lost`: the job's lease is no longer this worker's. `source_changed`: a
 * cited source message was deleted or edited after the window was read, so
 * nothing was written; the device streams the window again as it is now.
 * `source_rejected`: a `source_change` job's edit is older than the
 * message's current revision (`stale_revision`), names a deleted message
 * (`parent_deleted`) or moves its sent time (`source_time_conflict`);
 * nothing was written.
 */
export const CommitJobResult = type({ "+": "reject", kind: "'committed'" })
  .or({ "+": "reject", kind: "'already_committed'" })
  .or({ "+": "reject", kind: "'stale_fence'" })
  .or({ "+": "reject", kind: "'lost'" })
  .or({ "+": "reject", kind: "'source_changed'" })
  .or({
    "+": "reject",
    kind: "'source_rejected'",
    code: SourceChangeRejection,
  });
export type CommitJobResult = typeof CommitJobResult.infer;
