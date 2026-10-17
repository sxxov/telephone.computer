/** The three scopes of Search. */
export type SearchTab = "all" | "messages" | "memories";

/** How results are ordered. */
export type SearchSort = "relevance" | "newest" | "oldest";

export const SEARCH_TABS: readonly { key: SearchTab; label: string }[] = [
  { key: "all", label: "All" },
  { key: "messages", label: "Messages" },
  { key: "memories", label: "Memories" },
];

export const SEARCH_SORTS: readonly { key: SearchSort; label: string }[] = [
  { key: "relevance", label: "Relevance" },
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
];

/**
 * What Search holds. `draft` is what the search bar shows; `query` is the
 * text last submitted, which the results answer (a search runs when it is
 * submitted, not on every keystroke).
 */
export type SearchState = {
  readonly draft: string;
  readonly query: string;
  readonly tab: SearchTab;
  readonly sort: SearchSort;
};

export type SearchAction =
  | { type: "type"; text: string }
  | { type: "submit"; text: string }
  /** The search bar was cancelled or closed: everything starts again, on the scope the route opens on. */
  | { type: "reset"; tab: SearchTab }
  | { type: "tab"; tab: SearchTab }
  | { type: "sort"; sort: SearchSort }
  /** A section's "View all…" row: it opens that section's own scope. */
  | { type: "viewAll"; section: "messages" | "memories" }
  | { type: "restore"; text: string };

export function initialSearch(tab: SearchTab): SearchState {
  return { draft: "", query: "", tab, sort: "relevance" };
}

/** Search's state after something happened in it. */
export function searchReducer(
  state: r<SearchState>,
  action: r<SearchAction>,
): SearchState {
  switch (action.type) {
    case "type":
      // Emptying the bar (its own clear button, or deleting the text) clears it: the results go back to the empty state.
      return {
        ...state,
        draft: action.text,
        query: action.text.trim() === "" ? "" : state.query,
      };
    case "submit":
    case "restore":
      return { ...state, draft: action.text, query: action.text.trim() };
    case "reset":
      return initialSearch(action.tab);
    case "tab":
      return { ...state, tab: action.tab };
    case "sort":
      return { ...state, sort: action.sort };
    case "viewAll":
      return { ...state, tab: action.section };
  }
}

/** The tab a route opens on: the `scope` it names, else All. */
export function tabOf(
  scope: string | readonly string[] | undefined,
): SearchTab {
  return scope === "messages" || scope === "memories" ? scope : "all";
}
