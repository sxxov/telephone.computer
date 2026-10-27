import { FlashList } from "@shopify/flash-list";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { View } from "react-native";
import { KeyboardGestureArea } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../controls/Button";
import { Text } from "../../primitives/Text";
import { useTheme } from "../../theme/useTheme";
import { BarUnderContext } from "./barUnder";
import { ChatScrollContext, ChatScrollView } from "./ChatScrollView";
import { Held, type HeldPlace } from "./Held";
import type {
  TimelineAnchor,
  TimelineDrag,
  TimelineLift,
} from "./timelineTypes";

/** A day's label in the timeline, above its first message. */
type TimelineDay = { kind: "day"; key: string; label: string };

/** A row of the timeline: a day's label, or a message the screen draws. */
export type TimelineEntry<Message> = TimelineDay | Message;

export type TimelineProps<Message extends { kind: "message"; key: string }> = {
  /** Oldest first; the list opens at the newest, at the bottom. */
  rows: readonly TimelineEntry<Message>[];
  /** A row's kind for the list's recycling: "text", "media". */
  typeOf: (message: r<Message>) => string;
  /** One message, with its bubble and what goes under it. */
  renderMessage: (message: r<Message>) => ReactNode;
  /** Draws the rows again when it changes: names and memories arrive after the messages. */
  extraData: unknown;
  /** What sits above the oldest message: what is happening, or a button that reads on. */
  start: { text: string; onPress?: () => void };
  /** The person scrolled near the oldest message: read older ones. */
  onOlder?: () => void;
  /** The newest and oldest messages on screen. */
  onVisible: (newest: r<Message>, oldest: r<Message>) => void;
  /** The list's drag handlers: how far a drag went (a long one shrinks the reply sheet back). */
  scroll?: TimelineDrag;
  footer: ReactElement | null;
  /** Keeps the newest rows in view as content grows below a list that shows its end. */
  anchor: TimelineAnchor;
  /** Where content starts below the floating bar, and ends above the floating composer. */
  inset: { top: number; bottom: number };
  /** How much less than its own height the keyboard lifts the list. */
  keyboardOffset: number;
  /** The reply sheet's message, held over the sheet; null while the sheet is down. */
  lift: TimelineLift | null;
};

/** A line above the oldest message: what is happening, or a button that reads on. */
function StartLine(props: r<{ text: string; onPress?: () => void }>) {
  const theme = useTheme();
  if (props.onPress === undefined)
    return (
      <View style={{ paddingVertical: theme.spacing[3] }}>
        <Text textStyle="caption" tone="secondary" align="center">
          {props.text}
        </Text>
      </View>
    );
  return (
    <View style={{ alignItems: "center" }}>
      <Button
        label={props.text}
        emphasis="tertiary"
        size="small"
        onPress={props.onPress}
      />
    </View>
  );
}

/** A day label, centred above its day's messages. */
function Day(props: r<{ label: string }>) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: "center", paddingTop: theme.spacing[3] }}>
      <Text textStyle="caption" strong tone="secondary" heading>
        {props.label}
      </Text>
    </View>
  );
}

/**
 * The list starts at its end and keeps its place as older pages arrive. A
 * gliding scroll reports positions short of the end on its way, which the
 * anchor would take for the reader scrolling away, so it does not glide.
 */
const FROM_BOTTOM = {
  startRenderingFromBottom: true,
  autoscrollToBottomThreshold: 0.2,
  animateAutoScrollToBottom: false,
};

// A row counts as on screen once any of it shows; fixed for the list's life.
const VIEWABILITY = { itemVisiblePercentThreshold: 1 };

/**
 * The reply sheet's hold on the list (DR-17): while the sheet is up, its
 * message is held floating just over it; the rows after it, which the sheet
 * covers, are hidden so none shows between the message and the sheet, and
 * everything else is dimmed, so the message stands out by tone (§0 R-9). A
 * drag of the list hands it back to the reader: the rows show again and the
 * message is no longer held.
 */
function useLift(
  anchor: TimelineAnchor,
  lift: r<TimelineLift> | null,
): { held: number | null; letGo: () => void } {
  const [freed, setFreed] = useState<string | null>(null);
  const key = lift?.key ?? null;
  const holding = lift !== null && freed !== key;
  const index = lift?.index ?? -1;
  const above = lift?.above ?? 0;
  useEffect(() => {
    if (lift === null) anchor.release();
    else if (holding) anchor.lift({ index, above });
  }, [anchor, key, holding, index, above]);
  return {
    held: holding ? index : null,
    letGo: () => {
      if (!holding) return;
      anchor.letGo();
      setFreed(key);
    },
  };
}

/**
 * What the timeline tells its scroll view, and its anchor of the room below
 * the content: the keyboard's padding. The home indicator's height, which
 * iOS's automatic content inset adds, is returned for the content's own
 * padding and is not the anchor's: React Native scrolls a list to its end
 * without that inset, and the padding makes the end it scrolls to clear of
 * the indicator, so that is where the list rests and the anchor's end. Told
 * the room as well, the anchor put its end that far past where the list
 * rests: the list never showed its end, what it was owed by a follow never
 * cleared, and a change under a list scrolled up (a reaction's capsule)
 * took it to the end (AD5-12).
 */
