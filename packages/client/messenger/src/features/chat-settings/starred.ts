import { formatRelativeDay } from "../../lib/format";
import { ROW_PREVIEW_CHARS } from "../../limits";
import { messageText } from "../chats/format";
import { joined, type TextRow } from "./rows";
import { previewOf } from "./text";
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

/**
 * A starred message as a row: its words, then who sent it (in a group) and
 * the day. A long message shows its start; the conversation has the rest.
 */
export function starredRowOf(
  event: r<TimelineEvent>,
  sender: string | null,
  now: number,
): TextRow {
  const words = previewOf(messageText(event), ROW_PREVIEW_CHARS);
  const day = formatRelativeDay(event.sentAt, { now });
  return {
    key: `${event.messageId}:${event.partId}`,
    title: words,
    subtitle: joined([sender ?? undefined, day], " · ") || undefined,
    label: joined([sender ?? undefined, words, day], ", "),
    link: undefined,
  };
}
