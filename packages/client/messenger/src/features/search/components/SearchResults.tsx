import type { SourceNetwork } from "@common/contracts/source";
import { FlashList } from "@shopify/flash-list";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { networkLabel } from "../../chats/format";
import type { SearchRow } from "../merge";
import { SearchResultRow } from "./SearchResultRow";

export type SearchResultsProps = {
  rows: readonly SearchRow[];
  now: number;
  /** Nothing has been searched for yet. */
  idle: boolean;
  searching: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  failed: readonly SourceNetwork[];
  indexing: boolean;
  onOpen: (row: r<SearchRow>) => void;
  onLoadMore: () => void;
  onRetry: () => void;
};

function Header(
  props: r<Pick<SearchResultsProps, "failed" | "indexing" | "onRetry">>,
) {
  return (
    <View>
      {props.indexing && (
        <Text style={styles.detail}>
          Older messages are still being added to search, so some matches may be
          missing.
        </Text>
      )}
      {props.failed.length > 0 && (
        <Pressable accessibilityRole="button" onPress={props.onRetry}>
          <Text style={styles.error}>
            {props.failed.map(networkLabel).join(", ")} messages could not be
            searched. Try again
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function Footer(
  props: r<Pick<SearchResultsProps, "hasMore" | "loadingMore" | "onLoadMore">>,
) {
  if (props.loadingMore)
    return <Text style={styles.detail}>Searching older messages…</Text>;
  if (!props.hasMore) return null;
  // Scrolling reads the next page; the button serves assistive technology.
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onLoadMore}
      style={styles.more}
    >
      <Text style={styles.moreText}>More results</Text>
    </Pressable>
  );
}

function emptyText(props: r<SearchResultsProps>): string | null {
  if (props.idle) return "Search the messages on this phone.";
  if (props.searching) return "Searching…";
  if (props.hasMore || props.loadingMore || props.failed.length > 0)
    return null;
  return "No messages match.";
}

/** Matching messages, newest first, read page by page as the list scrolls. */
export function SearchResults(props: r<SearchResultsProps>) {
  const empty = emptyText(props);
  return (
    <FlashList
      data={props.rows}
      keyExtractor={(row) => row.key}
      renderItem={({ item }) => (
        <SearchResultRow row={item} now={props.now} onOpen={props.onOpen} />
      )}
      onEndReached={
        props.hasMore && !props.loadingMore ? props.onLoadMore : undefined
      }
      onEndReachedThreshold={0.5}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <Header
          failed={props.failed}
          indexing={props.indexing}
          onRetry={props.onRetry}
        />
      }
      ListEmptyComponent={
        empty === null ? null : <Text style={styles.detail}>{empty}</Text>
      }
      ListFooterComponent={
        <Footer
          hasMore={props.hasMore}
          loadingMore={props.loadingMore && !props.searching}
          onLoadMore={props.onLoadMore}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  detail: { marginTop: 12, color: "#35454f", fontSize: 15 },
  error: { marginTop: 12, color: "#9a2020", fontSize: 15 },
  more: { alignSelf: "flex-start", marginVertical: 12, padding: 12 },
  moreText: { color: "#204d75", fontSize: 15, fontWeight: "600" },
});
