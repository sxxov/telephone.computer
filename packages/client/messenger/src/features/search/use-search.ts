import type { SourceNetwork } from "@common/contracts/source";
import { useMemo, useReducer, useState } from "react";
import { SEARCH_SCREEN_ROWS, SEARCH_SORTED_ROWS_MAX } from "../../limits";
import { useChatList } from "../chats/api";
import { useLinkedAccounts } from "../connections/api";
import { usePaidAccount } from "../groups/api";
import type { ChatListRow } from "../chats/merge";
import type { MemoryChat } from "../memories/results";
import { useMemoryResults } from "../memories/search-api";
import { memoriesUnavailableText } from "../memories/text";
import { useMessageSearch, type MessageSearch } from "./api";
import type { SearchRow } from "./merge";
import {
  searchItems,
  type MemoriesFound,
  type NoteAction,
  type SearchItem,
} from "./items";
import { recentScope, recentSearches, useRecentSearches } from "./recent";
import { chatOf, scopeChatOf, type ScopeRoute } from "./scope";
import {
  initialSearch,
  searchReducer,
  type SearchSort,
  type SearchState,
  type SearchTab,
} from "./state";

/** What a Search route names: the chat to search, if any, and the scope it opens on. */
export type SearchRoute = ScopeRoute & { readonly tab: SearchTab };

/** The messages found, each with its chat as the phone lists it, so its row draws the chat's own photo (AD5-7). */
function withChats(
  rows: readonly r<SearchRow>[],
  chats: readonly r<ChatListRow>[],
): readonly r<SearchRow>[] {
  const byChat = new Map(
    chats.map((chat: r<ChatListRow>) => [
      `${chat.summary.network}:${chat.chatKey}`,
      chat,
    ]),
  );
  return rows.map((row: r<SearchRow>) => {
    const chat = byChat.get(`${row.network}:${row.match.chatKey}`);
    return chat === undefined ? row : { ...row, chat };
  });
}

type SearchData = {
  readonly scopeChat: MemoryChat | null;
  readonly messages: MessageSearch;
  readonly memories: MemoriesFound & { retry(): void; loadMore(): void };
};

/**
 * What Search finds for its state: the messages on this phone (one chat or
 * every chat) and the memories across the person's chats and Spaces (or in one
 * chat). A scope reads only what it shows, and nothing is read while the
 * search is not `active` (Chats holds the state all the time, and searches
 * only once its search bar is on).
 */
function useSearchData(
  state: r<SearchState>,
  route: r<SearchRoute>,
  active: boolean,
): SearchData {
  const linked = useLinkedAccounts();
  const paid = usePaidAccount();
  const chatList = useChatList(linked.accounts);
  const scopeChat = useMemo(
    () => scopeChatOf(route, chatList.rows),
    [route.chatKey, route.network, chatList.rows],
  );
  // The chats this phone lists, so a memory's chat shows the name the phone gives it.
  const listed = useMemo(
    () =>
      new Map(
        active
          ? chatList.rows.map((row: r<ChatListRow>) => [
              row.chatKey,
              chatOf(row),
            ])
          : [],
      ),
    [active, chatList.rows],
  );
  const found = useMessageSearch(
    linked.accounts,
    state.tab === "memories" || !active ? "" : state.query,
    scopeChat === null || scopeChat.chatKey === null
      ? null
      : { chatKey: scopeChat.chatKey, network: scopeChat.network },
    state.sort === "oldest" ? SEARCH_SORTED_ROWS_MAX : SEARCH_SCREEN_ROWS,
  );
  const messages = useMemo(
    () => ({ ...found, rows: withChats(found.rows, chatList.rows) }),
    [found, chatList.rows],
  );
  const memoryFound = useMemoryResults(
    paid,
    scopeChat === null ? null : scopeChat.chatKey,
    state.query,
    active && state.tab !== "messages",
    listed,
  );
  return {
    scopeChat,
    messages,
    memories: {
      ...memoryFound,
      unavailable:
        paid.kind === "ready" ? null : memoriesUnavailableText(paid.kind),
    },
  };
}

/** Search as its view draws it: the list, and what each control does. */
export type Search = {
  readonly state: SearchState;
  /** The chat searched, named in the field; null when every chat is. */
  readonly chatName: string | null;
  readonly items: readonly SearchItem[];
  /** Reads the next page of messages or memories as the list scrolls; undefined when there is none to read. */
  readonly onEndReached: (() => void) | undefined;
  type(text: string): void;
  submit(text: string): void;
  /** The search bar was cancelled: state starts again. */
  reset(): void;
  tab(tab: SearchTab): void;
  sort(sort: SearchSort): void;
  viewAll(section: "messages" | "memories"): void;
  restore(text: string): void;
  showAllRecents(): void;
  note(action: NoteAction): void;
};

/**
 * Search's state and results for a route. A search runs when it is submitted,
 * and is remembered among the recent searches of its scope. While `active` is
 * false it only holds its state: Chats keeps it, and reads nothing, until the
 * person opens the search bar.
 */
export function useSearch(route: r<SearchRoute>, active = true): Search {
  const [state, dispatch] = useReducer(searchReducer, route.tab, initialSearch);
  const [allRecents, setAllRecents] = useState(false);
  const scope = recentScope(route.chatKey);
  const recents = useRecentSearches(scope);
  const { scopeChat, messages, memories } = useSearchData(state, route, active);
  const items = useMemo(
    () =>
      searchItems({
        state,
        inChat: scopeChat !== null,
        recents,
        allRecents,
        messages,
        memories,
      }),
    [
      state,
      scopeChat,
      recents,
      allRecents,
      messages.rows,
      messages.searching,
      messages.hasMore,
      messages.loadingMore,
      messages.indexing,
      messages.failed.join(","),
      memories.results,
      memories.pending,
      memories.failed,
      memories.partial,
      memories.hasMore,
      memories.loadingMore,
      memories.unavailable,
    ],
  );
  const search = (type: "submit" | "restore", text: string) => {
    recentSearches.add(scope, text);
    dispatch({ type, text });
  };
  return {
    state,
    chatName: scopeChat?.title ?? null,
    items,
    onEndReached:
      state.tab === "messages" && messages.hasMore
        ? messages.loadMore
        : state.tab === "memories" && memories.hasMore
          ? memories.loadMore
          : undefined,
    type: (text: string) => dispatch({ type: "type", text }),
    submit: (text: string) => search("submit", text),
    reset: () => {
      dispatch({ type: "reset", tab: route.tab });
      setAllRecents(false);
    },
    tab: (tab: SearchTab) => dispatch({ type: "tab", tab }),
    sort: (sort: SearchSort) => dispatch({ type: "sort", sort }),
    viewAll: (section: "messages" | "memories") =>
      dispatch({ type: "viewAll", section }),
    restore: (text: string) => search("restore", text),
    showAllRecents: () => setAllRecents(true),
    note: (action: NoteAction) => {
      if (action === "load-more") messages.loadMore();
      else if (action === "retry-messages") messages.retry();
      else if (action === "load-more-memories") memories.loadMore();
      else memories.retry();
    },
  };
}
