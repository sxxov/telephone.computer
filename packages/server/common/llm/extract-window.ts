import { MAX_COMMIT_MEMORIES } from "@common/contracts/limits";
import {
  CALENDAR_TIME_ZONE_PATTERN,
  MAX_CALENDAR_CANDIDATES,
  MAX_MEMORY_CONTENT_BYTES,
  MAX_MEMORY_SOURCE_REFS,
  MAX_MEMORY_SUPERSESSIONS,
} from "@common/contracts/memory";
import { MAX_OPAQUE_ID_LENGTH } from "@common/contracts/source";
import { type } from "arktype";

// One window's memories (P2-05): 0..k memories, each with its citations, its speaker and
// subject (P3-04), supersessions and calendar entries, ported from the one-candidate
// legacy/packages/memory/src/openai-extraction.ts. The memory module validates each memory: its
// contract, citations, attribution, supersessions and calendar.

const DATE_PATTERN = "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$";
const INSTANT_PATTERN =
  "^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\\.[0-9]{3}Z$";
const TIME_ZONE_MAX_LENGTH = 100;

const OpaqueIdSchema = {
  type: "string",
  minLength: 1,
  maxLength: MAX_OPAQUE_ID_LENGTH,
} as const;
const NullableIdSchema = { anyOf: [OpaqueIdSchema, { type: "null" }] } as const;
const DateSchema = { type: "string", pattern: DATE_PATTERN } as const;
const InstantSchema = { type: "string", pattern: INSTANT_PATTERN } as const;

const CalendarSchema = {
  anyOf: [
    {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["date"] },
        previousEntryId: NullableIdSchema,
        fromDate: DateSchema,
        toDate: DateSchema,
      },
      required: ["kind", "previousEntryId", "fromDate", "toDate"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["instant", "range"] },
        previousEntryId: NullableIdSchema,
        fromAt: InstantSchema,
        toAt: InstantSchema,
        timeZone: {
          type: "string",
          minLength: 1,
          maxLength: TIME_ZONE_MAX_LENGTH,
          pattern: CALENDAR_TIME_ZONE_PATTERN,
        },
        timeZoneSourceRefId: OpaqueIdSchema,
      },
      required: [
        "kind",
        "previousEntryId",
        "fromAt",
        "toAt",
        "timeZone",
        "timeZoneSourceRefId",
      ],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["cancel"] },
        previousEntryId: OpaqueIdSchema,
      },
      required: ["kind", "previousEntryId"],
      additionalProperties: false,
    },
  ],
} as const;

const MemorySchema = {
  type: "object",
  properties: {
    content: {
      type: "string",
      minLength: 1,
      maxLength: MAX_MEMORY_CONTENT_BYTES,
    },
    sourceRefIds: {
      type: "array",
      items: OpaqueIdSchema,
      minItems: 1,
      maxItems: MAX_MEMORY_SOURCE_REFS,
    },
    // A participant ref; strict outputs make every field required, so no subject is null.
    speakerRef: OpaqueIdSchema,
    subjectRef: NullableIdSchema,
    supersedesIds: {
      type: "array",
      items: OpaqueIdSchema,
      maxItems: MAX_MEMORY_SUPERSESSIONS,
    },
    calendar: {
      type: "array",
      maxItems: MAX_CALENDAR_CANDIDATES,
      items: CalendarSchema,
    },
  },
  required: [
    "content",
    "sourceRefIds",
    "speakerRef",
    "subjectRef",
    "supersedesIds",
    "calendar",
  ],
  additionalProperties: false,
} as const;

// The input's `maxMemories` asks for fewer; a window's commit holds at most MAX_COMMIT_MEMORIES.
export const EXTRACT_WINDOW_SCHEMA = {
  type: "object",
  properties: {
    memories: {
      type: "array",
      maxItems: MAX_COMMIT_MEMORIES,
      items: MemorySchema,
    },
  },
  required: ["memories"],
  additionalProperties: false,
} as const;

const Id = type("string > 0").atMostLength(MAX_OPAQUE_ID_LENGTH);
const CalendarDate = type("string").matching(new RegExp(DATE_PATTERN));
const Instant = type("string").matching(new RegExp(INSTANT_PATTERN));
const DateEntry = type({
  "+": "reject",
  kind: "'date'",
  previousEntryId: Id.or("null"),
  fromDate: CalendarDate,
  toDate: CalendarDate,
});
const TimedEntry = type({
  "+": "reject",
  kind: "'instant' | 'range'",
  previousEntryId: Id.or("null"),
  fromAt: Instant,
  toAt: Instant,
  timeZone: type("string > 0")
    .atMostLength(TIME_ZONE_MAX_LENGTH)
    .matching(new RegExp(CALENDAR_TIME_ZONE_PATTERN)),
  timeZoneSourceRefId: Id,
});
const CancelEntry = type({
  "+": "reject",
  kind: "'cancel'",
  previousEntryId: Id,
});
const Candidate = type({
  "+": "reject",
  content: type("string > 0").atMostLength(MAX_MEMORY_CONTENT_BYTES),
  sourceRefIds: Id.array()
    .atLeastLength(1)
    .atMostLength(MAX_MEMORY_SOURCE_REFS),
  speakerRef: Id,
  subjectRef: Id.or("null"),
  supersedesIds: Id.array().atMostLength(MAX_MEMORY_SUPERSESSIONS),
  calendar: DateEntry.or(TimedEntry)
    .or(CancelEntry)
    .array()
    .atMostLength(MAX_CALENDAR_CANDIDATES),
});
const ExtractWindowOutput = type({
  "+": "reject",
  memories: Candidate.array().atMostLength(MAX_COMMIT_MEMORIES),
});

export type ExtractWindowOutput = typeof ExtractWindowOutput.infer;
/** One extracted memory as the model wrote it; the memory module checks its contract. */
export type ExtractedMemory = ExtractWindowOutput["memories"][number];

// The response body is already bounded (LLM_MAX_RESPONSE_BYTES); this checks the shape.
export function parseExtractWindow(
  _text: string,
  decoded: unknown,
): ExtractWindowOutput | undefined {
  const parsed = ExtractWindowOutput(decoded);
  return parsed instanceof type.errors ? undefined : parsed;
}
