import type { LocalConnection } from "@common/contracts/connector";
import type { MediaChange } from "@common/contracts/native/media";
import type {
  ChatSummary,
  ListChatsResponse,
  LocalChange,
} from "@common/contracts/native/read-model";
import type { SourceNetwork } from "@common/contracts/source";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import type { GroupItem } from "../groups/requests";
import { unreadIn } from "../groups/view";
import { NETWORKS } from "../../lib/network";
import { usePagedRead, type PagedRead } from "../../lib/query/usePagedRead";
import { useReadModel } from "../../native/context";
import { chatListQuery } from "../../native/queries";
import { applyChange, applyMediaChange } from "../../native/changes";
import {
  CHATS_READ_BUDGET_MS,
  CHAT_OPEN_AHEAD,
  CHAT_OPEN_AHEAD_DELAY_MS,
} from "../../limits";
import { systemTimers } from "../../timers";
import { reportStuck } from "../../stuck-report";
import { useWaitBudget } from "../../useWaitBudget";
import { unopenedConnection, type ReadModel } from "../../native/read-model";
import { timelineInHand } from "../conversation/in-hand";
import { readChatOpening, type MemoryAccess } from "../conversation/open-read";
import { useSignedInAccount } from "../account/api";
import { useSpaceReads } from "../chat-settings/api";
import { suggestionGroupOf } from "../conversation/space";
import { usePaidAccount } from "../groups/api";
import { mergeChats, type ChatListRow, type ConnectionChats } from "./merge";
import { chatTabs, type ChatTab } from "./tabs";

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

/** The chat's connection among the linked accounts', or undefined while its account is not linked. */
function connectionOf(
  accounts: readonly r<LinkedLocalAccount>[],
  row: r<ChatListRow>,
): r<LocalConnection> | undefined {
  return accounts.find(
    (account: r<LinkedLocalAccount>) =>
      account.connection.network === row.summary.network,
  )?.connection;
}

/** What a conversation's memory marks are read through: the signed-in account's API, or null (the marks are then none). */
function useMemoryAccess(): MemoryAccess | null {
  const signed = useSignedInAccount();
  return useMemo(
    () =>
      signed === null
        ? null
        : { api: signed.api.client, userId: signed.userId },
    [signed],
  );
}

/**
 * Reads the conversations a person is most likely to open next while Chats is still: the first paint of the top chats
 * (`readChatOpening`), one after another, a moment after the list has drawn (`CHAT_OPEN_AHEAD_DELAY_MS`), so a chat tapped
 * after a cold start finds its messages in hand and is drawn on the push (C146: the push never waits for a read, and the
 * messages are on the phone). A chat already in hand reads nothing again.
 */
export function useOpenAhead(
  accounts: readonly r<LinkedLocalAccount>[],
  rows: readonly r<ChatListRow>[],
): void {
  const client = useQueryClient();
  const readModel = useReadModel();
  const memories = useMemoryAccess();
  // Which Space each of the top chats is in: its replyable targets are read with its page, so its first open knows its groups (C146).
  const paid = usePaidAccount();
  const { spaces, reads, pending } = useSpaceReads(paid);
  const groupOf = (chatKey: string): string | null =>
    suggestionGroupOf({
      chatKey,
      spaces,
      reads,
      spacesPending: pending,
      tab: null,
    });
  const top = rows.slice(0, CHAT_OPEN_AHEAD);
  const keys = top
    .map(
      (row: r<ChatListRow>) => `${row.chatKey}:${groupOf(row.chatKey) ?? ""}`,
    )
    .join(" ");
  useEffect(() => {
    if (top.length === 0) return;
    let live = true;
    const cancel = systemTimers.after(CHAT_OPEN_AHEAD_DELAY_MS, () => {
      void (async () => {
        for (const row of top) {
          const connection = connectionOf(accounts, row);
          if (!live || connection === undefined) continue;
          await readChatOpening(
            client,
            readModel,
            {
              connection,
              chatKey: row.chatKey,
              chat: row.chat,
              groupId: groupOf(row.chatKey),
            },
            memories,
          );
        }
      })();
    });
    return () => {
      live = false;
      cancel();
    };
  }, [keys, accounts, client, readModel, memories]);
}

/**
 * Starts what a conversation's first paint reads from the phone at the tap that opens it (`readChatOpening`: its first page of
 * messages, the senders' profiles, the newest block's reactions and stars), not when its screen mounts: the push rule has the
 * screen up in the frame after the tap, never held for these reads, and they are already read (or being read) when its
 * content mounts. The same queries as the screen's own, so it is one read.
 */
export function useStartChatRead(
  accounts: readonly r<LinkedLocalAccount>[],
): (row: r<ChatListRow>) => void {
  const client = useQueryClient();
  const readModel = useReadModel();
  return useCallback(
    (row: r<ChatListRow>) => {
      const connection = connectionOf(accounts, row);
      if (connection === undefined) return;
      // A chat whose page is in hand (read ahead, or opened before) was read whole: the tap does none of its work, so the push's
      // first frame is the screen's alone.
      if (timelineInHand(client, { connection, chatKey: row.chatKey })) return;
      // The tap reads nothing from the server (UL-71-FIELD-1: the marks query made the push slower): the marks come with Chats' read-ahead.
      void readChatOpening(client, readModel, {
        connection,
        chatKey: row.chatKey,
        chat: row.chat,
      });
    },
    [accounts, client, readModel],
  );
}

