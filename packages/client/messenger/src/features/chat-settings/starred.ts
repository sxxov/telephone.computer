import type { ReadStarredResponse } from "@common/contracts/native/message-actions";
import type { TimelineEvent } from "@common/contracts/native/read-model";

/** The starred messages of the loaded pages, newest first. */
export function starredEvents(
  pages: readonly r<ReadStarredResponse>[],
): readonly r<TimelineEvent>[] {
  return pages.flatMap((page: r<ReadStarredResponse>) => page.events);
}

/** How many starred messages the chat has, as the newest read says; null before any read. */
export function starredCount(
  pages: readonly r<ReadStarredResponse>[] | undefined,
): number | null {
  return pages?.[0]?.count ?? null;
}

/**
 * Whether the settings screen shows its Starred messages row: the source
 * takes stars (so the person can make the first), or the chat has some.
 */
export function showsStarred(
  takesStars: boolean,
  count: number | null,
): boolean {
  return count !== null && (takesStars || count > 0);
}

/** The senders whose names the starred messages need, sorted and without repeats. */
export function starredSenders(
  events: readonly r<TimelineEvent>[],
  ownId: string,
): readonly string[] {
  return [
    ...new Set(
      events
        .map((event: r<TimelineEvent>) => event.senderId)
        .filter((sender: string) => sender !== ownId),
    ),
  ].sort();
}
