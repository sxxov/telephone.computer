import { FlashList } from "@shopify/flash-list";
import type { ReactElement, ReactNode } from "react";
import { View } from "react-native";
import { SecondaryButton } from "../../../ui/components/SecondaryButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { ScrollHandlers } from "../../media/api";
import type { ChatListRow } from "../merge";
import { previewSender, type LastSenders } from "../preview";
import { ChatRow } from "./ChatRow";

export type ChatListProps = {
  rows: readonly ChatListRow[];
  now: number;
  hasMore: boolean;
  loadingMore: boolean;
  /** Shown when there are no rows and nothing more to read. */
  empty: string;
  /** Above the first row; on iOS the carousel and search scroll with the rows. */
  header: ReactElement | null;
  disabled: boolean;
  onOpen: (row: r<ChatListRow>) => void;
  onLoadMore: () => void;
  /** Under a row, such as a switch to add the chat to a paid group. */
  accessory?: (row: r<ChatListRow>) => ReactNode;
  /** Each row's avatar with its photo. */
  avatar?: (row: r<ChatListRow>) => ReactNode;
  /** The newest senders' profiles, which name who spoke last in a group chat. */
  senders?: LastSenders | null;
  /** The home indicator's height: the last row scrolls clear of it. */
  bottomInset?: number;
  /** The list's scroll events, which say when it settles (media reads wait for it). */
  scroll?: ScrollHandlers;
};

function Footer(
  props: r<Pick<ChatListProps, "hasMore" | "loadingMore" | "onLoadMore">>,
) {
  const theme = useTheme();
  if (props.loadingMore)
    return (
      <View style={{ padding: theme.space.lg }}>
        <Text role="caption" color="labelSecondary" center>
          Loading more chats…
        </Text>
      </View>
    );
  if (!props.hasMore) return null;
  // Scrolling reads the next page; the button serves assistive technology.
  return (
    <SecondaryButton
      variant="text"
      label="More chats"
      onPress={props.onLoadMore}
    />
  );
}

/** Android rows are set apart by space, not by lines. */
function Gap() {
  return <View style={{ height: 4 }} />;
}

/**
 * The chats, full width, read page by page as the end of the list comes into
 * view. iOS rows are divided by hairlines inset to the text; Android rows by
 * spacing.
 */
export function ChatList(props: r<ChatListProps>) {
  const theme = useTheme();
  const senders = props.senders ?? null;
  return (
    <FlashList
      {...props.scroll}
      data={props.rows}
      extraData={senders}
      keyExtractor={(row) => `${row.summary.network}:${row.chatKey}`}
      renderItem={({ item }) => (
        <ChatRow
          row={item}
          now={props.now}
          disabled={props.disabled}
          onOpen={props.onOpen}
          avatar={props.avatar?.(item) ?? null}
          sender={previewSender(item, senders)}
          accessory={props.accessory?.(item) ?? null}
        />
      )}
      ItemSeparatorComponent={theme.platform === "android" ? Gap : undefined}
      contentContainerStyle={{ paddingBottom: props.bottomInset ?? 0 }}
      onEndReached={
        props.hasMore && !props.loadingMore ? props.onLoadMore : undefined
      }
      onEndReachedThreshold={0.5}
      ListHeaderComponent={props.header}
      ListEmptyComponent={
        props.hasMore || props.loadingMore ? null : (
          <View style={{ padding: theme.space.lg }}>
            <Text role="body" color="labelSecondary" center>
              {props.empty}
            </Text>
          </View>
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