function useChatScroll(anchor: TimelineAnchor, keyboardOffset: number) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const automatic = theme.platform === "ios" ? insets.bottom : 0;
  const onInsetChange = useCallback(
    (inset: r<{ bottom: number }>) => anchor.setPadding(inset.bottom),
    [anchor],
  );
  const scroll = useMemo(
    () => ({ offset: keyboardOffset, onInsetChange }),
    [keyboardOffset, onInsetChange],
  );
  // The anchor reads the list's scroll events, and the frame's bar is told how far it has scrolled, so it steps to its
  // scrolled tone once messages run under it (Android).
  const bar = useContext(BarUnderContext);
  const onScroll = (event: Parameters<TimelineAnchor["onScroll"]>[0]) => {
    anchor.onScroll(event);
    bar.report(event.nativeEvent.contentOffset.y);
  };
  return { scroll, automatic, onScroll };
}

/** Where a row stands in the hold: none while nothing is held. */
function placeOf(held: number | null, index: number): HeldPlace {
  if (held === null) return "none";
  if (index < held) return "dimmed";
  return index === held ? "held" : "covered";
}

/** Reports the on-screen range of messages; day labels are not messages. */
function visibleRange<Message extends { kind: "message" }>(
  viewable: readonly r<{ item: TimelineEntry<Message> | null }>[],
  onVisible: (newest: r<Message>, oldest: r<Message>) => void,
): void {
  const messages = viewable.flatMap(
    (entry: r<{ item: TimelineEntry<Message> | null }>) =>
      entry.item === null || entry.item.kind === "day"
        ? []
        : [entry.item as r<Message>],
  );
  const oldest = messages[0];
  const newest = messages.at(-1);
  if (oldest !== undefined && newest !== undefined) onVisible(newest, oldest);
}

/**
 * A chat's messages, newest at the bottom (ui-library.md §7.10): FlashList
 * starting from the bottom, keeping its place when older pages arrive above
 * and reading the next older page near the top. Its scroll view follows the
 * keyboard (`ChatScrollView`), so the messages and the composer rise together
 * and dragging the list down puts the keyboard away as the finger moves
 * (Android through a keyboard gesture area around it); its anchor keeps the
 * bottom edge in place as content grows. The composer floats over it, so its
 * content ends above it (`inset`); the native bar floats over it on iOS, which
 * the list's automatic content inset accounts for.
 */
export function Timeline<Message extends { kind: "message"; key: string }>(
  props: r<TimelineProps<Message>>,
) {
  const theme = useTheme();
  const { anchor } = props;
  const chat = useChatScroll(anchor, props.keyboardOffset);
  const { held, letGo } = useLift(anchor, props.lift);
  // `r<>` of a type parameter is opaque to TypeScript: each row of `r<{ rows: Message[] }>` is an `r<Message>`.
  const rows = props.rows as readonly r<TimelineEntry<Message>>[];
  // The rows draw again when the hold changes which of them are dimmed or hidden.
  const extraData = useMemo(
    () => ({ env: props.extraData, held }),
    [props.extraData, held],
  );
  const side = theme.spacing[4];
  const list = (
    <ChatScrollContext value={chat.scroll}>
      <FlashList
        {...props.scroll}
        onScrollBeginDrag={(event) => {
          letGo();
          props.scroll?.onScrollBeginDrag(event);
        }}
        renderScrollComponent={ChatScrollView}
        // iOS starts the messages below the transparent bar.
        contentInsetAdjustmentBehavior="automatic"
        ref={anchor.attach}
        onScroll={chat.onScroll}
        onLayout={anchor.onLayout}
        onContentSizeChange={anchor.onContentSizeChange}
        onCommitLayoutEffect={anchor.onCommit}
        data={rows}
        keyExtractor={(row) => row.key}
        getItemType={(row) =>
          row.kind === "day" ? "day" : props.typeOf(row as r<Message>)
        }
        extraData={extraData}
        renderItem={({ item, index }) => (
          <Held place={placeOf(held, index)} side={side}>
            {item.kind === "day" ? (
              <Day label={item.label} />
            ) : (
              props.renderMessage(item as r<Message>)
            )}
          </Held>
        )}
        // React Native's scroll to the end, which FlashList and the anchor use and which the list rests at, reaches the content and the scroll view's own inset, not the adjusted inset the home indicator adds on iOS (AD1-32): the list rested that far short of the true end, the home indicator's height, and its last row sat under the composer (AD4-11). That room is content too, so the end React Native scrolls to is clear of the composer.
        contentContainerStyle={{
          paddingBottom: props.inset.bottom + chat.automatic,
        }}
        maintainVisibleContentPosition={FROM_BOTTOM}
        onStartReached={props.onOlder}
        onStartReachedThreshold={0.5}
        // Dragging down follows the finger with the keyboard; a tap while typing acts at once.
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        viewabilityConfig={VIEWABILITY}
        onViewableItemsChanged={({ viewableItems }) =>
          visibleRange(viewableItems, props.onVisible)
        }
        ListHeaderComponent={
          <Held place={held === null ? "none" : "dimmed"} side={side}>
            <View style={{ paddingTop: props.inset.top }}>
              <StartLine {...props.start} />
            </View>
          </Held>
        }
        ListFooterComponent={
          props.footer === null ? null : (
            <Held place={held === null ? "none" : "covered"} side={side}>
              {props.footer}
            </Held>
          )
        }
      />
    </ChatScrollContext>
  );
  // Android drags the keyboard down with a gesture area around the list.
  return theme.platform === "android" ? (
    <KeyboardGestureArea interpolator="ios" style={{ flex: 1 }}>
      {list}
    </KeyboardGestureArea>
  ) : (
    list
  );
}
