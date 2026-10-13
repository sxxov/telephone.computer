import { NATIVE_SEARCH_QUERY_MAX_LENGTH } from "@common/contracts/limits";
import { ChatKey } from "@common/contracts/primitives";
import { SourceNetwork } from "@common/contracts/source";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLinkedAccounts } from "../../connections/api";
import { useMessageSearch, type SearchScope } from "../api";
import { SearchResults } from "../components/SearchResults";
import type { SearchRow } from "../merge";

type RouteParams = { chatKey?: string | string[]; network?: string | string[] };

/** The chat a route names to search in; every chat when it names none. */
function scopeOf(params: r<RouteParams>): SearchScope | null {
  return ChatKey.allows(params.chatKey) && SourceNetwork.allows(params.network)
    ? { network: params.network, chatKey: params.chatKey }
    : null;
}

/** Searches message text on this phone, in one chat or in every chat. */
export function SearchScreen() {
  const router = useRouter();
  const scope = scopeOf(useLocalSearchParams<RouteParams>());
  const linked = useLinkedAccounts();
  const [draft, setDraft] = useState("");
  // A search runs when it is submitted, not on every keystroke.
  const [text, setText] = useState("");
  const search = useMessageSearch(linked.accounts, text, scope);
  return (
    <SafeAreaView edges={["bottom"]} style={styles.root}>
      <Stack.Screen
        options={{ title: scope === null ? "Search" : "Search this chat" }}
      />
      <TextInput
        accessibilityLabel="Search messages"
        autoCorrect={false}
        autoFocus
        clearButtonMode="while-editing"
        maxLength={NATIVE_SEARCH_QUERY_MAX_LENGTH}
        onChangeText={setDraft}
        onSubmitEditing={() => setText(draft.trim())}
        placeholder={scope === null ? "Search messages" : "Search this chat"}
        returnKeyType="search"
        style={styles.input}
        value={draft}
      />
      <SearchResults
        rows={search.rows}
        now={Date.now()}
        idle={text === ""}
        searching={search.searching}
        hasMore={search.hasMore}
        loadingMore={search.loadingMore}
        failed={search.failed}
        indexing={search.indexing}
        onOpen={(row: r<SearchRow>) =>
          router.push({
            pathname: "/chats/[chatKey]",
            params: { chatKey: row.match.chatKey, network: row.network },
          })
        }
        onLoadMore={search.loadMore}
        onRetry={search.retry}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 20, backgroundColor: "#ffffff" },
  input: {
    minHeight: 44,
    marginTop: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#8a979f",
    color: "#101820",
    fontSize: 17,
  },
});
