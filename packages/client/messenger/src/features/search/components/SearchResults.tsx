import { Arriving, GroupedList, Surface } from "../../../ui";
import { LeavingRows, useArrival, type ArrivalItem } from "../arrival";
import type { SearchItem } from "../items";
import type { searchNavigation } from "../navigation";
import type { Search } from "../use-search";
import { SearchControls } from "./SearchControls";
import { SearchItemView, SearchSkeletonRows } from "./SearchItemView";

export type SearchResultsProps = {
  search: Search;
  go: ReturnType<typeof searchNavigation>;
};

/**
 * What search shows in a list's place while it is active (ui.md 3.6, 3.7):
 * the scope and Sort over the results, then the recent searches, messages
 * and memories, each a headed group on the page tone, its rows lighter than
 * the page (§0 R-1), read page by page as the list scrolls. Choosing a recent
 * search searches its words, which the field then shows.
 */
export function SearchResults(props: r<SearchResultsProps>) {
  const { search, go } = props;
  const first = search.items[0]?.key;
  const now = Date.now();
  const arrival = useArrival(search.items);
  const actions = {
    query: search.state.query,
    inChat: search.chatName !== null,
    now,
    onRestore: search.restore,
    onShowAllRecents: search.showAllRecents,
    onOpenMessage: go.openMessage,
    onOpenSources: go.openSources,
    onViewAll: search.viewAll,
    onNote: search.note,
  };
  return (
    <Surface level="base" layout={{ flex: "fill" }}>
      <GroupedList
        items={arrival.items}
        keyOf={(item: r<ArrivalItem>) => item.key}
        kindOf={(item: r<ArrivalItem>) => item.kind}
        renderItem={(item: r<ArrivalItem>) => {
          // The placeholders of a section whose results have just arrived fade out over its rows.
          if (item.kind === "leaving")
            return (
              <LeavingRows progress={item.progress}>
                <SearchSkeletonRows section={item.section} count={item.count} />
              </LeavingRows>
            );
          const view = (
            <SearchItemView
              item={item}
              first={item.key === first}
              actions={actions}
            />
          );
          const progress = arrival.progressOf(item);
          return progress === null ? (
            view
          ) : (
            <Arriving progress={progress}>{view}</Arriving>
          );
        }}
        top={
          <SearchControls
            state={search.state}
            onTab={search.tab}
            onSort={search.sort}
          />
        }
        {...(search.onEndReached === undefined
          ? {}
          : { onEndReached: search.onEndReached })}
      />
    </Surface>
  );
}
