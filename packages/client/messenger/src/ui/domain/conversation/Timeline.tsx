import { FlashList } from "@shopify/flash-list";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { View } from "react-native";
import { KeyboardGestureArea } from "react-native-keyboard-controller";
import { useSharedValue, withSpring } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../controls/Button";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { MOTION_ROLES, physics } from "../../theme/motion";
import { Text } from "../../primitives/Text";
import { useTheme } from "../../theme/useTheme";
import { systemTimers } from "../../../timers";
import { Arrival } from "./Arrival";
import { BarUnderContext } from "./barUnder";
import { MessageListSkeleton } from "./MessageSkeleton";
import { usePinnedEnd } from "./usePinnedEnd";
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
  /**
   * The first page and everything its first paint holds (names, avatars, reactions, marks, the suggestion groups'
   * places) have arrived: the list is drawn whole (`Arrival`). Until then it is mounted and hidden, and a skeleton
   * of messages stands in after a moment, so nothing arrives into a drawn list and moves it (OWN-6).
   */
  ready: boolean;
  /**
   * How long after the screen opened (`openedAt`) the list-wide skeleton may appear, for a list that is not ready when it
   * mounts: the local page is usually there inside this, and a skeleton that flashed for less would be a jump of its own.
   * A list that is ready at its first frame (a chat opened again) shows no skeleton at all.
   */
  skeletonAfter: number;
  /** When the screen opened, on the system clock; the skeleton's wait counts from there. Left out: from the list's mount. */
  openedAt?: number;
  /** Whether the chat is a group (its placeholder messages carry an avatar column); null while no list row says. */
  group: boolean | null;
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
  /**
   * The room the dock holds above the composer's row, its one animated value (what the reply's strip or sheet takes):
   * the list makes it below its content, on the spatial default spring as the strip comes and goes (a fade under Reduce
   * Motion), the keyboard's own way, so the messages rise with the strip and never jump (OWN-2). It is not part of
   * `inset.bottom`. While the reply sheet holds the list, and for the frames after it lets go, the room changes at once,
   * as the sheet's own geometry always has, so the sheet's room hands over to the strip's with no frame between.
   */
  rise: number;
  /** How much less than its own height the keyboard lifts the list. */
  keyboardOffset: number;
  /** The reply sheet's message, held over the sheet; null while the sheet is down. */
  lift: TimelineLift | null;
  /**
   * The reply sheet has replaced the strip: it is up, but its message is not held yet (the sheet measures itself first). The
   * strip's room goes at once from this commit, as it does under a hold, instead of springing down while the sheet's room
   * comes in one frame (the list then rose with the sheet's room, fell back as the spring ran out and rose again to the hold).
   */
  sheetUp?: boolean;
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
 * How long after the reply sheet lets the list go the room above the composer still changes at once: the sheet's room hands
 * over to the strip's in one frame (the list's end is one value, never in between), and the strip's own measure settles within
 * this. Longer than the glass host takes to lay itself out, shorter than any change the reader makes next.
 */
