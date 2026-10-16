import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { SourceMessageRef } from "@common/contracts/source";
import type { SuggestionTarget } from "../suggestions/requests";
import type { ReplyableTarget } from "./replyable";

/** A replyable message as its suggestion target: the key the API names it by, and where it is in the chat. */
export function suggestionTarget(
  event: r<TimelineEvent>,
  listed: r<ReplyableTarget>,
): SuggestionTarget {
  return {
    targetKey: listed.targetKey,
    messageId: event.messageId,
    sentAt: listed.sentAt,
    sequence: event.sequence,
  };
}

/**
 * The target the composer's wand refines for: the message the draft replies
 * to when it is a replyable target, otherwise the newest replyable message
 * loaded; null when the chat has none (outside a paid group, or nothing needs a reply).
 */
export function refineTarget(
  events: readonly r<TimelineEvent>[],
  replyable: ReadonlyMap<string, r<ReplyableTarget>>,
  replyTo: r<SourceMessageRef> | null,
): SuggestionTarget | null {
  if (replyable.size === 0) return null;
  let newest: SuggestionTarget | null = null;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    const listed =
      event === undefined ? undefined : replyable.get(event.messageId);
    if (event === undefined || listed === undefined) continue;
    const target = suggestionTarget(event, listed);
    if (replyTo?.messageId === event.messageId) return target;
    newest ??= target;
  }
  return newest;
}
