import { IconButton, SegmentedControl, Stack } from "../../../ui";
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
 * Memories) in the platform's segmented control, and Sort beside it, a
 * standard icon button that opens the platform's menu (the system menu on
 * iOS, M3 Expressive's on Android) with the chosen order checked (R3-31,
 * R3-32). It sits over the results, because iOS hides bar buttons while
 * search is active. At large text Sort takes a line of its own under the
 * scope, at its end, so the scope's words are never cut short.
 */
export function SearchControls(props: r<SearchControlsProps>) {
  return (
    <Stack direction="horizontal" gap="item" align="center" wrap="largeText">
      <SegmentedControl
        items={SEARCH_TABS}
        selected={props.state.tab}
        onChange={(key: string) => {
          const tab = SEARCH_TABS.find((candidate) => candidate.key === key);
          if (tab !== undefined) props.onTab(tab.key);
        }}
        accessibilityLabel="Search scope"
        layout={{ flex: "fill" }}
      />
      <IconButton
        icon="sort"
        accessibilityLabel="Sort results"
        layout={{ align: "end" }}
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
    </Stack>
  );
}
