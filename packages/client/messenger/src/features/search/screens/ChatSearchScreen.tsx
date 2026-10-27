import { ChatKey } from "@common/contracts/primitives";
import { SourceNetwork } from "@common/contracts/source";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect } from "react";
import { ListScreen, useSearchHandle } from "../../../ui";
import { SearchResults } from "../components/SearchResults";
import { searchNavigation } from "../navigation";
import { tabOf } from "../state";
import { useSearch } from "../use-search";

type RouteParams = {
  chatKey?: string | string[];
  network?: string | string[];
  scope?: string | string[];
};

/** A one-chat search lists nothing of its own: its results are all it shows. */
const NO_ROWS: readonly string[] = [];

/**
 * Search in one chat (`/search?chatKey=…`, ui.md 3.7): a screen pushed over
 * the conversation with the kit's search field at its top, the same look as
 * Chats' (§0 R-6), focused as it appears; the placeholder names the chat.
 * `scope` opens it on Messages or Memories. Its results are the page from
 * the start (the scopes, the hint and the newest memories under the field,
 * on both platforms), not only once the field is active (AD1-27). Leaving
 * search (Cancel, the field's back arrow) goes back to the conversation, and
 * a message result returns to it at that message's chat.
 */
export function ChatSearchScreen() {
  const params = useLocalSearchParams<RouteParams>();
  const router = useRouter();
  const handle = useSearchHandle();
  const search = useSearch({
    chatKey: ChatKey.allows(params.chatKey) ? params.chatKey : null,
    network: SourceNetwork.allows(params.network) ? params.network : null,
    tab: tabOf(params.scope),
  });
  useEffect(() => {
    handle.focus();
  }, [handle]);
  const go = searchNavigation(
    {
      back: () => router.back(),
      push: (target) => router.push(target),
      dismissTo: (target) => router.dismissTo(target),
    },
    handle,
    true,
  );
  const { draft } = search.state;
  return (
    <ListScreen
      header={{
        title: "Search",
        display: "inline",
        search: {
          value: draft,
          onChange: search.type,
          placeholder:
            search.chatName === null
              ? "Search this chat"
              : `Search ${search.chatName}`,
          onSubmit: () => search.submit(draft),
          onCancel: go.close,
          handle,
        },
      }}
      surface="page"
      searchResults={<SearchResults search={search} go={go} />}
      searchOnly
      items={NO_ROWS}
      keyOf={(row: string) => row}
      renderItem={() => <></>}
    />
  );
}
