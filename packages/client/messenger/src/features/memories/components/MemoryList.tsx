import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useRef, type ReactElement } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import type { BrowserList } from "../api";
import type { MemoryRow, PagedList } from "../history";
import { MemoryRowView } from "./MemoryRowView";

export type MemoryListProps = {
  memories: BrowserList<MemoryRow>;
  /** What an empty list says. */
  empty: string;
  header: ReactElement | null;
};

function stateText<T>(list: r<PagedList<T>>, failed: boolean): string | null {
  if (failed) return "Memories could not be read. Try again";
  switch (list.kind) {
    case "loading":
      return "Reading memories…";
    case "changed":
      return "Access changed. Reading again…";
    case "unavailable":
      return list.text;
    case "ready":
      return null;
  }
}

/** Memories newest first, read a page at a time as the list scrolls. */
export function MemoryList(props: r<MemoryListProps>) {
  const list = useRef<FlashListRef<r<MemoryRow>>>(null);
  const { memories } = props;
  const rows = memories.list.kind === "ready" ? memories.list.rows : [];
  const state = stateText(memories.list, memories.failed);
  // A replacement further down is shown once its page is read.
  const show = (id: string) => {
    const index = rows.findIndex((row: r<MemoryRow>) => row.id === id);
    if (index >= 0) void list.current?.scrollToIndex({ index, animated: true });
    else memories.loadMore();
  };
  return (
    <FlashList
      ref={list}
      data={rows}
      keyExtractor={(row) => row.id}
      renderItem={({ item }) => <MemoryRowView memory={item} onShow={show} />}
      onEndReached={memories.hasMore ? memories.loadMore : undefined}
      onEndReachedThreshold={0.5}
      ListHeaderComponent={props.header}
      ListEmptyComponent={
        state === null ? (
          <Text style={styles.detail}>{props.empty}</Text>
        ) : (
          <Pressable
            accessibilityRole={memories.failed ? "button" : "text"}
            disabled={!memories.failed}
            onPress={memories.retry}
          >
            <Text style={styles.detail}>{state}</Text>
          </Pressable>
        )
      }
      ListFooterComponent={
        memories.loadingMore ? (
          <Text style={styles.detail}>Reading older memories…</Text>
        ) : null
      }
    />
  );
}

const styles = StyleSheet.create({
  detail: { marginTop: 12, color: "#35454f", fontSize: 15 },
});
