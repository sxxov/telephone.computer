import { useNavigation, useRouter } from "expo-router";
import { useEffect, useState, type ReactElement } from "react";
import { useSearchHandle, type SearchFieldProps } from "../../ui";
import { SearchResults } from "./components/SearchResults";
import { searchNavigation } from "./navigation";
import { useSearch, type SearchRoute } from "./use-search";

/** The stack's event a screen's transition ends with, as far as search reads it. */
type Transitions = {
  addListener: (
    type: "transitionEnd",
    listener: (event: r<{ data?: { closing?: boolean } }>) => void,
  ) => () => void;
};

/** Chats searches every chat, on the All scope. */
const CHATS_SEARCH: SearchRoute = { chatKey: null, network: null, tab: "all" };

/** What the Chats screen draws of Search: the header's field, and the results it shows while search is active. */
export type ChatsSearch = {
  /** The kit search field under the Chats title (`placement` is the header's). */
  readonly field: Omit<SearchFieldProps, "placement">;
  /** What takes the chats' place while search is active. */
  readonly results: ReactElement;
  /** Starts search and puts the cursor in the field. */
  focus(): void;
};

/**
 * Search on Chats (ui.md 3.1, 3.6): the kit's search field under the large
 * title, placeholder "Search messages and memories". It activates in place
 * and the screen shows the results while it is active; Cancel (iOS) or the
 * field's back arrow (Android) returns to the chats. `open` starts it as the
 * screen appears (a link to `/search`). Nothing is read until search starts.
 */
export function useChatsSearch(open: boolean): ChatsSearch {
  const router = useRouter();
  const navigation = useNavigation<Transitions>();
  const handle = useSearchHandle();
  const [active, setActive] = useState(false);
  const search = useSearch(CHATS_SEARCH, active);
  useEffect(() => {
    if (!open) return undefined;
    handle.focus();
    // iOS: the bar's own search field takes the focus only once the screen is
    // on screen, which a link's push reaches at its transition's end; asked
    // earlier, it stays closed. Asking again there is harmless elsewhere.
    return navigation.addListener("transitionEnd", (event) => {
      if (event.data?.closing !== true) handle.focus();
    });
  }, [open, handle, navigation]);
  const go = searchNavigation(
    {
      back: () => router.back(),
      push: (target) => router.push(target),
      dismissTo: (target) => router.dismissTo(target),
    },
    handle,
    false,
  );
  const { draft } = search.state;
  return {
    field: {
      value: draft,
      onChange: search.type,
      placeholder: "Search messages and memories",
      onSubmit: () => search.submit(draft),
      onCancel: search.reset,
      onActiveChange: setActive,
      handle,
    },
    focus: handle.focus,
    results: <SearchResults search={search} go={go} />,
  };
}
