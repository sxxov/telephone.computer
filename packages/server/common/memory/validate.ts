import {
  MemoryExtractionCandidate,
  type MemoryRejectReason,
  type RejectedMemories,
} from "@common/contracts/memory";
import {
  calendarRejection,
  claimPredecessors,
  type CalendarScope,
} from "./calendar";

// Port of legacy/packages/memory/src/validate.ts, generalised from one
// candidate to the 0..k memories of one extraction call. Each memory is
// checked on its own; an invalid one is dropped and its reason counted, and
// the others stand. Every id the model writes is a ref it was shown (a
// window message, a prior memory, a calendar entry); nothing else is admitted.

/** A window message as validation sees it. */
type Evidence = {
  chatKey: string;
  sentAt: string;
  /** Whether the message is one this window processes, rather than context around it. */
  primary: boolean;
};

/** What one call's memories are checked against, keyed by the refs the call showed the model. */
export type ValidationScope = CalendarScope & {
  /** The job's chat; every citation and supersession must stay inside it. */
  chatKey: string;
  /** The window's source range [startAt, endAt): a memory cites a primary message inside it. */
  range: { startAt: string; endAt: string };
  /** The messages the call showed, by ref. */
  messages: ReadonlyMap<string, r<Evidence>>;
  /** The prior memories the call gave as context, by ref, with each one's chat. */
  memories: ReadonlyMap<string, string>;
  /** Memories this call may return; the model was asked for at most this many. */
  maxMemories: number;
};

/** A memory that passed every rule, with the source range its primary citations span. */
export type AcceptedMemory = MemoryExtractionCandidate & {
  sourceStartAt: string;
  sourceEndAt: string;
};
export type Validated = {
  accepted: AcceptedMemory[];
  rejected: RejectedMemories;
};
type Check =
  | { kind: "accepted"; memory: AcceptedMemory }
  | { kind: "rejected"; reason: MemoryRejectReason };

function rejected(reason: MemoryRejectReason): Check {
  return { kind: "rejected", reason };
}

/**
 * Every citation is a message of the call in the job's chat, and a primary
 * one is inside the window's range; at least one citation is primary. The
 * memory's own range spans its primary citations, end exclusive.
 */
function citedRange(
  candidate: r<MemoryExtractionCandidate>,
  scope: r<ValidationScope>,
): { startAt: string; endAt: string } | MemoryRejectReason {
  let first: number | undefined;
  let last: number | undefined;
  for (const ref of candidate.sourceRefIds) {
    const evidence = scope.messages.get(ref);
    if (evidence === undefined || evidence.chatKey !== scope.chatKey)
      return "citation_not_admitted";
    if (!evidence.primary) continue;
    if (
      evidence.sentAt < scope.range.startAt ||
      evidence.sentAt >= scope.range.endAt
    )
      return "citation_not_admitted";
    const at = Date.parse(evidence.sentAt);
    first = Math.min(first ?? at, at);
    last = Math.max(last ?? at, at);
  }
  if (first === undefined || last === undefined) return "no_primary_citation";
  return {
    startAt: new Date(first).toISOString(),
    endAt: new Date(last + 1).toISOString(),
  };
}

function checkMemory(
  memory: unknown,
  scope: r<ValidationScope>,
  claimed: ReadonlySet<string>,
): Check {
  if (!MemoryExtractionCandidate.allows(memory))
    return rejected("invalid_shape");
  const range = citedRange(memory, scope);
  if (typeof range === "string") return rejected(range);
  if (
    memory.supersedesIds.some(
      (ref: string) => scope.memories.get(ref) !== scope.chatKey,
    )
  )
    return rejected("invalid_supersession");
  const calendar = calendarRejection(memory, scope, claimed);
  if (calendar !== undefined) return rejected(calendar);
  return {
    kind: "accepted",
    memory: {
      content: memory.content,
      sourceRefIds: memory.sourceRefIds,
      supersedesIds: memory.supersedesIds,
      calendar: memory.calendar,
      sourceStartAt: range.startAt,
      sourceEndAt: range.endAt,
    },
  };
}

/** Adds one drop to the counts. */
function countRejection(
  counts: wr<RejectedMemories>,
  reason: MemoryRejectReason,
): void {
  counts[reason] = (counts[reason] ?? 0) + 1;
}

/**
 * Checks each memory of one call in order. A memory is dropped, with its
 * reason counted, when it breaks the memory contract, cites a message the
 * call did not show (or of another chat), cites no primary message inside
 * the window, supersedes a memory outside the given context, or breaks a
 * calendar rule; valid memories beyond `maxMemories` are dropped as
 * `over_limit`. `claimed` holds the calendar entries the window's earlier
 * memories already replaced; accepted memories add theirs.
 */
export function validateMemories(
  memories: readonly unknown[],
  scope: r<ValidationScope>,
  claimed: wr<Set<string>>,
): Validated {
  const accepted: AcceptedMemory[] = [];
  const counts: RejectedMemories = {};
  for (const memory of memories) {
    const check = checkMemory(memory, scope, claimed);
    if (check.kind === "rejected") countRejection(counts, check.reason);
    else if (accepted.length >= scope.maxMemories)
      countRejection(counts, "over_limit");
    else {
      claimPredecessors(check.memory.calendar, claimed);
      accepted.push(check.memory);
    }
  }
  return { accepted, rejected: counts };
}
