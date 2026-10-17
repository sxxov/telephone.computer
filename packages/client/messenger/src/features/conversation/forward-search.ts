import type { ChatListRow } from "../chats/merge";

/** What a chat is called in the picker: its title, or its id when the chat has none. */
export function chatTitle(row: r<ChatListRow>): string {
  return row.summary.title ?? row.summary.conversationId;
}

/**
 * The chats whose title contains what the person typed in the search bar,
 * ignoring case and the space around it; every chat for an empty search. The
 * list reads page by page as it scrolls, so this filters what has loaded.
 */
export function chatsMatching(
  rows: readonly r<ChatListRow>[],
  query: string,
): readonly r<ChatListRow>[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === "") return rows;
  return rows.filter((row: r<ChatListRow>) =>
    chatTitle(row).toLowerCase().includes(wanted),
  );
}
