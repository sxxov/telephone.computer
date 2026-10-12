import type {
  ReadTimelineResponse,
  TimelineEvent,
} from "@common/contracts/native/read-model";

/** The loaded pages as one list, oldest first, for a bottom-anchored list. */
export function timelineEvents(
  pages: readonly r<ReadTimelineResponse>[],
): readonly r<TimelineEvent>[] {
  return pages
    .flatMap((page: r<ReadTimelineResponse>) => page.events)
    .reverse();
}
