import type { SourceNetwork } from "@common/contracts/source";
import { networkLabel } from "../chats/format";
import type { ChatListRow } from "../chats/merge";
import { previewSender, type LastSenders } from "../chats/preview";
import { chatTitle } from "./chooser";

/** A person the step 3 list suggests inviting: someone the user chats with. */
export type SuggestedContact = {
  chatKey: string;
  name: string;
  /** "From WhatsApp". */
  source: string;
  network: SourceNetwork;
};

/**
 * The people the user chatted with most recently, newest first: the direct
 * chats in the list. The chat list does not say which chats are groups yet
 * (M13), so a chat counts as a group once its newest message was sent by
 * someone it is not titled by, as the chat list's preview does. Chats
 * without a message are left out: nobody has chatted there.
 */
export function suggestedContacts(
  rows: readonly r<ChatListRow>[],
  senders: r<LastSenders> | null,
  limit: number,
): readonly SuggestedContact[] {
  const people: SuggestedContact[] = [];
  for (const row of rows) {
    if (people.length >= limit) break;
    if (row.summary.lastEvent === null) continue;
    if (previewSender(row, senders) !== null) continue;
    people.push({
      chatKey: row.chatKey,
      name: chatTitle(row),
      source: `From ${networkLabel(row.summary.network)}`,
      network: row.summary.network,
    });
  }
  return people;
}
