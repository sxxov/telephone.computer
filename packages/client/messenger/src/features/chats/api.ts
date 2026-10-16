import type { LocalConnection } from "@common/contracts/connector";
import type { MediaChange } from "@common/contracts/native/media";
import type {
  ChatSummary,
  ListChatsResponse,
  LocalChange,
} from "@common/contracts/native/read-model";
import type { SourceNetwork } from "@common/contracts/source";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQueries,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import type { GroupItem } from "../groups/requests";
import { unreadIn } from "../groups/view";
import { useReadModel } from "../../native/context";
import { chatListQuery, profilesQuery } from "../../native/queries";
import { applyChange, applyMediaChange } from "../../native/changes";
import { unopenedConnection, type ReadModel } from "../../native/read-model";
import { mergeChats, type ChatListRow, type ConnectionChats } from "./merge";
import { chatTabs, type ChatTab } from "./tabs";
import {
  lastSenderReads,
  lastSenders,
  type LastSenders,
  type SenderRead,
  type SenderReads,
} from "./preview";

/** Keeps every read-model query current from native change events. */
export function useReadModelChanges(): void {
  const client = useQueryClient();
  const readModel = useReadModel();
  useEffect(() => {
    const subscription = readModel.subscribe((change: r<LocalChange>) => {
      void applyChange(client, readModel, change);
    });
    const media = readModel.subscribeMedia((change: r<MediaChange>) => {
      void applyMediaChange(client, change);
    });
    return () => {
      subscription.remove();
      media.remove();
    };
  }, [client, readModel]);
}

// TanStack types the page params of a spread options object as unknown.
type LoadedPages = { pages: readonly ListChatsResponse[] };

type Feed = {
  network: SourceNetwork;
  connection: r<LocalConnection>;
  data: r<LoadedPages> | undefined;
  isError: boolean;
  isPending: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  fetchNextPage: () => void;
  refetch: () => void;
};

function useFeed(
  readModel: ReadModel,
  network: SourceNetwork,
  connection: r<LocalConnection> | null,
): Feed | null {
  const query = useInfiniteQuery({
    ...chatListQuery(readModel, connection ?? unopenedConnection(network)),
    enabled: connection !== null,
  });
  if (connection === null) return null;
  return {
    network,
    connection,
    data: query.data,
    isError: query.isError,
    isPending: query.isPending,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: query.hasNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    refetch: () => void query.refetch(),
  };
}

function stream(feed: r<Feed>): ConnectionChats {
  return {
    connection: feed.connection,
    chats:
      feed.data?.pages.flatMap((page: r<ListChatsResponse>) => page.chats) ??
      [],
    // A failed read stops holding the list back; it is reported instead.
    more: !feed.isError && (feed.data === undefined || feed.hasNextPage),
  };
}

export type ChatList = {
  readonly rows: readonly r<ChatListRow>[];
  /** A linked network has not read its first page yet. */
  readonly pending: boolean;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly failed: readonly SourceNetwork[];
  loadMore(): void;
  retry(): void;
};

const NETWORKS = ["whatsapp", "facebook_messenger", "instagram"] as const;

function connectionFor(
  accounts: readonly r<LinkedLocalAccount>[],
  network: SourceNetwork,
): r<LocalConnection> | null {
  return (
    accounts.find(
      (account: r<LinkedLocalAccount>) =>
        account.connection.network === network,
    )?.connection ?? null
  );
}

/**
 * Every chat on this phone across the linked networks, merged by newest
 * activity and read page by page as the list scrolls.
 */
export function useChatList(
  accounts: readonly r<LinkedLocalAccount>[],
): ChatList {
  const readModel = useReadModel();
  const [whatsapp, messenger, instagram] = NETWORKS.map(
    (network: SourceNetwork) => connectionFor(accounts, network),
  );
  const [a, b, c] = [
    useFeed(readModel, "whatsapp", whatsapp ?? null),
    useFeed(readModel, "facebook_messenger", messenger ?? null),
    useFeed(readModel, "instagram", instagram ?? null),
  ];
  const feeds = [a, b, c].filter(
    (feed: r<Feed> | null | undefined): feed is r<Feed> =>
      feed !== null && feed !== undefined,
  );
  // A feed's chats change only with its connection, pages or failure.
  const merged = useMemo(
    () => mergeChats(feeds.map(stream)),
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
  return {
    rows: merged.rows,
    pending: feeds.some((feed: r<Feed>) => feed.isPending),
    hasMore: merged.waiting.length > 0,
    loadingMore: feeds.some((feed: r<Feed>) => feed.isFetchingNextPage),
    failed: feeds
      .filter((feed: r<Feed>) => feed.isError)
      .map((feed: r<Feed>) => feed.network),
    // A page is not read while its list is being read again after a change.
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
}

/** The summary of one chat already on a loaded chat list page, if any. */
export function useChatSummary(
  connection: r<LocalConnection> | null,
  chatKey: string,
): { summary: r<ChatSummary> | null; settled: boolean } {
  const readModel = useReadModel();
  const query = useInfiniteQuery({
    ...chatListQuery(readModel, connection ?? unopenedConnection("whatsapp")),
    enabled: connection !== null,
    select: (data: r<LoadedPages>) =>
      data.pages
        .flatMap((page: r<ListChatsResponse>) => page.chats)
        .find((chat: r<ChatSummary>) => chat.chatKey === chatKey) ?? null,
  });
  return { summary: query.data ?? null, settled: !query.isPending };
}

/**
 * The profiles of the people who sent the listed chats' newest messages, a
 * read per connection (a native page of refs to a read). They name who spoke
 * last in a group chat. A new set of senders reads again while the names
 * already read stay up.
 */
export function useLastSenders(
  rows: readonly r<ChatListRow>[],
): r<LastSenders> {
  const readModel = useReadModel();
  const reads = useMemo(() => lastSenderReads(rows), [rows]);
  const combine = useCallback(
    (results: readonly r<SenderRead>[]) => lastSenders(reads, results),
    [reads],
  );
  return useQueries({
    queries: reads.map((read: r<SenderReads>) => ({
      ...profilesQuery(readModel, read.connection, read.refs),
      placeholderData: keepPreviousData,
    })),
    combine,
  });
}

/**
 * The carousel's tabs with their unread counts. All counts the loaded chats
 * here; each paid group's count is reported by its `GroupUnread` through
 * `onCount`, because a group's chats are known only once its selection is read.
 */
export function useChatTabs(
  rows: readonly r<ChatListRow>[],
  groups: readonly r<GroupItem>[],
): {
  tabs: readonly ChatTab[];
  onCount: (groupId: string, count: number | null) => void;
} {
  const [counts, setCounts] = useState<Record<string, number | null>>({});
  const onCount = useCallback((groupId: string, count: number | null) => {
    setCounts((known: r<Record<string, number | null>>) =>
      known[groupId] === count ? known : { ...known, [groupId]: count },
    );
  }, []);
  const tabs = useMemo(
    () => chatTabs(unreadIn(rows, { kind: "every" }) ?? 0, groups, counts),
    [rows, groups, counts],
  );
  return { tabs, onCount };
}
