import type {
  Profile,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import type { SourceMessageRef } from "@common/contracts/source";
import { messageText } from "../chats/format";
import type { ReplyContext } from "../composer/reply-context";
import type { Replies } from "./replies";
import { labelMain, senderLabel } from "./senders";

/** A real reply, by an explicit reply link: who sent it and what it says. */
export type RepliedRow = { name: string; text: string };

/** Who a message is from, as a line names them: "You" for the user's own. */
function whoSent(
  event: r<TimelineEvent>,
  ownId: string,
  senders: ReadonlyMap<string, r<Profile>>,
): string {
  return event.senderId === ownId
    ? "You"
    : labelMain(senderLabel(event.senderId, senders.get(event.senderId)));
}

/**
 * The real reply under a message that needs one, for the inline card's
 * "<Name> already replied" row: the first reply that carries an explicit
 * connector reply link to it (C47), or null. Nothing is inferred.
 */
export function repliedRow(
  event: r<TimelineEvent>,
  replies: Replies,
  ownId: string,
  senders: ReadonlyMap<string, r<Profile>>,
): RepliedRow | null {
  const reply = replies.repliesTo.get(event.sequence)?.[0];
  if (reply === undefined) return null;
  return {
    name: whoSent(reply, ownId, senders),
    text: messageText(reply),
  };
}

/**
 * The message the draft replies to, for the composer's reply bar: who sent it
 * and a line of it, from the loaded messages; the name is null when it is
 * older than the loaded pages.
 */
export function replyContext(
  replyTo: r<SourceMessageRef> | null,
  events: readonly r<TimelineEvent>[],
  ownId: string,
  senders: ReadonlyMap<string, r<Profile>>,
): ReplyContext | null {
  if (replyTo === null) return null;
  const quoted = events.find(
    (event: r<TimelineEvent>) =>
      event.messageId === replyTo.messageId &&
      (replyTo.partId === undefined || event.partId === replyTo.partId),
  );
  if (quoted === undefined) return { name: null, text: null };
  return {
    name: whoSent(quoted, ownId, senders),
    text: messageText(quoted),
  };
}
