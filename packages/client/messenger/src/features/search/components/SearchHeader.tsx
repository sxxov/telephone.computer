import { View } from "react-native";
import { SegmentedControl } from "../../../ui/components/SegmentedControl";
import { useTheme } from "../../../ui/theme/useTheme";
import {
  SEARCH_TABS,
  type SearchSort,
  type SearchState,
  type SearchTab,
} from "../state";
import { SortMenu } from "./SortMenu";

export type SearchHeaderProps = {
  state: SearchState;
  onTab: (tab: SearchTab) => void;
  onSort: (sort: SearchSort) => void;
};

/**
 * The top of the results, under the native search bar: the scope as the
 * platform's segmented control (a segmented `Picker` on iOS, Material's
 * single-choice segmented buttons on Android) and the Sort menu beside it, a
 * band of its own above the first section's header.
 */
export function SearchHeader(props: r<SearchHeaderProps>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.sm,
        paddingBottom: theme.space.lg,
      }}
    >
      <SegmentedControl
        label="Search scope"
        options={SEARCH_TABS}
        selected={props.state.tab}
        onSelect={(key: string) => {
          const tab = SEARCH_TABS.find((candidate) => candidate.key === key);
          if (tab !== undefined) props.onTab(tab.key);
        }}
        layout={{ flex: 1 }}
      />
      <SortMenu selected={props.state.sort} onSelect={props.onSort} />
    </View>
  );
}
