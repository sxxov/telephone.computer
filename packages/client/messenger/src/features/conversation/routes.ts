import type { SourceNetwork } from "@common/contracts/source";
import type { MenuAction } from "./message-menu";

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
function messageInfoRoute(chat: r<ChatRoute>, messageId: string) {
  return {
    pathname: "/message-info",
    params: { chatKey: chat.chatKey, network: chat.network, messageId },
  };
}

/**
 * One message's words as selectable text (the menu's Select), at
 * `app/media/text.tsx`: the message is read on the phone by its id, so none of
 * its content is in the route.
 */
function selectTextRoute(chat: r<ChatRoute>, messageId: string) {
  return {
    pathname: "/media/text",
    params: { chatKey: chat.chatKey, network: chat.network, messageId },
  };
}

/** Forwards one message: the picker of the chat it goes to (M14), at `app/forward.tsx`. */
function forwardRoute(chat: r<ChatRoute>, messageId: string) {
  return {
    pathname: "/forward",
    params: { chatKey: chat.chatKey, network: chat.network, messageId },
  };
}

/** The screen a message's menu action opens (Forward, Message info, Select), or null for the actions that open none. */
export function actionRoute(
  action: MenuAction,
  chat: r<ChatRoute>,
  messageId: string,
) {
  if (action === "forward") return forwardRoute(chat, messageId);
  if (action === "info") return messageInfoRoute(chat, messageId);
  return action === "select" ? selectTextRoute(chat, messageId) : null;
}

/** A chat's starred messages (M14), at `app/chat-starred/[chatKey].tsx`. */
export function starredRoute(chat: r<ChatRoute>) {
  return {
    pathname: "/chat-starred/[chatKey]",
    params: { chatKey: chat.chatKey, network: chat.network },
  };
}

/**
 * Search in this chat (ui.md 3.7): a screen pushed over the conversation with a
 * search bar of its own, which the chat scopes.
 */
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
 * Search of every chat is the search bar on Chats: this opens Chats with the
 * bar open, which is where a link to `/search` goes.
 */
export function chatsSearchRoute() {
  return { pathname: "/chats", params: { search: OPEN_SEARCH } };
}

/** The `search` param value that opens Chats with its search bar open. */
const OPEN_SEARCH = "1";

/** Whether Chats was opened with its search bar to open (`chatsSearchRoute`). */
export function opensSearch(
  param: string | readonly string[] | undefined,
): boolean {
  return param === OPEN_SEARCH;
}

/**
 * The sources of one memory (the Sources sheet). The sheet reads the memory by id, so it needs no chat:
 * `owner` names the member whose memory it is when it is not the person's own, as the message's popover
 * listed it (P3-20).
 */
export function sourcesRoute(memoryId: string, owner: string | null) {
  return {
    pathname: "/memories/sources",
    params: { memoryId, ...(owner === null ? {} : { owner }) },
  };
}
