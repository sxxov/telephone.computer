import type { SourceNetwork } from "@common/contracts/source";
import { networkLabel } from "../chats/format";
import type { ChatListRow } from "../chats/merge";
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
 * chats in the list, as the read model types them (`kind`, M13). Chats
 * without a message are left out: nobody has chatted there.
 */
export function suggestedContacts(
  rows: readonly r<ChatListRow>[],
  limit: number,
): readonly SuggestedContact[] {
  const people: SuggestedContact[] = [];
  for (const row of rows) {
    if (people.length >= limit) break;
    if (row.summary.lastEvent === null) continue;
    if (row.summary.kind !== "direct") continue;
    people.push({
      chatKey: row.chatKey,
      name: chatTitle(row),
      source: `From ${networkLabel(row.summary.network)}`,
      network: row.summary.network,
    });
  }
  return people;
}
