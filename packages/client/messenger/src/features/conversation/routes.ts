import type { SourceNetwork } from "@common/contracts/source";

/** The chat a route names: the chat key and the network of the connection that holds it. */
export type ChatRoute = { chatKey: string; network: SourceNetwork };

/** Chat settings (UI-06 builds the screen). */
export function chatSettingsRoute(chat: r<ChatRoute>) {
  return {
    pathname: "/chats/[chatKey]/settings",
    params: { chatKey: chat.chatKey, network: chat.network },
  };
}

/** Search in this chat (UI-05): the chat scopes the search. */
export function chatSearchRoute(chat: r<ChatRoute>) {
  return {
    pathname: "/search",
    params: { chatKey: chat.chatKey, network: chat.network },
  };
}

/** This chat's memories: Search scoped to the chat, on its Memories scope. */
export function chatMemoriesRoute(chat: r<ChatRoute>) {
  return {
    pathname: "/search",
    params: { chatKey: chat.chatKey, network: chat.network, scope: "memories" },
  };
}

/**
 * The sources of one memory (UI-05's Sources sheet). It finds the memory in
 * what Search and the message's popover read, so a memory the popover shows is
 * one it can open.
 */
export function sourcesRoute(chat: r<ChatRoute>, memoryId: string) {
  return {
    pathname: "/memories/sources",
    params: { memoryId, chatKey: chat.chatKey, network: chat.network },
  };
}
