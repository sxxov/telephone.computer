import { ChatKey } from "@common/contracts/primitives";
import { SourceNetwork } from "@common/contracts/source";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheet } from "../../../ui/components/BottomSheet";
import { Menu } from "../../../ui/components/Menu";
import type { MemoryResult } from "../../memories/results";
import { SearchHeader } from "../components/SearchHeader";
import { SearchList } from "../components/SearchList";
import type { SearchRow } from "../merge";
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

/** Where the sheet's controls lead: back, a message's chat, a memory's sources. */
function useSearchNavigation(scoped: boolean) {
  const router = useRouter();
  return {
    close: () => router.back(),
    openMessage: (row: r<SearchRow>) => {
      const target = {
        pathname: "/chats/[chatKey]",
        params: { chatKey: row.match.chatKey, network: row.network },
      } as const;
      // A search of one chat returns to that chat; a search of every chat opens it above the results.
      if (scoped) router.dismissTo(target);
      else router.push(target);
    },
    openSources: (memory: r<MemoryResult>) =>
      router.push({
        pathname: "/memories/sources",
        params: {
          memoryId: memory.id,
          // Another member's memory is read from their database, which the route names.
          ...(memory.owner.kind === "own"
            ? {}
            : { owner: memory.owner.tenantId }),
        },
      }),
  };
}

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
  const go = useSearchNavigation(chatKey !== null);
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
