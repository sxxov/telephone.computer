import type { TimelineEvent } from "@common/contracts/native/read-model";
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
