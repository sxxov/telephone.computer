import type { LocalConnection } from "@common/contracts/connector";
import type {
  ChatSummary,
  Profile,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { ChatKey } from "@common/contracts/primitives";
import { SourceNetwork, type CanonicalChatRef } from "@common/contracts/source";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { useReadModel } from "../../native/context";
import {
  profilesQuery,
  timelineQuery,
  type TimelinePage,
} from "../../native/queries";
import {
  unopenedConnection,
  type ReadConnection,
} from "../../native/read-model";
import {
  revalidateTimelinePage,
  staleOnScreen,
} from "../../native/timeline-refresh";
import { useSpaceReads } from "../chat-settings/api";
import { useChatSummary } from "../chats/api";
import { usePaidAccount } from "../groups/api";
import { useGroupView } from "../groups/hooks/useGroupView";
import { useSearchedChat } from "../search/api";
import { indexReplies, type Replies } from "./replies";
import {
  replyableQuery,
  replyableTargets,
  timelineRange,
  type ReplyablePage,
  type ReplyableTarget,
} from "./replyable";
import { profilesBySender, senderRefs } from "./senders";
import { suggestionGroupOf } from "./space";
import { timelineEvents } from "./timeline";

export type Timeline = {
  readonly events: readonly r<TimelineEvent>[];
  readonly replies: Replies;
  /** The loaded senders' profiles by sender id. */
  readonly senders: ReadonlyMap<string, r<Profile>>;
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
 * The profiles of the loaded pages' senders. A new sender reads the set
 * again, a native page of refs to a read; the names already read stay up
 * until the new ones arrive.
 */
function useSenders(
  connection: r<ReadConnection> | null,
  pages: readonly r<TimelinePage>[] | undefined,
): ReadonlyMap<string, r<Profile>> {
  const readModel = useReadModel();
  const refs = useMemo(() => senderRefs(pages ?? []), [pages]);
  const query = useQuery({
    ...profilesQuery(
      readModel,
      connection ?? unopenedConnection("whatsapp"),
      refs,
    ),
    enabled: connection !== null && refs.length > 0,
    placeholderData: keepPreviousData,
  });
  return useMemo(() => profilesBySender(query.data ?? []), [query.data]);
}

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
  const senders = useSenders(connection, query.data?.pages);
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
    senders,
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
  /** The chat's avatar handle, from its list row; a direct chat shows the other person's. */
  readonly avatar: string | null;
  /** How many people a group has, from its list row; null for a direct chat and until the bridge listed them. */
  readonly memberCount: number | null;
  /** Whether the chat is a group, from its list row; null while no list page has the chat. */
  readonly group: boolean | null;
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
    ...listedFields(listed.summary),
    unlisted: listed.settled && summary === null,
  };
}

/** What only the chat's own list row says: its avatar, its kind and, for a group, its people. */
function listedFields(
  listed: r<ChatSummary> | null,
): Pick<ConversationTarget, "avatar" | "memberCount" | "group"> {
  return {
    avatar: listed?.avatar ?? null,
    memberCount: listed?.memberCount ?? null,
    group: listed === null ? null : listed.kind === "group",
  };
}

const NO_TARGETS: ReadonlyMap<string, ReplyableTarget> = new Map();
const NO_RANGE = { chatKey: "", from: "", to: "" } as const;

/**
 * The chat's replyable targets by source message id, from the group's
 * replyable listing (P2-06) over the loaded timeline's time range. Pages are
 * read one after another as each arrives; a membership or assignment change
 * while paging reads the range again. Outside a paid group there are none.
 */
export function useReplyableTargets(
  groupId: string | null,
  chatKey: string,
  events: readonly r<TimelineEvent>[],
): ReadonlyMap<string, ReplyableTarget> {
  const paid = usePaidAccount();
  const account = paid.kind === "ready" ? paid.account : null;
  const cache = useQueryClient();
  const range = useMemo(
    () => timelineRange(chatKey, events),
    [chatKey, events],
  );
  const options = replyableQuery(
    account?.api.client ?? null,
    { userId: account?.userId ?? "", groupId: groupId ?? "" },
    range ?? NO_RANGE,
  );
  const query = useInfiniteQuery({
    ...options,
    enabled: account !== null && groupId !== null && range !== null,
    placeholderData: keepPreviousData,
  });
  const pages = query.data?.pages;
  const { hasNextPage, isFetching, isError, fetchNextPage } = query;
  useEffect(() => {
    if (pages === undefined || isError || isFetching) return;
    if (pages.some((page: r<ReplyablePage>) => page.kind === "access_changed"))
      void cache.resetQueries({ queryKey: options.queryKey });
    else if (hasNextPage) void fetchNextPage();
  }, [pages, isError, isFetching, hasNextPage]);
  return useMemo(
    () => (pages === undefined ? NO_TARGETS : replyableTargets(pages)),
    [pages],
  );
}

/**
 * The open chat's group, for its suggestions, replyable targets and wand
 * (`suggestionGroupOf`): the Space the chat is assigned to. A chat in several
 * Spaces takes the first active one that holds it, the rule chat settings name
 * its Space by. The Chats tab matters only for a Space too long to look up.
 */
export function useChatGroupId(chatKey: string): string | null {
  const view = useGroupView();
  const { spaces, reads, pending } = useSpaceReads(usePaidAccount());
  const tab = view.kind === "paid" ? view.groupId : null;
  return useMemo(
    () =>
      suggestionGroupOf({
        chatKey,
        spaces,
        reads,
        spacesPending: pending,
        tab,
      }),
    [chatKey, spaces, reads, pending, tab],
  );
}
