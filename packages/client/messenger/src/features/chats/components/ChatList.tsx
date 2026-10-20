import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { View } from "react-native";
import { HIDDEN } from "../../../ui/components/a11y";
import { ActivityLabel } from "../../../ui/components/ActivityLabel";
import { ExpressiveShape } from "../../../ui/components/ExpressiveShape";
import { Icon } from "../../../ui/components/Icon";
import { Loading } from "../../../ui/components/Loading";
import { SecondaryButton } from "../../../ui/components/SecondaryButton";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import type { LargeTitleList } from "../../../ui/shell/LargeTitle";
import type { ScrollHandlers } from "../../media/api";
import type { ChatList as ChatListState } from "../api";
import type { ChatListRow } from "../merge";
import { ChatRow } from "./ChatRow";
import { TRY_AGAIN, reading } from "../../../lib/copy";

export type ChatListProps = {
  rows: readonly ChatListRow[];
  now: number;
  hasMore: boolean;
  loadingMore: boolean;
  /** Shown when there are no rows and nothing is being read. */
  empty: string;
  /** The first read of the chats as a wait with a budget (C131): said while there are no rows, with a way to ask again once it is overdue. */
  reading: ChatListState["reading"];
  /** Asks again for a first read that never answered, or a page that failed. */
  onRetry: () => void;
  /**
   * The list shows another view of the chats when this changes. Android scrolls
   * to the top then, as a tab row does; iOS leaves its offset, which already
   * counts the large title's inset.
   */
  viewKey: string;
  /** Above the first row; on iOS the carousel and search scroll with the rows. */
  header: ReactElement | null;
  disabled: boolean;
  onOpen: (row: r<ChatListRow>) => void;
  onLoadMore: () => void;
  /** Under a row, such as a switch to add the chat to a paid group. */
  accessory?: (row: r<ChatListRow>) => ReactNode;
  /** Each row's avatar with its photo. */
  avatar?: (row: r<ChatListRow>) => ReactNode;
  /** The home indicator's height: the last row scrolls clear of it. */
  bottomInset?: number;
  /** The list's scroll events, which say when it settles (media reads wait for it). */
  scroll?: ScrollHandlers;
  /**
   * Android: the large title over the top of the list (`LargeTitleHeader`):
   * the list's offset moves it, and the first row starts below it.
   */
  largeTitle?: LargeTitleList | null;
};

function Footer(
  props: r<
    Pick<ChatListProps, "hasMore" | "loadingMore" | "onLoadMore" | "reading">
  >,
) {
  const theme = useTheme();
  if (props.loadingMore)
    return (
      <ActivityLabel
        label="Loading more chats…"
        role="caption"
        layout={{ margin: theme.space.lg }}
      />
    );
  // While the first read is pending its pages come with it: there is nothing to ask for yet.
  if (!props.hasMore || props.reading !== null) return null;
  // Scrolling reads the next page; the button serves assistive technology.
  return (
    <SecondaryButton
      variant="text"
      label="More chats"
      onPress={props.onLoadMore}
    />
  );
}

/** What the list says, with the system's activity indicator, while it has no rows and a read is still going: the first read, or pages held back. */
const READING = reading("chats");

/** What it says when the first read is past its budget; the person can ask again. */
const OVERDUE =
  "Reading your chats from this phone is taking longer than it should.";

type EmptyProps = Pick<
  ChatListProps,
  "empty" | "reading" | "hasMore" | "loadingMore" | "onRetry"
>;

/** Android's hero shape on an empty list: Material 3 Expressive's 12-sided cookie (ui.md 1.10), with its glyph. */
const HERO = 96;
const HERO_GLYPH = 40;

/**
 * Android: the wait for the first read as M3 Expressive's loading indicator,
 * the polygon morphing through Material's shapes, over its words; iOS: the
 * system spinner beside them.
 */