const HANDOVER_MS = 600;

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
      // The reader's first drag: the list is theirs from here (`unpin`).
      anchor.unpin();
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
function useChatScroll(
  anchor: TimelineAnchor,
  spec: r<
    Pick<
      TimelineProps<never>,
      "keyboardOffset" | "rise" | "lift" | "sheetUp" | "ready"
    >
  >,
) {
  const { keyboardOffset, rise } = spec;
  const held = spec.lift !== null || spec.sheetUp === true;
  const theme = useTheme();
  // The anchor, told through to the scroll view's own thread (`usePinnedEnd`).
  const pin = usePinnedEnd(anchor, theme.platform === "ios");
  const reduced = useReducedMotion();
  const extra = useSharedValue(rise);
  // The strip's room before the sheet came, and when the sheet last let the list go. The dock's layout reports the room the strip
  // takes (in two steps: its glass host measures itself after React Native) a few frames after the sheet is gone, so the room
  // goes back to the strip's own in the commit that removes the sheet, and each step of its measure after it is made at once.
  const stripRoom = useRef(0);
  const wasHeld = useRef(false);
  const releasedAt = useRef(0);
  // A layout effect: a passive one ran after the frame the sheet's panel was already gone in.
  useLayoutEffect(() => {
    const released = wasHeld.current && !held;
    if (released) releasedAt.current = Date.now();
    else if (!held) stripRoom.current = rise;
    wasHeld.current = held;
    const handedOver = Date.now() - releasedAt.current < HANDOVER_MS;
    // Reduce Motion: the room is made at once, with no travel (the strip itself fades).
    if (released) extra.value = stripRoom.current;
    else if (held || handedOver || reduced.current === true) extra.value = rise;
    else extra.value = withSpring(rise, physics(MOTION_ROLES.spatial.default));
  }, [rise, held]);
  const insets = useSafeAreaInsets();
  const automatic = theme.platform === "ios" ? insets.bottom : 0;
  const onInsetChange = useCallback(
    (inset: r<{ bottom: number }>) => anchor.setPadding(inset.bottom),
    [anchor],
  );
  const scroll = useMemo(
    () => ({ offset: keyboardOffset, onInsetChange, extra, hold: pin.hold }),
    [keyboardOffset, onInsetChange, extra, pin.hold],
  );
  // The anchor reads the list's scroll events, and the frame's bar is told how far it has scrolled, so it steps to its
  // scrolled tone once messages run under it (Android).
  // While the list is hidden under its placeholders its scrolling is not the reader's: the placeholders run under the bar,
  // and say so, so the bar's tone does not change as the list arrives (OWN-6, T13); the offset it rests at is reported then.
  const bar = useContext(BarUnderContext);
  const offset = useRef(0);
  const onScroll = (event: Parameters<TimelineAnchor["onScroll"]>[0]) => {
    anchor.onScroll(event);
    offset.current = event.nativeEvent.contentOffset.y;
    if (spec.ready) bar.report(offset.current);
  };
  useEffect(() => {
    if (spec.ready) bar.report(offset.current);
  }, [spec.ready]);
  return { scroll, automatic, onScroll, anchor: pin.anchor };
}

/** One row of the timeline: a day's label, or the message the screen draws. */
function Entry<Message extends { kind: "message"; key: string }>(
  props: r<{
    item: TimelineEntry<Message>;
    render: (message: r<Message>) => ReactNode;
  }>,
) {
  const item = props.item as r<TimelineEntry<Message>>;
  return item.kind === "day" ? (
    <Day label={item.label} />
  ) : (
    props.render(item as r<Message>)
  );
}

