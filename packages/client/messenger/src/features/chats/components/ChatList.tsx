import { FlashList } from "@shopify/flash-list";
import type { ReactElement, ReactNode } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import type { ScrollHandlers } from "../../media/api";
import type { ChatListRow } from "../merge";
import { ChatRow } from "./ChatRow";

export type ChatListProps = {
  rows: readonly ChatListRow[];
  now: number;
  hasMore: boolean;
  loadingMore: boolean;
  /** Shown when there are no rows and nothing more to read. */
  empty: string;
  header: ReactElement | null;
  disabled: boolean;
  onOpen: (row: r<ChatListRow>) => void;
  onLoadMore: () => void;
  accessory?: (row: r<ChatListRow>) => ReactNode;
  /** Each row's avatar. */
  avatar?: (row: r<ChatListRow>) => ReactNode;
  /** The list's scroll events, which say when it settles (media reads wait for it). */
  scroll?: ScrollHandlers;
};

function Footer(
  props: r<Pick<ChatListProps, "hasMore" | "loadingMore" | "onLoadMore">>,
) {
  if (props.loadingMore)
    return <Text style={styles.detail}>Loading more chats…</Text>;
  if (!props.hasMore) return null;
  // Scrolling reads the next page; the button serves assistive technology.
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onLoadMore}
      style={styles.more}
    >
      <Text style={styles.moreText}>More chats</Text>
    </Pressable>
  );
}

/** The chats, read page by page as the end of the list comes into view. */
export function ChatList(props: r<ChatListProps>) {
  return (
    <FlashList
      {...props.scroll}
      data={props.rows}
      keyExtractor={(row) => `${row.summary.network}:${row.chatKey}`}
      renderItem={({ item }) => (
        <ChatRow
          row={item}
          now={props.now}
          disabled={props.disabled}
          onOpen={props.onOpen}
          avatar={props.avatar?.(item) ?? null}
          accessory={props.accessory?.(item) ?? null}
        />
      )}
      onEndReached={
        props.hasMore && !props.loadingMore ? props.onLoadMore : undefined
      }
      onEndReachedThreshold={0.5}
      ListHeaderComponent={props.header}
      ListEmptyComponent={
        props.hasMore || props.loadingMore ? null : (
          <Text style={styles.detail}>{props.empty}</Text>
        )
      }
      ListFooterComponent={
        <Footer
          hasMore={props.hasMore}
          loadingMore={props.loadingMore}
          onLoadMore={props.onLoadMore}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  detail: { marginTop: 12, color: "#35454f", fontSize: 15 },
  more: { alignSelf: "flex-start", marginVertical: 12, padding: 12 },
  moreText: { color: "#204d75", fontSize: 15, fontWeight: "600" },
});
