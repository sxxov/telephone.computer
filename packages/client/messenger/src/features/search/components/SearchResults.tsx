import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ListLookProvider, listSurfaceOf } from "../../../ui/theme/surface";
import { useTheme } from "../../../ui/theme/useTheme";
import type { searchNavigation } from "../navigation";
import type { Search } from "../use-search";
import type { SearchBarControl } from "../use-search-bar";
import { SearchHeader } from "./SearchHeader";
import { SearchList } from "./SearchList";

export type SearchResultsProps = {
  search: Search;
  /** The native search bar, told the words of a recent search; a kit field shows the search's draft by itself. */
  bar?: Pick<SearchBarControl, "setText">;
  go: ReturnType<typeof searchNavigation>;
};

/**
 * What Search shows under the native search bar while it is open: the scope
 * and sort controls, then the recent searches, messages and memories, each a
 * group on the grouped page colour (which sets the groups' cards apart on iOS,
 * where the chat list's page is white, and is Google's Settings look on
 * Android, its segments lighter than the page). Choosing a recent search puts its words
 * in the bar and searches them.
 */
export function SearchResults(props: r<SearchResultsProps>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { search, bar, go } = props;
  // Android: Google's Settings look, the page in surfaceContainer and the
  // segments lighter, so the grey avatars and chips read on them; iOS keeps
  // its grouped background under its inset grouped cards.
  const look = theme.platform === "ios" ? "page" : "grouped";
  const page =
    look === "grouped"
      ? listSurfaceOf(theme, look).page
      : theme.tokens.background;
  return (
    <ListLookProvider look={look}>
      <View style={{ flex: 1, backgroundColor: page }}>
        <SearchList
          header={
            <SearchHeader
              state={search.state}
              onTab={search.tab}
              onSort={search.sort}
            />
          }
          items={search.items}
          query={search.state.query}
          now={Date.now()}
          // iOS keeps the last row clear of the home indicator itself (the list's automatic inset); Android draws edge to edge.
          bottomInset={theme.platform === "ios" ? 0 : insets.bottom}
          onRestore={(text: string) => {
            bar?.setText(text);
            search.restore(text);
          }}
          onShowAllRecents={search.showAllRecents}
          onOpenMessage={go.openMessage}
          onOpenSources={go.openSources}
          onViewAll={search.viewAll}
          onNote={search.note}
          onEndReached={search.onEndReached}
        />
      </View>
    </ListLookProvider>
  );
}
