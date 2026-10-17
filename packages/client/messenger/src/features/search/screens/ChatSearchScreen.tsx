import { ChatKey } from "@common/contracts/primitives";
import { SourceNetwork } from "@common/contracts/source";
import { useLocalSearchParams, useRouter } from "expo-router";
import { View } from "react-native";
import { useTheme } from "../../../ui/theme/useTheme";
import { NativeSearchBar } from "../components/NativeSearchBar";
import { SearchResults } from "../components/SearchResults";
import { searchNavigation } from "../navigation";
import { tabOf } from "../state";
import { useSearch } from "../use-search";
import { useSearchBar } from "../use-search-bar";

type RouteParams = {
  chatKey?: string | string[];
  network?: string | string[];
  scope?: string | string[];
};

/**
 * Search in one chat (`/search?chatKey=…`, ui.md 3.7): a screen pushed over the
 * conversation with its own native search bar, focused as it appears. The
 * placeholder names the chat (the bar has no token). `scope` opens it on
 * Messages or Memories. Cancelling goes back to the conversation, and a
 * message result returns to it at that message's chat.
 */
export function ChatSearchScreen() {
  const theme = useTheme();
  const params = useLocalSearchParams<RouteParams>();
  const router = useRouter();
  const search = useSearch({
    chatKey: ChatKey.allows(params.chatKey) ? params.chatKey : null,
    network: SourceNetwork.allows(params.network) ? params.network : null,
    tab: tabOf(params.scope),
  });
  const bar = useSearchBar({ focusOnAttach: true });
  const go = searchNavigation(
    {
      back: () => router.back(),
      push: (target) => router.push(target),
      dismissTo: (target) => router.dismissTo(target),
    },
    bar,
    true,
  );
  return (
    <View style={{ flex: 1, backgroundColor: theme.tokens.backgroundList }}>
      <NativeSearchBar
        placeholder={
          search.chatName === null
            ? "Search this chat"
            : `Search ${search.chatName}`
        }
        bar={bar}
        autoFocus
        onChangeText={search.type}
        onSubmit={search.submit}
        onCancel={go.close}
      />
      <SearchResults search={search} bar={bar} go={go} />
    </View>
  );
}