/** Where a row stands in the hold: none while nothing is held. */
function placeOf(held: number | null, index: number): HeldPlace {
  return held !== null && index > held ? "covered" : "none";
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
 * The list in its frame: Android's gesture area that drags the keyboard down with the finger, and the arrival of the list
 * over its placeholder (`Arrival`). On iOS nothing is drawn over the top of the list: the messages run under the bar and
 * fade out under the system's soft scroll edge, a gradient with a progressive blur as in Messages (C147; the page's own
 * band down to the bar's foot covered them opaquely).
 */
function Framed(
  props: r<{
    list: ReactElement;
    ready: boolean;
    drawn: boolean;
    skeletonAfter: number;
    openedAt?: number;
    group: boolean | null;
    bottom: number;
  }>,
) {
  const theme = useTheme();
  const placed =
    theme.platform === "android" ? (
      <KeyboardGestureArea interpolator="ios" style={{ flex: 1 }}>
        {props.list}
      </KeyboardGestureArea>
    ) : (
      props.list
    );
  return (
    <View style={{ flex: 1 }}>
      <Arrival
        ready={props.ready}
        drawn={props.drawn}
        skeletonAfter={props.skeletonAfter}
        {...(props.openedAt === undefined ? {} : { openedAt: props.openedAt })}
        skeleton={
          <MessageListSkeleton bottom={props.bottom} group={props.group} />
        }
      >
        {placed}
      </Arrival>
    </View>
  );
}

/**
 * Whether the list has mounted a row: FlashList mounts none in its first cycle, and none until it has measured its
 * window, so a list shown as soon as its data is ready may show its canvas empty for a frame (OWN-6, T13). A cell's
 * `renderItem` is the sign that rows are mounted, and the next commit's layout effect (`onCommit`) says they are in the
 * tree: the reveal starts there, a frame before the cells' paint, instead of on `onLoad` or on the first report of rows
 * on screen (`onViewableItemsChanged`, which waits for the viewability delay). Both stay as the fallback for a list that
 * was laid out before it had rows.
 */
function useDrawn() {
  const [drawn, setDrawn] = useState(false);
  const rendered = useRef(false);
  return {
    drawn,
    /** `renderItem` ran: a cell is being mounted. */
    rendering: () => {
      rendered.current = true;
    },
    /** A commit's layout effect ran: its cells are mounted. */
    committed: () => {
      if (rendered.current) setDrawn(true);
    },
    mark: (rows: number) => {
      if (rows > 0) setDrawn(true);
    },
  };
}

/** What sits above the oldest message and below the newest: the start line and the screen's footer, covered while the reply sheet holds a message. */
function listEnds<Message extends { kind: "message"; key: string }>(
  props: r<TimelineProps<Message>>,
  held: number | null,
  side: number,
) {
  return {
    header: (
      <Held place="none" side={side}>
        <View style={{ paddingTop: props.inset.top }}>
          <StartLine {...props.start} />
        </View>
      </Held>
    ),
    footer:
      props.footer === null ? null : (
        <Held place={held === null ? "none" : "covered"} side={side}>
          {props.footer}
        </Held>
      ),
  };
}

/** How long after the list's rows are mounted it is taken to have settled at its end: the opening scroll (two commands, the second on the next turn, FlashList's own) is long over. */
const SETTLE_MS = 700;

/**
 * True once the list has been drawn for `SETTLE_MS`; never false again. From then on a scroll away from the end is the
 * reader's, and the anchor stops putting the list back (`unpin`).
 */
function useSettled(drawn: boolean, anchor: TimelineAnchor): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!drawn || settled) return;
    return systemTimers.after(SETTLE_MS, () => {
      anchor.unpin();
      setSettled(true);
    });
  }, [drawn, settled, anchor]);
  return settled;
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
  const chat = useChatScroll(props.anchor, props);
  const { anchor } = chat;
  const { held, letGo } = useLift(anchor, props.lift);
  const arrived = useDrawn();
  // `r<>` of a type parameter is opaque to TypeScript: each row of `r<{ rows: Message[] }>` is an `r<Message>`.
  const rows = props.rows as readonly r<TimelineEntry<Message>>[];
  // The rows draw again when the hold changes which of them are hidden.
  const extraData = useMemo(
    () => ({ env: props.extraData, held }),
    [props.extraData, held],
  );
  const side = theme.spacing[4];
  const ends = listEnds(props, held, side);
  // The scroll indicator waits until the list has settled at its end: the platform shows it for any scroll, and the list's own scroll to its end as it opens (a position it is put at, not one the reader made) flashed it (Android, T13).
  const indicator = useSettled(arrived.drawn, anchor);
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
        onCommitLayoutEffect={() => {
          anchor.onCommit();
          arrived.committed();
        }}
        data={rows}
        keyExtractor={(row) => row.key}
        getItemType={(row) =>
          row.kind === "day" ? "day" : props.typeOf(row as r<Message>)
        }
        extraData={extraData}
        renderItem={({ item, index }) => {
          arrived.rendering();
          return (
            <Held place={placeOf(held, index)} side={side}>
              <Entry item={item} render={props.renderMessage} />
            </Held>
          );
        }}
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
        onLoad={() => arrived.mark(rows.length)}
        onViewableItemsChanged={({ viewableItems }) => {
          arrived.mark(viewableItems.length);
          visibleRange(viewableItems, props.onVisible);
        }}
        showsVerticalScrollIndicator={indicator}
        ListHeaderComponent={ends.header}
        ListFooterComponent={ends.footer}
      />
    </ChatScrollContext>
  );
  return (
    <Framed
      list={list}
      // The data is in; the list is shown at once when it was in at the first frame, else once its rows are mounted (an empty chat has none to wait for).
      ready={props.ready}
      drawn={arrived.drawn || rows.length === 0}
      skeletonAfter={props.skeletonAfter}
      {...(props.openedAt === undefined ? {} : { openedAt: props.openedAt })}
      group={props.group}
      // The skeleton rests where the content ends: above the composer (iOS's own inset adds the home indicator's room to the list's padding).
      bottom={props.inset.bottom + chat.automatic}
    />
  );
}
