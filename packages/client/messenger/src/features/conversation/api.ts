import type { LocalConnection } from "@common/contracts/connector";
import type {
  ChatSummary,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { ChatKey } from "@common/contracts/primitives";
import { SourceNetwork, type CanonicalChatRef } from "@common/contracts/source";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { useReadModel } from "../../native/context";
import { timelineQuery } from "../../native/queries";
import { unopenedConnection } from "../../native/read-model";
import {
  revalidateTimelinePage,
  staleOnScreen,
} from "../../native/timeline-refresh";
import { useChatSummary } from "../chats/api";
import { useSearchedChat } from "../search/api";
import { indexReplies, type Replies } from "./replies";
import { timelineEvents } from "./timeline";

export type Timeline = {
  readonly events: readonly r<TimelineEvent>[];
  readonly replies: Replies;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  loadOlder(): void;
  retry(): void;
  /** The newest and oldest sequences on screen. */
  onVisible(newest: string, oldest: string): void;
};

/**
 * One chat's messages from the read model, older pages read on demand. A
 * page a change may have edited is read again once it is on screen.
 */
export function useTimeline(
  connection: r<LocalConnection> | null,
  chatKey: string,
): Timeline {
  const readModel = useReadModel();
  const cache = useQueryClient();
  const query = useInfiniteQuery({
    ...timelineQuery(
      readModel,
      connection ?? unopenedConnection("whatsapp"),
      chatKey,
    ),
    enabled: connection !== null,
  });
  const events = useMemo(
    () => timelineEvents(query.data?.pages ?? []),
    [query.data],
  );
  const replies = useMemo(() => indexReplies(events), [events]);
  const onScreen = useRef<{ newest: string; oldest: string } | null>(null);
  const revalidate = useCallback(() => {
    const range = onScreen.current;
    if (range === null || query.data === undefined || connection === null)
      return;
    for (const pageParam of staleOnScreen(
      query.data,
      range.newest,
      range.oldest,
    ))
      void revalidateTimelinePage(
        cache,
        readModel.bridge,
        connection,
        chatKey,
        pageParam,
      );
  }, [cache, readModel, connection, chatKey, query.data]);
  // A change marks pages stale while they may already be on screen.
  useEffect(revalidate, [revalidate]);
  return {
    events,
    replies,
    loading: query.isPending,
    failed: query.isError,
    hasOlder: query.hasNextPage,
    loadingOlder: query.isFetchingNextPage,
    loadOlder: () => {
      if (query.hasNextPage && !query.isFetching) void query.fetchNextPage();
    },
    retry: () =>
      void (query.data === undefined ? query.refetch() : query.fetchNextPage()),
    onVisible: (newest: string, oldest: string) => {
      onScreen.current = { newest, oldest };
      revalidate();
    },
  };
}

export type ConversationTarget = {
  readonly chatKey: string;
  readonly connection: r<LocalConnection>;
  /** The chat as its list row describes it; null until a list page has it. */
  readonly chat: {
    readonly ref: r<CanonicalChatRef>;
    readonly account: r<LinkedLocalAccount>;
  } | null;
  readonly title: string;
  /** The loaded list pages were read and do not include this chat. */
  readonly unlisted: boolean;
};

type RouteParams = { chatKey?: string | string[]; network?: string | string[] };

/** What a target needs to know about its chat. */
type ChatRef = Pick<
  ChatSummary,
  "network" | "accountId" | "conversationId" | "title"
>;

function describe(
  connection: r<LocalConnection> | null,
  summary: r<ChatRef> | null,
): ConversationTarget["chat"] {
  if (connection === null || summary === null) return null;
  return {
    ref: {
      network: summary.network,
      accountId: summary.accountId,
      conversationId: summary.conversationId,
    },
    account: { connection, accountId: summary.accountId },
  };
}

function routeChat(
  params: r<RouteParams>,
  accounts: readonly r<LinkedLocalAccount>[],
): { chatKey: string; connection: r<LocalConnection> } | null {
  const network = SourceNetwork.allows(params.network) ? params.network : null;
  const connection = accounts.find(
    (account: r<LinkedLocalAccount>) => account.connection.network === network,
  )?.connection;
  return ChatKey.allows(params.chatKey) && connection !== undefined
    ? { chatKey: params.chatKey, connection }
    : null;
}

function titleOf(summary: r<ChatRef> | null): string {
  return summary?.title ?? summary?.conversationId ?? "Chat";
}

/**
 * The chat a route names, by network and chat key, on this phone's open
 * connection for that network; null when the route names no such chat. The
 * chat itself comes from a loaded chat list page or, for a chat opened from
 * a search, from the search results.
 */
export function useConversationTarget(
  params: r<RouteParams>,
  accounts: readonly r<LinkedLocalAccount>[],
): ConversationTarget | null {
  const route = routeChat(params, accounts);
  const connection = route?.connection ?? null;
  const listed = useChatSummary(connection, route?.chatKey ?? "");
  const searched = useSearchedChat(connection, route?.chatKey ?? "");
  const summary = listed.summary ?? searched;
  // Effects below key on these objects, so they change only with the chat.
  const chat = useMemo(
    () => describe(connection, summary),
    [connection, summary?.network, summary?.accountId, summary?.conversationId],
  );
  if (route === null) return null;
  return {
    ...route,
    chat,
    title: titleOf(summary),
    unlisted: listed.settled && summary === null,
  };
}

const NO_TARGETS: ReadonlySet<string> = new Set();

/**
 * The chat's replyable messages by source message id, from the group's
 * replyable listing (P2-06). The listing route is not on the API yet, so
 * there are none; M2e reads the listing and fills each target's slot.
 */
export function useReplyableTargets(
  _groupId: string | null,
  _chatKey: string,
): ReadonlySet<string> {
  return NO_TARGETS;
}
