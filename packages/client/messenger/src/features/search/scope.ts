import type { LocalConnection } from "@common/contracts/connector";
import type { SourceNetwork } from "@common/contracts/source";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { chatTitle } from "../../lib/names";
import type { ChatListRow } from "../chats/merge";
import type { MemoryChat } from "../memories/results";

/**
 * One chat to search; a scope of none searches every chat. A chat whose
 * network is not known is looked for on every network's connection.
 */
export type SearchScope = { network: SourceNetwork | null; chatKey: string };

/** What a Search route names: the chat to search, if any. */
export type ScopeRoute = {
  readonly chatKey: string | null;
  readonly network: SourceNetwork | null;
};

/** A chat as Search names it, from its list row. */
export function chatOf(row: r<ChatListRow>): MemoryChat {
  return {
    chatKey: row.chatKey,
    network: row.summary.network,
    title: chatTitle(row.summary),
  };
}

/**
 * The chat a route searches in, as the phone names it: from the chat list
 * when it holds the chat, else by what the route gave. No chat key is a
 * search of every chat.
 */
export function scopeChatOf(
  route: r<ScopeRoute>,
  rows: readonly r<ChatListRow>[],
): MemoryChat | null {
  const { chatKey } = route;
  if (chatKey === null) return null;
  const row = rows.find(
    (candidate: r<ChatListRow>) => candidate.chatKey === chatKey,
  );
  return row === undefined
    ? { chatKey, network: route.network, title: "this chat" }
    : chatOf(row);
}

/**
 * The connection of a network to search, if the scope reaches it: a scope of
 * one chat reaches its network only, or every network when the chat's is not
 * known; a scope of none reaches them all.
 */
export function connectionFor(
  accounts: readonly r<LinkedLocalAccount>[],
  network: SourceNetwork,
  scope: r<SearchScope> | null,
): r<LocalConnection> | null {
  if (scope !== null && scope.network !== null && scope.network !== network)
    return null;
  return (
    accounts.find(
      (account: r<LinkedLocalAccount>) =>
        account.connection.network === network,
    )?.connection ?? null
  );
}
