import type { LocalConnection } from "@common/contracts/connector";
import type { SearchMessagesResponse } from "@common/contracts/native/search";
import type { SourceNetwork } from "@common/contracts/source";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { SEARCH_SCREEN_ROWS } from "../../limits";
import { useReadModel } from "../../native/context";
import { messageSearchQuery } from "../../native/queries";
import { unopenedConnection, type ReadModel } from "../../native/read-model";
import { mergeMatches, type ConnectionMatches, type SearchRow } from "./merge";
import { findSearchedChat, type SearchedChat } from "./searched-chat";

/** One chat to search on one network's connection; null searches every chat. */
export type SearchScope = { network: SourceNetwork; chatKey: string };

// TanStack types the page params of a spread options object as unknown.
type LoadedPages = { pages: readonly SearchMessagesResponse[] };

type Feed = {
  network: SourceNetwork;
  connection: r<LocalConnection>;
  data: r<LoadedPages> | undefined;
  isError: boolean;
  isPending: boolean;
  isFetching: boolean;
  hasNextPage: boolean;
  fetchNextPage: () => void;
  refetch: () => void;
};

function useFeed(
  readModel: ReadModel,
  network: SourceNetwork,
  connection: r<LocalConnection> | null,
  scope: r<SearchScope> | null,
  text: string,
): Feed | null {
  const active = connection !== null && text !== "";
  const query = useInfiniteQuery({
    ...messageSearchQuery(
      readModel,
      connection ?? unopenedConnection(network),
      scope?.chatKey ?? null,
      text,
    ),
    enabled: active,
  });
  if (!active) return null;
  return {
    network,
    connection,
    data: query.data,
    isError: query.isError,
    isPending: query.isPending,
    isFetching: query.isFetching,
    hasNextPage: query.hasNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    refetch: () => void query.refetch(),
  };
}

function stream(feed: r<Feed>): ConnectionMatches {
  return {
    connection: feed.connection,
    matches:
      feed.data?.pages.flatMap(
        (page: r<SearchMessagesResponse>) => page.matches,
      ) ?? [],
    // A failed read stops holding the results back; it is reported instead.
    more: !feed.isError && (feed.data === undefined || feed.hasNextPage),
  };
}

export type MessageSearch = {
  readonly rows: readonly r<SearchRow>[];
  /** A connection has not answered the query yet. */
  readonly searching: boolean;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly failed: readonly SourceNetwork[];
  /** Older messages are still being indexed; some matches may be missing. */
  readonly indexing: boolean;
  loadMore(): void;
  retry(): void;
};

const NETWORKS = ["whatsapp", "facebook_messenger", "instagram"] as const;

function connectionFor(
  accounts: readonly r<LinkedLocalAccount>[],
  network: SourceNetwork,
  scope: r<SearchScope> | null,
): r<LocalConnection> | null {
  if (scope !== null && scope.network !== network) return null;
  return (
    accounts.find(
      (account: r<LinkedLocalAccount>) =>
        account.connection.network === network,
    )?.connection ?? null
  );
}

/**
 * The messages on this phone whose text matches, in one chat or across every
 * linked network, read page by page. An empty text searches nothing.
 */
export function useMessageSearch(
  accounts: readonly r<LinkedLocalAccount>[],
  text: string,
  scope: r<SearchScope> | null,
): MessageSearch {
  const readModel = useReadModel();
  const [whatsapp, messenger, instagram] = NETWORKS.map(
    (network: SourceNetwork) => connectionFor(accounts, network, scope),
  );
  const [a, b, c] = [
    useFeed(readModel, "whatsapp", whatsapp ?? null, scope, text),
    useFeed(readModel, "facebook_messenger", messenger ?? null, scope, text),
    useFeed(readModel, "instagram", instagram ?? null, scope, text),
  ];
  const feeds = [a, b, c].filter(
    (feed: r<Feed> | null | undefined): feed is r<Feed> =>
      feed !== null && feed !== undefined,
  );
  // A feed's matches change only with its connection, pages or failure.
  const merged = useMemo(
    () => mergeMatches(feeds.map(stream)),
    [
      a?.connection,
      a?.data,
      a?.isError,
      b?.connection,
      b?.data,
      b?.isError,
      c?.connection,
      c?.data,
      c?.isError,
    ],
  );
  const search: MessageSearch = {
    rows: merged.rows,
    searching: feeds.some((feed: r<Feed>) => feed.isPending),
    hasMore: merged.waiting.length > 0,
    loadingMore: feeds.some((feed: r<Feed>) => feed.isFetching),
    failed: feeds
      .filter((feed: r<Feed>) => feed.isError)
      .map((feed: r<Feed>) => feed.network),
    indexing: feeds.some(
      (feed: r<Feed>) => feed.data?.pages.at(-1)?.indexing === true,
    ),
    loadMore: () => {
      for (const index of merged.waiting) {
        const feed = feeds[index];
        if (feed !== undefined && !feed.isFetching) feed.fetchNextPage();
      }
    },
    retry: () => {
      for (const feed of feeds)
        if (feed.isError)
          if (feed.data === undefined) feed.refetch();
          else feed.fetchNextPage();
    },
  };
  // A bounded native read can return a short page while more remain; the
  // results read on until they fill a screen, and scrolling reads the rest.
  const short = merged.rows.length < SEARCH_SCREEN_ROWS && !search.loadingMore;
  useEffect(() => {
    if (short) search.loadMore();
  }, [short, merged]);
  return search;
}

/**
 * The searched chat a route names, so a match opens its chat even when no
 * loaded chat list page holds it yet.
 */
export function useSearchedChat(
  connection: r<LocalConnection> | null,
  chatKey: string,
): SearchedChat | null {
  const client = useQueryClient();
  return connection === null
    ? null
    : findSearchedChat(client, connection, chatKey);
}
