import type { TimelineEvent } from "@common/contracts/native/read-model";
import { QUOTED_READ_MAX } from "../../limits";

/** Explicit connector reply links among a chat's loaded messages (C47). */
export interface Replies {
  /** The loaded message each reply quotes, keyed by the reply's sequence. */
  readonly targetOf: ReadonlyMap<string, r<TimelineEvent>>;
  /** The loaded replies to each message, keyed by its sequence, oldest first. */
  readonly repliesTo: ReadonlyMap<string, readonly r<TimelineEvent>[]>;
}

function target(
  parts: readonly r<TimelineEvent>[],
  partId: string | null,
): r<TimelineEvent> | undefined {
  if (partId !== null)
    return parts.find((part: r<TimelineEvent>) => part.partId === partId);
  // A reply without a part names the message: its only part, or its first.
  return parts.length === 1
    ? parts[0]
    : parts.find((part: r<TimelineEvent>) => part.partId === "");
}

function groupByMessage(
  events: readonly r<TimelineEvent>[],
): Map<string, r<TimelineEvent>[]> {
  const byMessage = new Map<string, r<TimelineEvent>[]>();
  for (const event of events) {
    const parts = byMessage.get(event.messageId);
    if (parts === undefined) byMessage.set(event.messageId, [event]);
    else parts.push(event);
  }
  return byMessage;
}

/**
 * The source ids of the messages the loaded replies quote that are not loaded themselves (they are older than the loaded
 * pages): what a conversation reads by reference with its first page, so a quote is whole when it is drawn (V20). Sorted and
 * without repeats, so the read's key repeats; at most `QUOTED_READ_MAX`, the newest replies' targets first kept.
 */
export function quotedIds(
  events: readonly r<TimelineEvent>[],
): readonly string[] {
  const loaded = groupByMessage(events);
  const ids: string[] = [];
  for (const event of events) {
    if (event.replyTo === null || event.replyTo.messageId === event.messageId)
      continue;
    const { messageId } = event.replyTo;
    if (loaded.has(messageId) || ids.includes(messageId)) continue;
    ids.push(messageId);
  }
  return ids.slice(-QUOTED_READ_MAX).sort();
}

/**
 * Resolves reply links within the loaded messages and the quoted messages read by reference (`quotedIds`); a reply whose
 * target is in neither stays unresolved. Nothing is inferred. A quoted message is only ever a target: it is not a loaded
 * message, so it has no replies of its own here.
 */
export function indexReplies(
  events: readonly r<TimelineEvent>[],
  quoted: readonly r<TimelineEvent>[] = [],
): Replies {
  const byMessage = groupByMessage(events);
  const read = groupByMessage(quoted);
  const targetOf = new Map<string, r<TimelineEvent>>();
  const repliesTo = new Map<string, r<TimelineEvent>[]>();
  for (const event of events) {
    if (event.replyTo === null) continue;
    const { messageId, partId } = event.replyTo;
    const loaded = target(byMessage.get(messageId) ?? [], partId);
    const found = loaded ?? target(read.get(messageId) ?? [], partId);
    if (found === undefined || found.messageId === event.messageId) continue;
    targetOf.set(event.sequence, found);
    // Only a loaded message collects its replies: a quoted one is not on the timeline.
    if (loaded === undefined) continue;
    const replies = repliesTo.get(found.sequence);
    if (replies === undefined) repliesTo.set(found.sequence, [event]);
    else replies.push(event);
  }
  return { targetOf, repliesTo };
}
