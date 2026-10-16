import type { SourceNetwork } from "@common/contracts/source";
import { useMemo, useReducer, useState } from "react";
import {
  SEARCH_MEMORY_CHATS_MAX,
  SEARCH_SCREEN_ROWS,
  SEARCH_SORTED_ROWS_MAX,
} from "../../limits";
import { useChatList } from "../chats/api";
import { useLinkedAccounts } from "../connections/api";
import { usePaidAccount } from "../groups/api";
import type { MemoryChat } from "../memories/results";
import { useChatSpaces, useMemoryResults } from "../memories/search-api";
import { memoriesUnavailableText } from "../memories/text";
import { useMessageSearch, type MessageSearch } from "./api";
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

type SearchData = {
  readonly scopeChat: MemoryChat | null;
  readonly messages: MessageSearch;
  readonly memories: MemoriesFound & { retry(): void };
};

/**
 * What the sheet finds for its state: the messages on this phone (one chat or
 * every chat) and the person's memories (one chat, or the most recent
 * chats'). A scope reads only what it shows.
 */
function useSearchData(
  state: r<SearchState>,
  route: r<SearchRoute>,
): SearchData {
  const linked = useLinkedAccounts();
  const paid = usePaidAccount();
  const chatList = useChatList(linked.accounts);
  const spaceName = useChatSpaces(paid);
  const scopeChat = useMemo(
    () => scopeChatOf(route, chatList.rows),
    [route.chatKey, route.network, chatList.rows],
  );
  const chats = useMemo(
    () =>
      scopeChat === null
        ? chatList.rows.slice(0, SEARCH_MEMORY_CHATS_MAX).map(chatOf)
        : [scopeChat],
    [scopeChat, chatList.rows],
  );
  const messages = useMessageSearch(
    linked.accounts,
    state.tab === "memories" ? "" : state.query,
    scopeChat === null
      ? null
      : { chatKey: scopeChat.chatKey, network: scopeChat.network },
    state.sort === "oldest" ? SEARCH_SORTED_ROWS_MAX : SEARCH_SCREEN_ROWS,
  );
  const found = useMemoryResults(
    paid,
    chats,
    state.query,
    state.tab !== "messages",
    spaceName,
  );
  return {
    scopeChat,
    messages,
    memories: {
      ...found,
      limited:
        scopeChat === null &&
        (chatList.rows.length > SEARCH_MEMORY_CHATS_MAX || chatList.hasMore),
      unavailable:
        paid.kind === "ready" ? null : memoriesUnavailableText(paid.kind),
    },
  };
}

/** The Search sheet as its view draws it: the list, and what each control does. */
export type Search = {
  readonly state: SearchState;
  /** The chat searched, named in the field; null when every chat is. */
  readonly chatName: string | null;
  readonly items: readonly SearchItem[];
  /** Reads the next page of messages as the list scrolls; undefined when there is none to read. */
  readonly onEndReached: (() => void) | undefined;
  type(text: string): void;
  submit(text: string): void;
  clear(): void;
  tab(tab: SearchTab): void;
  sort(sort: SearchSort): void;
  viewAll(section: "messages" | "memories"): void;
  restore(text: string): void;
  showAllRecents(): void;
  note(action: NoteAction): void;
};

/**
 * The Search sheet's state and results for a route. A search runs when it is
 * submitted, and is remembered among the recent searches of its scope.
 */
export function useSearch(route: r<SearchRoute>): Search {
  const [state, dispatch] = useReducer(searchReducer, route.tab, initialSearch);
  const [allRecents, setAllRecents] = useState(false);
  const scope = recentScope(route.chatKey);
  const recents = useRecentSearches(scope);
  const { scopeChat, messages, memories } = useSearchData(state, route);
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
      memories.limited,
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
        : undefined,
    type: (text: string) => dispatch({ type: "type", text }),
    submit: (text: string) => search("submit", text),
    clear: () => dispatch({ type: "clear" }),
    tab: (tab: SearchTab) => dispatch({ type: "tab", tab }),
    sort: (sort: SearchSort) => dispatch({ type: "sort", sort }),
    viewAll: (section: "messages" | "memories") =>
      dispatch({ type: "viewAll", section }),
    restore: (text: string) => search("restore", text),
    showAllRecents: () => setAllRecents(true),
    note: (action: NoteAction) => {
      if (action === "load-more") messages.loadMore();
      else if (action === "retry-messages") messages.retry();
      else memories.retry();
    },
  };
}
