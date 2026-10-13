import type { CommitJob } from "@common/contracts/http/internal/commit";
import type { CalendarCandidate } from "@common/contracts/memory";

// Calendar rules for extracted memories (C84, C86, C87), ported from
// legacy/packages/memory/src/validate.ts. The entry schema itself is the
// contracts' `CalendarCandidate` (date-only ranges keep their dates, timed
// entries name a zone and the source that states it, a cancellation names
// the entry it ends); these rules check an entry against the window.

type CommitEntry = CommitJob["calendar"][number];
type SourceIdentity = { sourceMessageId: string; revision: string };

/** What a memory's calendar entries are checked against, by the refs the model saw. */
export type CalendarScope = {
  /** The current entries of the given prior memories: entry ref → the ref of its memory. */
  heads: ReadonlyMap<string, string>;
};

/**
 * Why a memory's calendar entries cannot be committed, or undefined when they
 * can: a timed entry must cite the source that states its timezone among the
 * memory's own citations (C87), and a predecessor must be a current entry of
 * a prior memory this memory supersedes, not already replaced by another
 * memory of the window (an entry has at most one successor).
 */
export function calendarRejection(
  memory: r<{
    sourceRefIds: readonly string[];
    supersedesIds: readonly string[];
    calendar: readonly CalendarCandidate[];
  }>,
  scope: r<CalendarScope>,
  claimed: ReadonlySet<string>,
): "calendar_not_admitted" | undefined {
  for (const entry of memory.calendar) {
    if (
      (entry.kind === "instant" || entry.kind === "range") &&
      !memory.sourceRefIds.includes(entry.timeZoneSourceRefId)
    )
      return "calendar_not_admitted";
    if (entry.previousEntryId === null) continue;
    const owner = scope.heads.get(entry.previousEntryId);
    if (
      owner === undefined ||
      !memory.supersedesIds.includes(owner) ||
      claimed.has(entry.previousEntryId)
    )
      return "calendar_not_admitted";
  }
  return undefined;
}

/** Records the predecessors an accepted memory replaces, so no later memory replaces them again. */
export function claimPredecessors(
  calendar: readonly r<CalendarCandidate>[],
  claimed: wr<Set<string>>,
): void {
  for (const entry of calendar)
    if (entry.previousEntryId !== null) claimed.add(entry.previousEntryId);
}

/** How refs the model saw resolve to stored identities. */
export type CalendarRefs = {
  /** A prior calendar entry's ref → its id. */
  entry: (ref: string) => string;
  /** A window message's ref → its source identity. */
  source: (ref: string) => SourceIdentity;
};

/** One accepted entry as the commit carries it, for the memory at `memory` in the commit. */
export function commitEntry(
  entry: r<CalendarCandidate>,
  memory: number,
  refs: r<CalendarRefs>,
): CommitEntry {
  const previousEntryId =
    entry.previousEntryId === null ? null : refs.entry(entry.previousEntryId);
  switch (entry.kind) {
    case "date":
      return {
        memory,
        kind: "date",
        previousEntryId,
        fromDate: entry.fromDate,
        toDate: entry.toDate,
      };
    case "cancel":
      return { memory, kind: "cancel", previousEntryId: previousEntryId! };
    case "instant":
    case "range":
      return {
        memory,
        kind: entry.kind,
        previousEntryId,
        fromAt: entry.fromAt,
        toAt: entry.toAt,
        timeZone: entry.timeZone,
        timeZoneSource: refs.source(entry.timeZoneSourceRefId),
      };
  }
}
