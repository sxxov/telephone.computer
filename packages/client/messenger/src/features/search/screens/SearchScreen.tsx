import { ChatKey } from "@common/contracts/primitives";
import { SourceNetwork } from "@common/contracts/source";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Keyboard, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheet } from "../../../ui/components/BottomSheet";
import { Menu } from "../../../ui/components/Menu";
import { SearchHeader } from "../components/SearchHeader";
import { SearchList } from "../components/SearchList";
import { searchNavigation } from "../navigation";
import { SEARCH_SORTS, tabOf, type SearchSort } from "../state";
import { useSearch } from "../use-search";

type RouteParams = {
  chatKey?: string | string[];
  network?: string | string[];
  scope?: string | string[];
};

/** Where the sheet's top edge sits below the screen's top (ui.md §1.4). */
const SHEET_TOP = 60;
/** The sort menu sits under the sort button: the field row, the gap and the tab row. */
const MENU_ANCHOR = { top: 44 + 4 + 44, right: 16 } as const;

/**
 * The Search sheet (`/search`): messages on this phone and memories, in
 * scopes with a sort, over the screen it was opened from. With a `chatKey` it
 * is a search of that chat alone. `scope` opens it on Messages or Memories.
 */
export function SearchScreen() {
  const params = useLocalSearchParams<RouteParams>();
  const chatKey = ChatKey.allows(params.chatKey) ? params.chatKey : null;
  const search = useSearch({
    chatKey,
    network: SourceNetwork.allows(params.network) ? params.network : null,
    tab: tabOf(params.scope),
  });
  const router = useRouter();
  const go = searchNavigation(
    {
      back: () => router.back(),
      push: (target) => router.push(target),
      dismissTo: (target) => router.dismissTo(target),
    },
    Keyboard,
    chatKey !== null,
  );
  const insets = useSafeAreaInsets();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <View style={{ flex: 1 }}>
      <BottomSheet
        visible
        docked
        dim
        scroll={false}
        topOffset={SHEET_TOP}
        label="Search"
        onClose={go.close}
      >
        <SearchHeader
          state={search.state}
          chatName={search.chatName}
          onChange={search.type}
          onSubmit={search.submit}
          onClear={search.clear}
          onTab={search.tab}
          onOpenSort={() => setMenuOpen(true)}
          onClose={go.close}
        />
        <View style={{ flex: 1 }}>
          <SearchList
            items={search.items}
            query={search.state.query}
            now={Date.now()}
            bottomInset={insets.bottom}
            onRestore={search.restore}
            onShowAllRecents={search.showAllRecents}
            onOpenMessage={go.openMessage}
            onOpenSources={go.openSources}
            onViewAll={search.viewAll}
            onNote={search.note}
            onEndReached={search.onEndReached}
          />
        </View>
        <Menu
          visible={menuOpen}
          label="Sort by"
          items={SEARCH_SORTS}
          selected={search.state.sort}
          onSelect={(sort: SearchSort) => {
            search.sort(sort);
            setMenuOpen(false);
          }}
          onClose={() => setMenuOpen(false)}
          anchor={MENU_ANCHOR}
        />
      </BottomSheet>
    </View>
  );
}