// TanStack types the page params of a spread options object as unknown.
type LoadedPages = { pages: readonly ListChatsResponse[] };

type Feed = {
  network: SourceNetwork;
  connection: r<LocalConnection>;
  read: PagedRead<ListChatsResponse, ChatSummary>;
};

function useFeed(
  readModel: ReadModel,
  network: SourceNetwork,
  connection: r<LocalConnection> | null,
): Feed | null {
  const read = usePagedRead(
    {
      ...chatListQuery(readModel, connection ?? unopenedConnection(network)),
      enabled: connection !== null,
    },
    { pick: (page: r<ListChatsResponse>) => page.chats },
  );
  return connection === null ? null : { network, connection, read };
}

function stream(feed: r<Feed>): ConnectionChats {
  return {
    connection: feed.connection,
    chats: feed.read.items,
    // A failed read stops holding the list back; it is reported instead.
    more:
      !feed.read.failed && (feed.read.state === "pending" || feed.read.hasMore),
  };
}

export type ChatList = {
  readonly rows: readonly r<ChatListRow>[];
  /** A linked network has not read its first page yet. */
  readonly pending: boolean;
  /**
   * That first read as a wait with a budget (C131): "reading" within it,
   * "overdue" past it, when the screen should say so and offer `retry`; null
   * when no first read is pending.
   */
  readonly reading: "reading" | "overdue" | null;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly failed: readonly SourceNetwork[];
  loadMore(): void;
  retry(): void;
};

/** The first read of the chat list is the one wait here: one native read of the phone's own database. */
const READ_BUDGETS = { read: CHATS_READ_BUDGET_MS } as const;

/** Asks again for every feed that failed or has not answered: its first page again, or the page that failed. */
function retryFeeds(feeds: readonly r<Feed>[]): void {
  for (const feed of feeds)
    if (feed.read.failed || feed.read.state === "pending") feed.read.retry();
}

/** The first read of the list as a wait with a budget; `restart` is a retry, which starts the wait over. */
function useFirstRead(pending: boolean): {
  reading: ChatList["reading"];
  restart(): void;
} {
  const [asked, setAsked] = useState(0);
  const overdue = useWaitBudget(
    READ_BUDGETS,
    pending ? "read" : null,
    asked,
    (_phase: "read", waitedMs: number) =>
      reportStuck({
        step: "chats_read",
        code: "no_answer",
        durationMs: waitedMs,
      }),
  );
  let reading: ChatList["reading"] = null;
  if (pending) reading = overdue ? "overdue" : "reading";
  return { reading, restart: () => setAsked((count: number) => count + 1) };
}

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
  const pending = feeds.some((feed: r<Feed>) => feed.read.state === "pending");
  const first = useFirstRead(pending);
  return {
    rows: merged.rows,
    pending,
    reading: first.reading,
    hasMore: merged.waiting.length > 0,
    loadingMore: feeds.some((feed: r<Feed>) => feed.read.loadingMore),
    failed: feeds
      .filter((feed: r<Feed>) => feed.read.failed)
      .map((feed: r<Feed>) => feed.network),
    // A page is not read while its list is being read again after a change.
    loadMore: () => {
      for (const index of merged.waiting) feeds[index]?.read.loadMore();
    },
    // A first read that never answered is asked again too (C131): the read in
    // flight is replaced, so the retry never queues behind a stalled one.
    retry: () => {
      first.restart();
      retryFeeds(feeds);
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

/** What a paid group's pill knows of its count: the number once its chats are all read, and whether that is final. */
type GroupCount = { count: number | null; known: boolean };

/**
 * The carousel's tabs with their unread counts. All counts the loaded chats
 * here; each paid group's count is reported by its `GroupUnread` through
 * `onCount`, because a group's chats are known only once its selection is read.
 * `settled` once every group's count is final, so the pills can be drawn once
 * and never grow as counts arrive (OWN-6). A count over rows the phone has not read yet is not a count (a Space that
 * selects every chat would report 0 over an empty list, and its pill would be drawn bare and grow when the rows land,
 * LAUNCH-8 New 2): until `rowsRead` no pill has a count of its own, and the held counts of the last run stand in.
 */
export function useChatTabs(
  rows: readonly r<ChatListRow>[],
  groups: readonly r<GroupItem>[],
  rowsRead: boolean,
): {
  tabs: readonly ChatTab[];
  settled: boolean;
  onCount: (groupId: string, count: number | null, known: boolean) => void;
} {
  const [counts, setCounts] = useState<Record<string, GroupCount>>({});
  const onCount = useCallback(
    (groupId: string, count: number | null, known: boolean) => {
      setCounts((was: r<Record<string, GroupCount>>) => {
        const before = was[groupId];
        return before?.count === count && before.known === known
          ? was
          : { ...was, [groupId]: { count, known } };
      });
    },
    [],
  );
  const tabs = useMemo(
    () =>
      chatTabs(
        unreadIn(rows, { kind: "every" }) ?? 0,
        groups,
        rowsRead
          ? Object.fromEntries(
              Object.entries(counts).map(([id, group]) => [id, group.count]),
            )
          : {},
      ),
    [rows, groups, counts, rowsRead],
  );
  const settled =
    rowsRead &&
    groups.every(
      (group: r<GroupItem>) => counts[group.groupId]?.known === true,
    );
  return { tabs, settled, onCount };
}
