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

/**
 * The chat's gallery: its photos, links and files (M14). A flat route for the
 * reason chat settings are (`app/chat-gallery/[chatKey].tsx`).
 */
export function galleryRoute(chat: r<ChatRoute>) {
  return {
    pathname: "/chat-gallery/[chatKey]",
    params: { chatKey: chat.chatKey, network: chat.network },
  };
}

/**
 * One message's receipts: who has read it and who it was delivered to (M14). A
 * flat route for the reason chat settings are (`app/message-info.tsx`).
 */
export function messageInfoRoute(chat: r<ChatRoute>, messageId: string) {
  return {
    pathname: "/message-info",
    params: { chatKey: chat.chatKey, network: chat.network, messageId },
  };
}

/** Forwards one message: the picker of the chat it goes to (M14), at `app/forward.tsx`. */
export function forwardRoute(chat: r<ChatRoute>, messageId: string) {
  return {
    pathname: "/forward",
    params: { chatKey: chat.chatKey, network: chat.network, messageId },
  };
}

/** A chat's starred messages (M14), at `app/chat-starred/[chatKey].tsx`. */
export function starredRoute(chat: r<ChatRoute>) {
  return {
    pathname: "/chat-starred/[chatKey]",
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
 * The sources of one memory (UI-05's Sources sheet). The sheet reads the memory by id, so it needs no chat:
 * `owner` names the member whose memory it is when it is not the person's own, as the message's popover
 * listed it (P3-20).
 */
export function sourcesRoute(memoryId: string, owner: string | null) {
  return {
    pathname: "/memories/sources",
    params: { memoryId, ...(owner === null ? {} : { owner }) },
  };
}
