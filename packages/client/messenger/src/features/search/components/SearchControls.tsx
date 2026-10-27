import { IconButton, SearchScopes } from "../../../ui";
import {
  SEARCH_SORTS,
  SEARCH_TABS,
  type SearchSort,
  type SearchState,
  type SearchTab,
} from "../state";

export type SearchControlsProps = {
  state: SearchState;
  onTab: (tab: SearchTab) => void;
  onSort: (sort: SearchSort) => void;
};

/**
 * The top of Search's results (ui.md 3.6): the scope (All, Messages,
 * Memories) as filter pills, the same pills as every filter (§0 R-7, AD0-39),
 * and Sort at their end, a standard icon button that opens the platform's
 * menu (the system menu on iOS, M3 Expressive's on Android) with the chosen
 * order checked (R3-31, R3-32). It sits over the results, because iOS hides
 * bar buttons while search is active. The pills scroll at large text, so a
 * scope's words are never cut short.
 */
export function SearchControls(props: r<SearchControlsProps>) {
  const sortButton = (
    <IconButton
      icon="sort"
      accessibilityLabel="Sort results"
      menu={{
        items: SEARCH_SORTS.map((sort) => ({
          key: sort.key,
          label: sort.label,
          selected: sort.key === props.state.sort,
        })),
        selection: "single",
        onSelect: (key: string) => {
          const sort = SEARCH_SORTS.find((choice) => choice.key === key);
          if (sort !== undefined) props.onSort(sort.key);
        },
      }}
    />
  );
  return (
    <SearchScopes
      scopes={{
        items: SEARCH_TABS,
        selected: props.state.tab,
        onChange: (key: string) => {
          const tab = SEARCH_TABS.find((candidate) => candidate.key === key);
          if (tab !== undefined) props.onTab(tab.key);
        },
        accessibilityLabel: "Search scope",
      }}
      trailing={sortButton}
    />
  );
}
