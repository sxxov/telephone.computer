import type { TimelineEvent } from "@common/contracts/native/read-model";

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

/**
 * Resolves reply links within the loaded messages only; a reply whose target
 * is older than the loaded pages stays unresolved. Nothing is inferred.
 */
export function indexReplies(events: readonly r<TimelineEvent>[]): Replies {
  const byMessage = new Map<string, r<TimelineEvent>[]>();
  for (const event of events) {
    const parts = byMessage.get(event.messageId);
    if (parts === undefined) byMessage.set(event.messageId, [event]);
    else parts.push(event);
  }
  const targetOf = new Map<string, r<TimelineEvent>>();
  const repliesTo = new Map<string, r<TimelineEvent>[]>();
  for (const event of events) {
    if (event.replyTo === null) continue;
    const quoted = target(
      byMessage.get(event.replyTo.messageId) ?? [],
      event.replyTo.partId,
    );
    if (quoted === undefined || quoted.messageId === event.messageId) continue;
    targetOf.set(event.sequence, quoted);
    const replies = repliesTo.get(quoted.sequence);
    if (replies === undefined) repliesTo.set(quoted.sequence, [event]);
    else replies.push(event);
  }
  return { targetOf, repliesTo };
}
