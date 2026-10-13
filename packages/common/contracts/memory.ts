import { type } from "arktype";

import { OpaqueId } from "./source";

export const MAX_MEMORY_CONTENT_BYTES = 8 * 1024;
export const MAX_MEMORY_CANDIDATE_BYTES = 64 * 1024;
export const MAX_MEMORY_SOURCE_REFS = 100;
export const MAX_MEMORY_SUPERSESSIONS = 100;
export const MAX_CALENDAR_CANDIDATES = 32;

function isGregorianDate(value: r<string>): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) {
    return false;
  }
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (year === 0) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    leap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return day <= (daysInMonth[month - 1] ?? 0);
}

export const CalendarDate = type("string").narrow(isGregorianDate);
export type CalendarDate = typeof CalendarDate.infer;

function isCanonicalUtcInstant(value: r<string>): boolean {
  if (
    !/^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/.test(value)
  ) {
    return false;
  }
  return isGregorianDate(value.slice(0, 10));
}

export const CanonicalUtcInstant = type("string").narrow(isCanonicalUtcInstant);
export type CanonicalUtcInstant = typeof CanonicalUtcInstant.infer;

export const CALENDAR_TIME_ZONE_PATTERN = String.raw`^(?:UTC|\+(?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00)|-(?:(?:0[1-9]|1[0-3]):[0-5][0-9]|00:(?:0[1-9]|[1-5][0-9])|14:00)|[A-Za-z0-9._+-]+(?:/[A-Za-z0-9._+-]+)+)$`;
const calendarTimeZonePattern = new RegExp(CALENDAR_TIME_ZONE_PATTERN);

function isCalendarTimeZone(value: r<string>): boolean {
  if (!calendarTimeZonePattern.test(value)) return false;
  if (!value.includes("/")) return true;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

export const CalendarTimeZone = type("string > 0")
  .atMostLength(100)
  .narrow(isCalendarTimeZone);
export type CalendarTimeZone = typeof CalendarTimeZone.infer;

const CalendarDateEntry = type({
  "+": "reject",
  kind: "'date'",
  previousEntryId: OpaqueId.or("null"),
  fromDate: CalendarDate,
  toDate: CalendarDate,
}).narrow(
  (entry: r<{ fromDate: string; toDate: string }>) =>
    entry.fromDate < entry.toDate,
);

const CalendarTimedEntry = type({
  "+": "reject",
  kind: "'instant' | 'range'",
  previousEntryId: OpaqueId.or("null"),
  fromAt: CanonicalUtcInstant,
  toAt: CanonicalUtcInstant,
  timeZone: CalendarTimeZone,
  timeZoneSourceRefId: OpaqueId,
}).narrow(
  (entry: r<{ kind: "instant" | "range"; fromAt: string; toAt: string }>) =>
    entry.kind === "instant"
      ? entry.fromAt === entry.toAt
      : entry.fromAt < entry.toAt,
);

const CalendarCancellation = type({
  "+": "reject",
  kind: "'cancel'",
  previousEntryId: OpaqueId,
});

export const CalendarCandidate =
  CalendarDateEntry.or(CalendarTimedEntry).or(CalendarCancellation);
export type CalendarCandidate = typeof CalendarCandidate.infer;

function hasUniqueIds(values: r<readonly OpaqueId[]>): boolean {
  const seen = new Set<OpaqueId>();
  for (const value of values) {
    if (seen.has(value)) return false;
    seen.add(value);
  }
  return true;
}

function hasUniqueCalendarPredecessors(
  candidates: r<readonly CalendarCandidate[]>,
): boolean {
  const seen = new Set<OpaqueId>();
  for (const candidate of candidates) {
    const predecessorId = candidate.previousEntryId;
    if (predecessorId === null) continue;
    if (seen.has(predecessorId)) return false;
    seen.add(predecessorId);
  }
  return true;
}

export const MemoryContent = type("string")
  .atMostLength(MAX_MEMORY_CONTENT_BYTES)
  .narrow(
    (content: r<string>) =>
      content.trim().length > 0 &&
      new TextEncoder().encode(content).byteLength <= MAX_MEMORY_CONTENT_BYTES,
  );

const MemoryExtractionCandidateShape = type({
  "+": "reject",
  content: MemoryContent,
  sourceRefIds: OpaqueId.array()
    .atLeastLength(1)
    .atMostLength(MAX_MEMORY_SOURCE_REFS),
  supersedesIds: OpaqueId.array().atMostLength(MAX_MEMORY_SUPERSESSIONS),
  calendar: CalendarCandidate.array().atMostLength(MAX_CALENDAR_CANDIDATES),
});

export const MemoryExtractionCandidate = MemoryExtractionCandidateShape.narrow(
  (candidate: r<typeof MemoryExtractionCandidateShape.infer>) => {
    if (
      !hasUniqueIds(candidate.sourceRefIds) ||
      !hasUniqueIds(candidate.supersedesIds) ||
      !hasUniqueCalendarPredecessors(candidate.calendar)
    ) {
      return false;
    }
    for (const operation of candidate.calendar) {
      if (operation.kind === "instant" || operation.kind === "range") {
        if (!candidate.sourceRefIds.includes(operation.timeZoneSourceRefId))
          return false;
      }
    }
    const serialized = JSON.stringify(candidate);
    return (
      serialized !== undefined &&
      new TextEncoder().encode(serialized).byteLength <=
        MAX_MEMORY_CANDIDATE_BYTES
    );
  },
);

export type MemoryExtractionCandidate = typeof MemoryExtractionCandidate.infer;

const Count = type("number.integer >= 0").atMost(Number.MAX_SAFE_INTEGER);

/**
 * Why the memory module dropped one extracted memory (P2-05): its shape, an
 * uncited or foreign source, no citation of the window, a speaker or subject
 * who is not a participant of the window or a speaker who sent none of its
 * cited messages (P3-04), a supersession or calendar predecessor outside the
 * given context, or more memories than the call allowed. Each drop is
 * counted, never silent (AP-04).
 */
export const MEMORY_REJECT_REASONS = [
  "invalid_shape",
  "citation_not_admitted",
  "no_primary_citation",
  "attribution_not_admitted",
  "invalid_supersession",
  "calendar_not_admitted",
  "over_limit",
] as const;
export type MemoryRejectReason = (typeof MEMORY_REJECT_REASONS)[number];

/** Dropped memories by reason; a reason with none is omitted. */
export const RejectedMemories = type({
  "+": "reject",
  "invalid_shape?": Count,
  "citation_not_admitted?": Count,
  "no_primary_citation?": Count,
  "attribution_not_admitted?": Count,
  "invalid_supersession?": Count,
  "calendar_not_admitted?": Count,
  "over_limit?": Count,
});
export type RejectedMemories = typeof RejectedMemories.infer;

/**
 * Content-free counts of what one window's extraction left out: media parts
 * media normalization gave no text, message texts it cut to the evidence
 * bound, and the memories it dropped.
 */
export const ExtractionCounts = type({
  "+": "reject",
  mediaSkipped: Count,
  textTruncated: Count,
  rejected: RejectedMemories,
});
export type ExtractionCounts = typeof ExtractionCounts.infer;
