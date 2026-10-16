import { queryOptions } from "@tanstack/react-query";
import type { ApiClient } from "../../api/client";
import { SPACE_SELECTION_PAGES_MAX } from "../../limits";
import { groupKeys } from "../groups/queries";
import { readSelectionPage } from "../groups/requests";
import type { SelectionCursor } from "../groups/routes";
import {
  readSelection,
  type Selection,
  type SelectionPage,
} from "../groups/selection";
import { memoryKeys } from "./queries";
import { readOwnerMemories, searchMemories, type MemoryItem } from "./requests";

/** One chat's memories for Search; null when the read or the search could not run. */
export type ChatMemories = readonly MemoryItem[] | null;

/**
 * One chat's memories for Search: its newest page while nothing is typed
 * ("Newest memories"), else its active memories that best match the
 * submitted text.
 */
export function chatMemoriesQuery(
  client: ApiClient,
  userId: string,
  chatKey: string,
  text: string,
) {
  return queryOptions({
    queryKey:
      text === ""
        ? memoryKeys.recent(userId, chatKey)
        : memoryKeys.search(userId, chatKey, text),
    queryFn: async ({ signal }): Promise<ChatMemories> => {
      if (text !== "") return searchMemories(client, chatKey, text, signal);
      const page = await readOwnerMemories(client, chatKey, null, signal);
      return page.kind === "memories" ? page.items : null;
    },
  });
}

/**
 * A Space's chat selection read to its end, for naming the Space a chat is
 * in. Select All needs its first page only; a list is read page by page, each
 * at the first page's access epoch, up to `SPACE_SELECTION_PAGES_MAX`. A
 * selection that changed while it was read, or that is cut short, is null:
 * its chats show no Space name rather than a wrong one.
 */
async function readWholeSelection(
  client: ApiClient,
  groupId: string,
  signal?: AbortSignal,
): Promise<Selection | null> {
  const pages: SelectionPage[] = [];
  let cursor: SelectionCursor | null = null;
  while (pages.length < SPACE_SELECTION_PAGES_MAX) {
    const page = await readSelectionPage(client, groupId, cursor, signal);
    pages.push(page);
    if (page.kind !== "selection" || page.next === null) break;
    if (page.mode === "all") break;
    cursor = { after: page.next, accessEpoch: page.accessEpoch };
  }
  const read = readSelection(pages);
  if (read.kind !== "ready") return null;
  return read.selection.mode === "all" || read.selection.complete
    ? read.selection
    : null;
}

/** A Space's chats, under the group's own keys so a selection change reads them again. */
export function spaceChatsQuery(
  client: ApiClient,
  userId: string,
  groupId: string,
) {
  return queryOptions({
    queryKey: [...groupKeys.account(userId), "space-chats", groupId] as const,
    queryFn: ({ signal }) => readWholeSelection(client, groupId, signal),
  });
}