function Reading() {
  const theme = useTheme();
  if (theme.platform === "ios")
    return (
      <ActivityLabel label={READING} layout={{ margin: theme.space.lg }} />
    );
  return (
    <View
      style={{
        alignItems: "center",
        gap: theme.space.sm,
        paddingVertical: theme.space.xxxl,
      }}
    >
      <Loading label={READING} />
      {/* The indicator says it to a screen reader; the words are for the eye. */}
      <View {...HIDDEN}>
        <Text role="callout" color="mutedForeground" center>
          {READING}
        </Text>
      </View>
    </View>
  );
}

/** What an empty list says: on Android under a hero glyph in an expressive shape, as M3 Expressive draws an empty state. */
function Nothing(props: r<{ text: string }>) {
  const theme = useTheme();
  const words = (
    <Text role="body" color="mutedForeground" center>
      {props.text}
    </Text>
  );
  if (theme.platform === "ios")
    return <View style={{ padding: theme.space.lg }}>{words}</View>;
  return (
    <View
      style={{
        alignItems: "center",
        gap: theme.space.lg,
        padding: theme.space.lg,
        paddingTop: theme.space.xxxl,
      }}
    >
      <ExpressiveShape
        shape={{ role: "hero" }}
        size={HERO}
        fill={theme.tokens.container}
      >
        <Icon name="chats" size={HERO_GLYPH} color="accentForeground" />
      </ExpressiveShape>
      {words}
    </View>
  );
}

/**
 * What an empty list says. Chats still being read (the first read, or pages the
 * list is waiting on) say so, so "More chats" never shows over a blank list; a
 * first read past its budget says why and offers Try again as a native button.
 */
function Empty(props: r<EmptyProps>) {
  const theme = useTheme();
  const waiting =
    props.reading === "reading" || props.hasMore || props.loadingMore;
  if (props.reading === "overdue")
    return (
      <View style={{ padding: theme.space.lg, gap: theme.space.sm }}>
        <Text role="body" color="mutedForeground" center>
          {OVERDUE}
        </Text>
        <SecondaryButton
          variant="text"
          label={TRY_AGAIN}
          onPress={props.onRetry}
        />
      </View>
    );
  if (waiting) return <Reading />;
  return <Nothing text={props.empty} />;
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
  const list = useRef<FlashListRef<ChatListRow>>(null);
  const android = theme.platform === "android";
  useEffect(() => {
    if (android) list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [android, props.viewKey]);
  return (
    <FlashList
      {...props.scroll}
      {...(props.largeTitle == null
        ? {}
        : { onScroll: props.largeTitle.onScroll, scrollEventThrottle: 16 })}
      ref={list}
      // On iOS the system starts the rows below the transparent bar and keeps
      // them clear of the home indicator, and the large title collapses as
      // this list, the screen's first scroll view, scrolls.
      contentInsetAdjustmentBehavior="automatic"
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
      ItemSeparatorComponent={android ? Gap : undefined}
      // Android: the first row sits 8 dp under the Space tabs, which stay above the list (with the large title, over its top).
      contentContainerStyle={
        android
          ? {
              paddingTop: theme.space.sm + (props.largeTitle?.inset ?? 0),
              paddingBottom: props.bottomInset ?? 0,
            }
          : { paddingBottom: props.bottomInset ?? 0 }
      }
      onEndReached={
        props.hasMore && !props.loadingMore ? props.onLoadMore : undefined
      }
      onEndReachedThreshold={0.5}
      ListHeaderComponent={props.header}
      ListEmptyComponent={
        <Empty
          empty={props.empty}
          reading={props.reading}
          hasMore={props.hasMore}
          loadingMore={props.loadingMore}
          onRetry={props.onRetry}
        />
      }
      ListFooterComponent={
        <Footer
          hasMore={props.hasMore}
          loadingMore={props.loadingMore}
          onLoadMore={props.onLoadMore}
          reading={props.reading}
        />
      }
    />
  );
}
