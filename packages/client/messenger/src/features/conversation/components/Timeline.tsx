import type {
  Profile,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { FlashList } from "@shopify/flash-list";
import type { ReactElement, ReactNode } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import type { ScrollHandlers } from "../../media/api";
import type { BottomAnchor } from "../anchor";
import type { Replies } from "../replies";
import { senderLabel } from "../senders";
import { MessageRow } from "./MessageRow";

export type TimelineProps = {
  /** Oldest first; the list opens at the newest, at the bottom. */
  events: readonly TimelineEvent[];
  replies: Replies;
  /** The senders' profiles by sender id; a sender not in it shows a fallback. */
  senders: ReadonlyMap<string, r<Profile>>;
  /** Messages from this account are the user's own. */
  ownId: string;
  now: number;
  loading: boolean;
  failed: boolean;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onRetry: () => void;
  /** The newest and oldest sequences on screen. */
  onVisible: (newest: string, oldest: string) => void;
  actions?: (event: r<TimelineEvent>) => ReactNode;
  /** Each message's attachment view. */
  media?: (event: r<TimelineEvent>) => ReactNode;
  /** The list's scroll events, which say when it settles (media reads wait for it). */
  scroll?: ScrollHandlers;
  footer: ReactElement | null;
  /** Keeps the newest rows in view as the list shrinks (the keyboard opens). */
  anchor: BottomAnchor;
};

type StartProps = Pick<
  TimelineProps,
  "loading" | "failed" | "hasOlder" | "loadingOlder" | "onLoadOlder" | "onRetry"
> & { empty: boolean };

/** What sits above the oldest loaded message. */
function Start(props: r<StartProps>) {
  if (props.failed)
    return (
      <Pressable
        accessibilityRole="button"
        onPress={props.onRetry}
        style={styles.action}
      >
        <Text style={styles.detail}>Messages could not be read. Try again</Text>
      </Pressable>
    );
  if (props.loading || props.loadingOlder)
    return <Text style={styles.detail}>Loading messages…</Text>;
  if (props.hasOlder)
    // Scrolling up reads the next page; the button serves assistive technology.
    return (
      <Pressable
        accessibilityRole="button"
        onPress={props.onLoadOlder}
        style={styles.action}
      >
        <Text style={styles.actionText}>Earlier messages</Text>
      </Pressable>
    );
  return (
    <Text style={styles.detail}>
      {props.empty
        ? "No messages in this chat on this phone."
        : "Start of this chat on this phone."}
    </Text>
  );
}

// A row counts as on screen once any of it shows; fixed for the list's life.
const VIEWABILITY = { itemVisiblePercentThreshold: 1 };

/** Reports the on-screen range; the list is oldest first. */
function visibleRange(
  viewable: readonly r<{ item: TimelineEvent | null }>[],
  onVisible: TimelineProps["onVisible"],
): void {
  const oldest = viewable[0]?.item?.sequence;
  const newest = viewable.at(-1)?.item?.sequence;
  if (oldest !== undefined && newest !== undefined) onVisible(newest, oldest);
}

/**
 * A chat's messages, newest at the bottom. FlashList 2 has no `inverted`;
 * the list starts rendering from the bottom, keeps its position when older
 * pages arrive above, and reads the next older page near the top. Its
 * anchor keeps the bottom edge in place as it shrinks, as an inverted
 * list's is.
 */
export function Timeline(props: r<TimelineProps>) {
  return (
    <FlashList
      {...props.scroll}
      ref={props.anchor.attach}
      onScroll={props.anchor.onScroll}
      onLayout={props.anchor.onLayout}
      onContentSizeChange={props.anchor.onContentSizeChange}
      data={props.events}
      keyExtractor={(event) => event.sequence}
      // Names arrive after the messages; a new map draws the rows again.
      extraData={props.senders}
      renderItem={({ item }) => (
        <MessageRow
          event={item}
          quote={props.replies.targetOf.get(item.sequence)}
          sender={senderLabel(item.senderId, props.senders.get(item.senderId))}
          mine={item.senderId === props.ownId}
          now={props.now}
          media={props.media?.(item) ?? null}
          actions={props.actions?.(item) ?? null}
        />
      )}
      maintainVisibleContentPosition={{
        startRenderingFromBottom: true,
        autoscrollToBottomThreshold: 0.2,
        // A gliding scroll reports positions short of the end on its way,
        // which the anchor would take for the reader scrolling away.
        animateAutoScrollToBottom: false,
      }}
      onStartReached={
        props.hasOlder && !props.loadingOlder ? props.onLoadOlder : undefined
      }
      onStartReachedThreshold={0.5}
      // Dragging the messages, or tapping beside a button, puts the keyboard
      // away; a button tapped while typing still acts at once.
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      viewabilityConfig={VIEWABILITY}
      onViewableItemsChanged={({ viewableItems }) =>
        visibleRange(viewableItems, props.onVisible)
      }
      ListHeaderComponent={
        <Start
          empty={props.events.length === 0}
          failed={props.failed}
          loading={props.loading}
          hasOlder={props.hasOlder}
          loadingOlder={props.loadingOlder}
          onLoadOlder={props.onLoadOlder}
          onRetry={props.onRetry}
        />
      }
      ListFooterComponent={props.footer}
    />
  );
}

const styles = StyleSheet.create({
  detail: {
    marginVertical: 12,
    textAlign: "center",
    color: "#35454f",
    fontSize: 14,
  },
  action: { alignSelf: "center", marginVertical: 8, padding: 10 },
  actionText: { color: "#204d75", fontSize: 15, fontWeight: "600" },
});
