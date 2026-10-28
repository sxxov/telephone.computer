import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { ReadModelCache } from "../../native/cache";
import type { TimelinePages } from "../../native/queries";
import { readModelKeys, type ReadConnection } from "../../native/read-model";

/**
 * Whether a chat's first page of messages is in the cache: read, not being read. A chat opened again has it, and its
 * conversation is drawn on the push's first frame with no skeleton (OWN-6, the art director's option C).
 */
export function timelineInHand(
  cache: r<Pick<ReadModelCache, "getQueryData">>,
  target: r<{ connection: ReadConnection; chatKey: string }>,
): boolean {
  return (
    cache.getQueryData(
      readModelKeys.timeline(target.connection, target.chatKey),
    ) !== undefined
  );
}

/**
 * A message the chat's loaded pages already hold, by its id: null when no page has it. The words of a message the timeline
 * shows are on the phone and in the cache, so a screen that reads it again (Select text) draws them at once while the read
 * confirms them (C146).
 */
export function eventInHand(
  cache: r<Pick<ReadModelCache, "getQueryData">>,
  target: r<{ connection: ReadConnection; chatKey: string }>,
  messageId: string,
): r<TimelineEvent> | null {
  const pages = cache.getQueryData(
    readModelKeys.timeline(target.connection, target.chatKey),
  ) as TimelinePages | undefined;
  for (const page of pages?.pages ?? [])
    for (const event of page.events)
      if (event.messageId === messageId) return event;
  return null;
}
