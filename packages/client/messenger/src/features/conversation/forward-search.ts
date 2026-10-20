import { chatTitle, matchesQuery } from "../../lib/names";
import type { ChatListRow } from "../chats/merge";

/**
 * The chats whose title contains what the person typed in the search bar,
 * ignoring case and the space around it; every chat for an empty search. The
 * list reads page by page as it scrolls, so this filters what has loaded.
 */
export function chatsMatching(
  rows: readonly r<ChatListRow>[],
  query: string,
): readonly r<ChatListRow>[] {
  // With no fields a query matches only when it is empty: the list stays as it is, not copied.
  if (matchesQuery(query)) return rows;
  return rows.filter((row: r<ChatListRow>) =>
    matchesQuery(query, chatTitle(row.summary)),
  );
}
