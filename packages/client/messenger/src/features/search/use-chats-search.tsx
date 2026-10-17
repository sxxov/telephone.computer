import { useRouter } from "expo-router";
import type { ReactElement } from "react";
import { NativeSearchBar } from "./components/NativeSearchBar";
import { SearchResults } from "./components/SearchResults";
import { searchNavigation } from "./navigation";
import { useSearch, type SearchRoute } from "./use-search";
import { useSearchBar } from "./use-search-bar";

/** Chats searches every chat, on the All scope. */
const CHATS_SEARCH: SearchRoute = { chatKey: null, network: null, tab: "all" };

/** What the Chats screen draws of Search: the bar it declares, and the results it shows while the bar is open. */
export type ChatsSearch = {
  /** The search bar is open: its results replace the Space tabs and the chats. */
  readonly searching: boolean;
  /** The native search bar's declaration; it draws in the navigation bar. */
  readonly bar: ReactElement;
  readonly results: ReactElement;
  /** Opens the search bar and puts the cursor in it. */
  focus(): void;
};

/**
 * Search on Chats (ui.md 3.6): the platform's search bar in the Chats bar,
 * placeholder "Search messages and memories". It activates in place and the
 * screen shows the results while it is open; Cancel returns to the chats.
 * `open` opens it as the screen appears (a link to `/search`). Nothing is read
 * until the bar opens.
 */
export function useChatsSearch(open: boolean): ChatsSearch {
  const router = useRouter();
  const bar = useSearchBar({ focusOnAttach: open });
  const search = useSearch(CHATS_SEARCH, bar.active);
  const go = searchNavigation(
    {
      back: () => router.back(),
      push: (target) => router.push(target),
      dismissTo: (target) => router.dismissTo(target),
    },
    bar,
    false,
  );
  return {
    searching: bar.active,
    focus: bar.focus,
    bar: (
      <NativeSearchBar
        placeholder="Search messages and memories"
        bar={bar}
        onChangeText={search.type}
        onSubmit={search.submit}
        onCancel={search.reset}
      />
    ),
    results: <SearchResults search={search} bar={bar} go={go} />,
  };
}
