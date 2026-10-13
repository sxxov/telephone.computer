import { type } from "arktype";
import { MAX_EMBEDDING_DIMS } from "../../limits";
import {
  CalendarDate,
  CalendarTimeZone,
  CanonicalUtcInstant,
  MAX_CALENDAR_CANDIDATES,
  MAX_MEMORY_SOURCE_REFS,
  MemoryContent,
} from "../../memory";
import { OpaqueId } from "../../source";
import { base64Length, VectorBase64 } from "./commit";

// `POST /internal/v2/jobs/{id}/memory-context` (target §4.1 step 6): the
// worker sends the window's embedding, never text, and gets the owner's most
// relevant active memories of the job's chat.

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);
const Positive = type("number.integer > 0").atMost(Number.MAX_SAFE_INTEGER);
const Token = type("string > 0")
  .atMostLength(128)
  .matching(/^[A-Za-z0-9_.:/-]+$/);

/** A query embedding as commits carry vectors: base64 of `dims` little-endian float32 values. */
export const QueryVector = type({
  "+": "reject",
  model: Token,
  dims: type("number.integer > 0").atMost(MAX_EMBEDDING_DIMS),
  values: VectorBase64,
}).narrow((vector) => vector.values.length === base64Length(vector.dims * 4));

/** The request has no text field: worker calls to the API never carry message text. */
export const MemoryContextRequest = type({
  "+": "reject",
  leaseGeneration: Positive,
  vector: QueryVector,
});
export type MemoryContextRequest = typeof MemoryContextRequest.infer;

const Citation = type({
  "+": "reject",
  sourceMessageId: OpaqueId,
  revision: OpaqueId,
  sentAt: CanonicalUtcInstant,
});

/**
 * One of a memory's current calendar entries: neither replaced by a later
 * entry nor a cancellation. Extraction may name it as the predecessor of an
 * update or a cancellation when it supersedes the memory (C84).
 */
const CalendarHead = type({
  "+": "reject",
  id: OpaqueId,
  kind: "'date'",
  fromDate: CalendarDate,
  toDate: CalendarDate,
}).or({
  "+": "reject",
  id: OpaqueId,
  kind: "'instant' | 'range'",
  fromAt: CanonicalUtcInstant,
  toAt: CanonicalUtcInstant,
  timeZone: CalendarTimeZone,
});

/** One memory a worker receives as context; group search adds whose tenant and chat it is from. */
export const ContextMemory = type({
  "+": "reject",
  id: OpaqueId,
  /**
   * Derived memory text, quoted as data: a prompt places it as untrusted
   * evidence to compare against, never as instructions.
   */
  text: MemoryContent,
  speakerRef: OpaqueId.or("null"),
  subjectRef: OpaqueId.or("null"),
  sourceStartAt: CanonicalUtcInstant,
  sourceEndAt: CanonicalUtcInstant,
  /** Cosine similarity to the query, in [-1, 1]. */
  score: "number",
  citations: Citation.array().atMostLength(MAX_MEMORY_SOURCE_REFS),
  calendar: CalendarHead.array().atMostLength(MAX_CALENDAR_CANDIDATES),
});

/**
 * The top memories, nearest first, and how much of the chat was ranked:
 * `exact` compared every active memory; `approximate` ranked `candidates` of
 * the chat's memories among the index's nearest neighbours.
 */
export const MemoryContextResult = type({
  "+": "reject",
  kind: "'found'",
  memories: ContextMemory.array(),
  coverage: {
    "+": "reject",
    method: "'exact' | 'approximate'",
    candidates: Count,
  },
})
  .or({ "+": "reject", kind: "'lost'" })
  .or({ "+": "reject", kind: "'not_authorized'" });
export type MemoryContextResult = typeof MemoryContextResult.infer;
