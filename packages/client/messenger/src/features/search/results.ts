import type { MemoryResult } from "../memories/results";
import type { SearchRow } from "./merge";
import type { SearchSort } from "./state";

/** A time as a number; one that cannot be read sorts as the oldest. */
function timeOf(value: string): number {
  const time = Date.parse(value);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/** The items in `sort` order: Relevance keeps the order they came in. */
function ordered<T>(
  items: readonly T[],
  sort: SearchSort,
  at: (item: T) => number,
): readonly T[] {
  if (sort === "relevance") return items;
  // A stable sort keeps equal times in the order they came in; two unreadable
  // times compare as NaN, which a sort reads as equal.
  return [...items].sort((a: T, b: T) =>
    sort === "newest" ? at(b) - at(a) : at(a) - at(b),
  );
}

/**
 * The matching messages in `sort` order. The phone's search finds messages
 * newest first and ranks none of them, so Relevance is the order it found
 * them in, which is Newest first.
 */
export function sortRows(
  rows: readonly r<SearchRow>[],
  sort: SearchSort,
): readonly r<SearchRow>[] {
  return ordered(rows, sort, (row: r<SearchRow>) =>
    timeOf(row.match.event.sentAt),
  );
}

/** The memories in `sort` order, by when their evidence was sent. */
export function sortMemories(
  memories: readonly r<MemoryResult>[],
  sort: SearchSort,
): readonly r<MemoryResult>[] {
  return ordered(memories, sort, (memory: r<MemoryResult>) =>
    timeOf(memory.at),
  );
}
