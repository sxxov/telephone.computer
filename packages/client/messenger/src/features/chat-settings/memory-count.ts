import { queryOptions } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import { memoryKeys } from "../memories/queries";
import {
  readOwnerMemories,
  type MemoryItem,
  type MemoryPage,
} from "../memories/requests";

/**
 * How many memories one chat has: the active memories on the newest page, and
 * whether older pages exist, so a big count reads "50+" and never too high.
 */
export type MemoryTally = { readonly count: number; readonly more: boolean };

/** What the Memories row knows: still reading, not readable, or the tally. */
export type MemoryCount =
  | { readonly kind: "loading" | "failed" }
  | ({ readonly kind: "ready" } & MemoryTally);

/** The tally of a page of the person's memories; null when the page could not be read. */
function tallyOf(page: r<MemoryPage>): MemoryTally | null {
  if (page.kind !== "memories") return null;
  return {
    count: page.items.filter((item: r<MemoryItem>) => item.status === "active")
      .length,
    more: page.next !== null,
  };
}

/**
 * One chat's memory tally. It sits under the memory keys, so deleting or
 * clearing memories reads it again with every other memory screen.
 */
export function chatMemoryCountQuery(
  client: ApiClient,
  userId: string,
  chatKey: string,
) {
  return queryOptions({
    queryKey: [...memoryKeys.all(userId), "count", chatKey] as const,
    queryFn: async ({ signal }): Promise<MemoryTally | null> =>
      tallyOf(await readOwnerMemories(client, chatKey, null, signal)),
  });
}

/** The value on the Memories row: the count, "50+" when more exist; none until it is read. */
export function countValue(count: r<MemoryCount>): string | undefined {
  if (count.kind !== "ready") return undefined;
  return `${String(count.count)}${count.more ? "+" : ""}`;
}

/** Whether there is anything to clear: a count above zero, or more pages behind the first. */
export function hasMemories(count: r<MemoryCount>): boolean {
  return count.kind === "ready" && (count.count > 0 || count.more);
}

/** The confirmation's question for Clear all memories; the count is named only when it is exact. */
export function clearMessage(count: r<MemoryCount>, title: string): string {
  const tail = `from ${title} will no longer be used for suggestions.`;
  if (count.kind !== "ready" || count.more) return `The memories ${tail}`;
  if (count.count === 1) return `The memory ${tail}`;
  return `The ${String(count.count)} memories ${tail}`;
}
