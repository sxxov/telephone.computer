import type { ChatSummary } from "@common/contracts/native/read-model";
import type { SearchMessagesResponse } from "@common/contracts/native/search";
import type { InfiniteData } from "@tanstack/react-query";
import { readModelKeys, type ReadConnection } from "../../native/read-model";

export type SearchedChat = Pick<
  ChatSummary,
  "network" | "accountId" | "conversationId" | "title"
>;

/** The part of TanStack's QueryClient that reads cached search pages. */
interface SearchCache {
  getQueriesData<T>(
    filters: r<{ queryKey: readonly unknown[] }>,
  ): readonly (readonly [unknown, T | undefined])[];
}

/**
 * A chat that this connection's cached search results name. The chat comes
 * from the native results, never from the route.
 */
export function findSearchedChat(
  cache: SearchCache,
  connection: r<ReadConnection>,
  chatKey: string,
): SearchedChat | null {
  const cached = cache.getQueriesData<
    InfiniteData<SearchMessagesResponse, string | null>
  >({ queryKey: readModelKeys.searches(connection) });
  for (const [, data] of cached)
    for (const page of data?.pages ?? [])
      for (const match of page.matches)
        if (match.chatKey === chatKey)
          return {
            network: connection.network,
            accountId: match.accountId,
            conversationId: match.conversationId,
            title: match.title,
          };
  return null;
}
