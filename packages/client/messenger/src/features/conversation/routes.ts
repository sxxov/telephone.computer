import type { SourceNetwork } from "@common/contracts/source";

/** The chat a route names: the chat key and the network of the connection that holds it. */
export type ChatRoute = { chatKey: string; network: SourceNetwork };

/**
 * Chat settings. The route file sits at `app/chat-settings/[chatKey].tsx`, not
 * under `chats/[chatKey]/`: a route file three directories deep cannot import
 * `src` under the import-depth lint rule.
 */
export function chatSettingsRoute(chat: r<ChatRoute>) {
  return {
    pathname: "/chat-settings/[chatKey]",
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
