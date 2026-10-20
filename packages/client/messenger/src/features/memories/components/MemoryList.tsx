import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useRef, type ReactElement } from "react";
import { View } from "react-native";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { RowGap } from "../../../ui/components/PlainRow";
import { useTheme } from "../../../ui/theme/useTheme";
import type { BrowserList } from "../api";
import type { MemoryRow, PagedList } from "../history";
import { ListState, type ListStateProps } from "./ListState";
import { MemoryRowView } from "./MemoryRowView";
import { reading } from "../../../lib/copy";

export type MemoryListProps = {
  memories: BrowserList<MemoryRow>;
  /** What an empty list says. */
  empty: string;
  header: ReactElement | null;
  /** The time the rows are drawn at, for the year of their dates. */
  now: number;
};

function stateOf<T>(
  list: r<PagedList<T>>,
  failed: boolean,
  empty: string,
): Pick<ListStateProps, "state" | "text"> {
  if (failed) return { state: "failed", text: "Memories could not be read." };
  switch (list.kind) {
    case "loading":
      return { state: "loading", text: reading("memories") };
    case "changed":
      return { state: "loading", text: "Access changed. Reading again…" };
    case "unavailable":
      return { state: "empty", text: list.text };
    case "ready":
      return { state: "empty", text: empty };
  }
}

/**
 * Memories newest first, read a page at a time as the list scrolls: the plain
 * list the chat list is, with a divider under each memory on iOS and space
 * between them on Android.
 */
export function MemoryList(props: r<MemoryListProps>) {
  const theme = useTheme();
  const list = useRef<FlashListRef<r<MemoryRow>>>(null);
  const { memories } = props;
  const rows = memories.list.kind === "ready" ? memories.list.rows : [];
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
      keyExtractor={(row: r<MemoryRow>) => row.id}
      renderItem={({ item }: r<{ item: MemoryRow }>) => (
        <MemoryRowView memory={item} now={props.now} onShow={show} />
      )}
      ItemSeparatorComponent={theme.platform === "android" ? RowGap : undefined}
      onEndReached={memories.hasMore ? memories.loadMore : undefined}
      onEndReachedThreshold={0.5}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: theme.space.xxxl }}
      ListHeaderComponent={
        props.header === null ? null : (
          <View
            style={{
              paddingHorizontal: theme.space.lg,
              paddingTop: theme.space.lg,
            }}
          >
            {props.header}
          </View>
        )
      }
      ListEmptyComponent={
        <ListState
          {...stateOf(memories.list, memories.failed, props.empty)}
          {...(memories.failed ? { onRetry: memories.retry } : {})}
        />
      }
      ListFooterComponent={
        memories.loadingMore ? (
          <View style={{ paddingVertical: theme.space.lg }}>
            <ActivityLabel role="caption" label={reading("older memories")} />
          </View>
        ) : null
      }
    />
  );
}
