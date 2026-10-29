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
import { KNOWN_CHATS_MAX } from "../../limits";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { chatTitle } from "../../lib/names";
import { usePagedRead, type PagedRead } from "../../lib/query/usePagedRead";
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
import { lastKnown } from "../last-known";
import { usePaidAccount } from "../groups/api";
import { useGroupView } from "../groups/hooks/useGroupView";
import { useSearchedChat } from "../search/api";
import { timelineInHand } from "./in-hand";
import { useReplies } from "./quoted";
import type { Replies } from "./replies";
import {
  replyableQuery,
  replyableTargets,
  targetMemo,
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
  /** The first read of the senders' profiles is still out: names and avatars are not known yet (OWN-6). */
  readonly sendersPending: boolean;
  /** The messages the replies quote are still being read: a quote that is not resolved is a placeholder, not "an earlier message" (V20). */
  readonly quotesPending: boolean;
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
 * The profiles of the loaded pages' senders and of the senders the quotes name. A new sender reads the set
 * again, a native page of refs to a read; the names already read stay up until the new ones arrive, and a
 * sender with none yet is a placeholder (`pending`), never the short source id.
 */
function useSenders(
  connection: r<ReadConnection> | null,
  pages: readonly r<TimelinePage>[] | undefined,
  quoted: readonly r<TimelineEvent>[],
): { senders: ReadonlyMap<string, r<Profile>>; pending: boolean } {
  const readModel = useReadModel();
  const refs = useMemo(() => senderRefs(pages ?? [], quoted), [pages, quoted]);
  const enabled = connection !== null && refs.length > 0;
  const query = useQuery({
    ...profilesQuery(
      readModel,
      connection ?? unopenedConnection("whatsapp"),
      refs,
    ),
    enabled,
    placeholderData: keepPreviousData,
  });
  const senders = useMemo(
    () => profilesBySender(query.data ?? []),
    [query.data],
  );
  return {
    senders,
    pending: enabled && (query.isPending || query.isPlaceholderData),
  };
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
  const { replies, quoted, quotesPending } = useReplies(
    connection,
    chatKey,
    events,
  );
  const { senders, pending: sendersPending } = useSenders(
    connection,
    query.data?.pages,
    quoted,
  );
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
    sendersPending,
    quotesPending,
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

/**
 * Whether a chat's first page of messages is already in hand (it was opened before, or read at the tap): the
 * conversation draws it on the push's first frame and no skeleton is ever shown for it (OWN-6, the art director's
 * option C). Asked once the target is known and kept once true, so the screen never goes back to its opening frame.
 */
export function useTimelineInHand(
  target: r<Pick<ConversationTarget, "connection" | "chatKey">> | null,
): boolean {
  const cache = useQueryClient();
  const inHand = useRef(false);
  if (!inHand.current && target !== null)
    inHand.current = timelineInHand(cache, target);
  return inHand.current;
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
  return summary === null ? "Chat" : chatTitle(summary);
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

/** The chat's replyable targets, and whether the first read of them is still out (OWN-6: the suggestion groups' places are not known yet). */
export type ReplyableRead = {
  readonly targets: ReadonlyMap<string, ReplyableTarget>;
  readonly pending: boolean;
};

const NO_RANGE = { chatKey: "", from: "", to: "" } as const;

const knownTargets = targetMemo(KNOWN_CHATS_MAX, {
  read: (key: string) => lastKnown.targets(key),
  write: (key: string, json: string) =>
    lastKnown.setTargets(key, json, KNOWN_CHATS_MAX),
});

/** Which chat a last read belongs to: the account, the Space and the chat. */
function knownKey(
  userId: string | undefined,
  groupId: string | null,
  chatKey: string,
): string {
  return `${userId ?? ""}|${groupId ?? ""}|${chatKey}`;
}

/**
 * The targets of the pages read, or, while this read has no page (a chat opened again whose range moved), what the
 * chat's last read said (`targetMemo`); a read that has answered replaces it.
 */
function useKnownTargets(
  key: string,
  reading: r<
    Pick<
      PagedRead<ReplyablePage, ReplyableTarget>,
      "pages" | "placeholder" | "state"
    >
  >,
): ReadonlyMap<string, ReplyableTarget> {
  const live = useMemo(
    () => (reading.pages.length === 0 ? null : replyableTargets(reading.pages)),
    [reading.pages],
  );
  const settled = !reading.placeholder && reading.state !== "pending";
  useEffect(() => {
    if (live !== null && settled) knownTargets.remember(key, live);
  }, [live, key, settled]);
  return live ?? knownTargets.recall(key) ?? NO_TARGETS;
}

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
): ReplyableRead {
  const paid = usePaidAccount();
  const account = paid.kind === "ready" ? paid.account : null;
  const range = useMemo(
    () => timelineRange(chatKey, events),
    [chatKey, events],
  );
  const reading = usePagedRead(
    {
      ...replyableQuery(
        account?.api.client ?? null,
        { userId: account?.userId ?? "", groupId: groupId ?? "" },
        range ?? NO_RANGE,
      ),
      enabled: account !== null && groupId !== null && range !== null,
      placeholderData: keepPreviousData,
    },
    {
      pick: (page: r<ReplyablePage>) =>
        page.kind === "replyable" ? page.targets : [],
      drain: "all",
      resetOn: (pages: readonly r<ReplyablePage>[]) =>
        pages.some((page: r<ReplyablePage>) => page.kind === "access_changed"),
    },
  );
  const targets = useKnownTargets(
    knownKey(account?.userId, groupId, chatKey),
    reading,
  );
  // Nothing to wait for outside a paid group, and nothing is read until the timeline has events to read a range for. The first paint
  // never waits for it (`firstPaintHolds`): the targets the phone last knew are in the first frame, and a group that is new grows in.
  const reads = account !== null && groupId !== null && range !== null;
  return { targets, pending: reads && reading.state === "pending" };
}

/**
 * The open chat's group, for its suggestions, replyable targets and wand
 * (`suggestionGroupOf`): the Space the chat is assigned to. A chat in several
 * Spaces takes the first active one that holds it, the rule chat settings name
 * its Space by. The Chats tab matters only for a Space too long to look up.
 */
export function useChatGroupId(chatKey: string): {
  groupId: string | null;
  /** Which Space the chat is in is still being read: until then the suggestion groups' places are not known (OWN-6). */
  pending: boolean;
} {
  const view = useGroupView();
  const paid = usePaidAccount();
  const { spaces, reads, pending } = useSpaceReads(paid);
  const tab = view.kind === "paid" ? view.groupId : null;
  return useMemo(
    () => ({
      groupId: suggestionGroupOf({
        chatKey,
        spaces,
        reads,
        spacesPending: pending,
        tab,
      }),
      pending: paid.kind === "checking" || pending || reads.pending,
    }),
    [chatKey, spaces, reads, pending, tab, paid.kind],
  );
}
