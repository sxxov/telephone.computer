import type { LocalConnection } from "@common/contracts/connector";
import type {
  SearchMatch,
  SearchMessagesResponse,
} from "@common/contracts/native/search";
import type { SourceNetwork } from "@common/contracts/source";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { NETWORKS } from "../../lib/network";
import { usePagedRead, type PagedRead } from "../../lib/query/usePagedRead";
import { useReadModel } from "../../native/context";
import { messageSearchQuery } from "../../native/queries";
import { unopenedConnection, type ReadModel } from "../../native/read-model";
import { mergeMatches, type ConnectionMatches, type SearchRow } from "./merge";
import { connectionFor, type SearchScope } from "./scope";
import { findSearchedChat, type SearchedChat } from "./searched-chat";

type Feed = {
  network: SourceNetwork;
  connection: r<LocalConnection>;
  read: PagedRead<SearchMessagesResponse, SearchMatch>;
};

function useFeed(
  readModel: ReadModel,
  network: SourceNetwork,
  connection: r<LocalConnection> | null,
  scope: r<SearchScope> | null,
  text: string,
): Feed | null {
  const active = connection !== null && text !== "";
  const read = usePagedRead(
    {
      ...messageSearchQuery(
        readModel,
        connection ?? unopenedConnection(network),
        scope?.chatKey ?? null,
        text,
      ),
      enabled: active,
    },
    { pick: (page: r<SearchMessagesResponse>) => page.matches },
  );
  return active ? { network, connection, read } : null;
}

function stream(feed: r<Feed>): ConnectionMatches {
  return {
    connection: feed.connection,
    matches: feed.read.items,
    // A failed read stops holding the results back; it is reported instead.
    more:
      !feed.read.failed && (feed.read.state === "pending" || feed.read.hasMore),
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

/**
 * The messages on this phone whose text matches, in one chat or across every
 * linked network, read page by page. An empty text searches nothing. The
 * results read on by themselves until there are `wanted` of them (about a
 * screen, or more when they are sorted oldest first); scrolling reads the rest.
 */
export function useMessageSearch(
  accounts: readonly r<LinkedLocalAccount>[],
  text: string,
  scope: r<SearchScope> | null,
  wanted: number,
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
      a?.read.items,
      a?.read.failed,
      b?.connection,
      b?.read.items,
      b?.read.failed,
      c?.connection,
      c?.read.items,
      c?.read.failed,
    ],
  );
  const search: MessageSearch = {
    rows: merged.rows,
    searching: feeds.some((feed: r<Feed>) => feed.read.state === "pending"),
    hasMore: merged.waiting.length > 0,
    loadingMore: feeds.some((feed: r<Feed>) => feed.read.loadingMore),
    failed: feeds
      .filter((feed: r<Feed>) => feed.read.failed)
      .map((feed: r<Feed>) => feed.network),
    indexing: feeds.some(
      (feed: r<Feed>) => feed.read.pages.at(-1)?.indexing === true,
    ),
    loadMore: () => {
      for (const index of merged.waiting) feeds[index]?.read.loadMore();
    },
    retry: () => {
      for (const feed of feeds) if (feed.read.failed) feed.read.retry();
    },
  };
  // A bounded native read can return a short page while more remain; the
  // results read on until they fill a screen, and scrolling reads the rest.
  const short = merged.rows.length < wanted && !search.loadingMore;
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
