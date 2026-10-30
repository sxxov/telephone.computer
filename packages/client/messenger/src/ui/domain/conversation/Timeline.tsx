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
import {
  View,
  type LayoutChangeEvent,
  type ScrollViewProps,
} from "react-native";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { KeyboardGestureArea } from "react-native-keyboard-controller";
import Reanimated, {
  LinearTransition,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../controls/Button";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { MOTION_ROLES, physics } from "../../theme/motion";
import { Text } from "../../primitives/Text";
import { useTheme } from "../../theme/useTheme";
import { Arrival } from "./Arrival";
import { MessageListSkeleton } from "./MessageSkeleton";
import { ChatScrollContext, ChatScrollView } from "./ChatScrollView";
import { type FieldGrowth } from "./fieldGrowth";
import { markFresh } from "./freshRows";
import { Held } from "./Held";
import { placeOf, useHiddenRow } from "./heldRow";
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
   * What the composer's own content holds above its row besides the reply's strip or sheet (the notices, an attachment),
   * which the list makes room for on the spatial default spring (a fade under Reduce Motion), the keyboard's own way (OWN-2).
   * It is not part of `inset.bottom`.
   */
  rise: number;
  /**
   * The room the dock holds for the reply's strip or sheet, one value written only by the dock's moves (UL-71): the list makes it
   * below its content and moves its offset by its change in the same frame, so the messages rise with the strip and with the
   * sheet and never jump. `moving` is true while a move runs.
   */
  dock?: {
    room: SharedValue<number>;
    /** How much taller than one line the composer's field is now (C150): the list makes that room at its end, and the keyboard controller moves the offset with it. */
    field?: FieldGrowth;
  };
  /** How much less than its own height the keyboard lifts the list. */
  keyboardOffset: number;
  /** The reply sheet's message, held over the sheet; null while the sheet is down. */
  lift: TimelineLift | null;
  /**
   * The reply sheet is up, from its first commit: the keyboard controller leaves the offset to the hold, so the sheet's room is not
   * followed by a move of the offset in one frame before the hold's own scroll (W4-SHEET-3).
   */
  sheetUp?: boolean;
  /** The row of the sheet's message, in the rows, while the sheet is up: hidden under the menu's lifted copy of it, when there is one. */
  heldRow?: number | null;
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

/** What the hold reads of the timeline's props. */
type LiftSpec = {
  lift: TimelineLift | null;
  rows: readonly unknown[];
  /** The notices' room the list's frame leaves above the dock besides the sheet's. */
  rise: number;
};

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
  spec: r<LiftSpec>,
  sheetUp: boolean,
): { held: number | null; letGo: () => void } {
  const { lift } = spec;
  const count = spec.rows.length;
  const { rise } = spec;
  const [freed, setFreed] = useState<string | null>(null);
  const key = lift?.key ?? null;
  const holding = lift !== null && freed !== key;
  const index = lift?.index ?? -1;
  const above = lift?.above ?? 0;
  const room = lift?.room ?? 0;
  // A layout effect: in the commit that brings the sheet or takes it away, before the dock's own moves of that commit are sent on to the UI
  // thread, so the list's landing is known when the room moves back (a passive effect ran a frame or more after it).
  useLayoutEffect(() => {
    // Not while the sheet is up and has no place for the message yet: the menu's lifted copy is let go only with the sheet.
    if (lift === null) {
      if (!sheetUp) anchor.release();
    } else if (holding)
      // The row's bottom stands `above` over the screen's bottom; the list's frame itself ends above the dock by the room (the sheet's, the notices' and the field's growth, which the sheet's top stands over), so the offset is from the frame's bottom edge: `above` less the room the frame leaves.
      anchor.lift({ index: count - 1 - index, above: above - rise - room });
  }, [anchor, key, holding, index, above, rise, room, sheetUp]);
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
    /** The room the list's frame leaves at its bottom: the dock's, the field's growth and the notices'. */
    extra: SharedValue<number>;
  }>,
) {
  const theme = useTheme();
  const { extra } = props;
  const frame = useAnimatedStyle(() => ({ marginBottom: extra.value }));
  const sized = (
    <Reanimated.View style={[{ flex: 1 }, frame]}>{props.list}</Reanimated.View>
  );
  const placed =
    theme.platform === "android" ? (
      <KeyboardGestureArea interpolator="ios" style={{ flex: 1 }}>
        {sized}
      </KeyboardGestureArea>
    ) : (
      sized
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

/** A row counts as on screen once any of it shows; fixed for the list's life. */
const VIEWABILITY = { itemVisiblePercentThreshold: 1 };

/** The rows move to their new places on the glide's spring when one arrives or changes height (a send, a late group, a composer that grows). */
const GLIDE = physics(MOTION_ROLES.spatial.glide);
const LAYOUT = LinearTransition.springify()
  .stiffness(GLIDE.stiffness)
  .damping(GLIDE.damping)
  .mass(GLIDE.mass);

/** Where a new row waits until it is measured: below the list's end, out of sight. */
const WAITING = 4000;

/** Which rows are new at the list's end since it first drew (`markFresh`), by key. */
function useFreshRows(rows: readonly r<{ key: string }>[]) {
  const seen = useRef(new Map<string, boolean>());
  const started = useRef(false);
  useMemo(() => {
    markFresh(seen.current, rows, started.current);
    started.current = true;
  }, [rows]);
  return seen.current;
}

/**
 * One row of the list. A row that is new at the list's end enters from one of its own heights below its place, on the spring the rows
 * it pushes up move on (`LAYOUT`): the two move together and nothing is drawn over another (N1). Until it is measured it waits out of
 * sight below the end, so it is never drawn in its place for a frame while the rows above are still where they were.
 */
function Rise(
  props: r<{ fresh: boolean; done: () => void; children: ReactNode }>,
) {
  const { fresh, done } = props;
  const reduced = useReducedMotion();
  const lift = useSharedValue(fresh ? WAITING : 0);
  const entered = useRef(false);
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: lift.value }],
  }));
  const onLayout = (event: r<LayoutChangeEvent>) => {
    if (!fresh || entered.current) return;
    entered.current = true;
    done();
    if (reduced.current === true) {
      lift.value = 0;
      return;
    }
    lift.value = event.nativeEvent.layout.height;
    lift.value = withSpring(0, { ...GLIDE, overshootClamping: true });
  };
  return (
    <Reanimated.View onLayout={onLayout} style={style}>
      {props.children}
    </Reanimated.View>
  );
}

/** A cell clips its row to the frame the layout animation has reached. */
const CLIP = { overflow: "hidden" } as const;

/** The list's scroll view: one component for the list's life (the list takes its type). */
function renderScroll(
  props: r<ScrollViewProps>,
): ReactElement<ScrollViewProps> {
  return <ChatScrollView {...(props as ScrollViewProps)} />;
}

/**
 * What the timeline tells its scroll view (the keyboard's offset), and the room the list's end makes besides the composer's row: the
 * notices' on their own spring, the dock's (the reply strip's or sheet's, written by the dock's own moves) and the field's growth. That room
 * is the list's own frame ending above the dock, as one value on the UI thread (`Framed`): an inverted list's rows stand on its bottom
 * edge, so they rise with the dock's top in the same frame, whatever the offset. The keyboard controller followed the same room as a
 * padding, writing the offset each frame from a scroll position a frame stale, and lost half of it (the strip and a two-line field: the dock's
 * top rose 85 pt and the list 44).
 */
function useChatScroll(
  spec: r<Pick<TimelineProps<never>, "keyboardOffset" | "rise" | "dock">>,
  holding: boolean,
) {
  // The dock's shared values are library handles, handed on as they are and never written here; `r<>` made them read-only deep.
  const dock = spec.dock as TimelineProps<never>["dock"];
  const { keyboardOffset, rise } = spec;
  const reduced = useReducedMotion();
  const inflow = useSharedValue(rise);
  // Without a dock (the kit's own pages) there is no room beyond the notices'.
  const none = useSharedValue(0);
  const room = dock?.room ?? none;
  const field = dock?.field?.grown ?? none;
  const extra = useDerivedValue(() => inflow.value + room.value + field.value);
  useLayoutEffect(() => {
    // Reduce Motion: the room is made at once, with no travel.
    if (reduced.current === true) inflow.value = rise;
    else inflow.value = withSpring(rise, physics(MOTION_ROLES.spatial.default));
  }, [rise]);
  const scroll = useMemo(
    () => ({ offset: keyboardOffset, holding }),
    [keyboardOffset, holding],
  );
  return { scroll, extra };
}

/**
 * The room below the newest message that the composer's row holds: its height at once, as the layout measures it. The field's growth
 * line by line is not here: it is the dock's `FieldGrowth`, on its own spring in the list's end room (`useChatScroll`), and a spring
 * on this height as well moved the list the other way while that one moved (a draft's page drifted down on opening).
 */
function EndRoom(props: r<{ room: number; children: ReactNode }>) {
  return (
    <View>
      {props.children}
      <View style={{ height: props.room }} />
    </View>
  );
}

/** Reports the on-screen range of messages; the rows come newest first, and day labels are not messages. */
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
  const newest = messages[0];
  const oldest = messages.at(-1);
  if (oldest !== undefined && newest !== undefined) onVisible(newest, oldest);
}

/** The list's report of what is on screen, as one handler for the list's life (the list does not take a new one on the fly). */
function useViewable<Message extends { kind: "message" }>(
  onVisible: (newest: r<Message>, oldest: r<Message>) => void,
) {
  const latest = useRef(onVisible);
  useEffect(() => {
    latest.current = onVisible;
  });
  return useCallback(
    (change: r<{ viewableItems: { item: TimelineEntry<Message> | null }[] }>) =>
      visibleRange(
        change.viewableItems,
        (newest: r<Message>, oldest: r<Message>) =>
          latest.current(newest, oldest),
      ),
    [],
  );
}

/**
 * What sits at the list's two ends: at its start, the bottom, the footer the screen gives and then the composer's room (covered while the
 * reply sheet holds a message); at its far end, the top, the start line below the floating bar.
 */
function listEnds<Message extends { kind: "message"; key: string }>(
  props: r<TimelineProps<Message>>,
  place: r<{ held: number | null; side: number; room: number; bar: number }>,
) {
  const { held, side } = place;
  return {
    bottom: (
      <EndRoom room={place.room}>
        {props.footer === null ? null : (
          <Held place={held === null ? "none" : "covered"} side={side}>
            {props.footer}
          </Held>
        )}
      </EndRoom>
    ),
    top: (
      <Held place="none" side={side}>
        <View style={{ paddingTop: props.inset.top + place.bar }}>
          <StartLine {...props.start} />
        </View>
      </Held>
    ),
  };
}

/**
 * A chat's messages, newest at the bottom (ui-library.md §7.10), laid out from its end: an inverted list, so its first layout
 * is already at the newest message, a send or a late group grows away from where the reader looks, and older pages arrive at
 * the far end without moving anything. Its scroll view is the keyboard controller's (`ChatScrollView`): the messages and the
 * composer rise together with the keyboard. The composer floats over it, so its room is the list's end (`EndRoom`); the native
 * bar floats over it on iOS, whose height is the list's start line's padding (an inverted scroll view's automatic inset would
 * land on the wrong side).
 */
export function Timeline<Message extends { kind: "message"; key: string }>(
  props: r<TimelineProps<Message>>,
) {
  const theme = useTheme();
  const { anchor } = props;
  const up = props.sheetUp === true;
  const { held, letGo } = useLift(anchor, props, up);
  const hidden = useHiddenRow(anchor, up, props.heldRow ?? null);
  // The sheet's room is the list's frame ending above the dock (`Framed`), on the strip's spring: the rows rise with it in the same frame, and the keyboard
  // controller is left to the keyboard alone (W4-SHEET-4: left to the hold alone the room came at once and the rows left the screen for 3 frames).
  const chat = useChatScroll(props, false);
  // `r<>` of a type parameter is opaque to TypeScript: each row of `r<{ rows: Message[] }>` is an `r<Message>`.
  const rows = props.rows as readonly r<TimelineEntry<Message>>[];
  const newestFirst = useMemo(() => [...rows].reverse(), [rows]);
  const fresh = useFreshRows(newestFirst);
  // The rows draw again when the hold changes which of them are hidden.
  const extraData = useMemo(
    () => ({ env: props.extraData, held, hidden }),
    [props.extraData, held, hidden],
  );
  const side = theme.spacing[4];
  const insets = useSafeAreaInsets();
  const header = useContext(HeaderHeightContext) ?? 0;
  const ios = theme.platform === "ios";
  const onViewable = useViewable<Message>(props.onVisible);
  const room = props.inset.bottom + (ios ? insets.bottom : 0);
  const ends = listEnds(props, { held, side, room, bar: ios ? header : 0 });
  const list = (
    <ChatScrollContext value={chat.scroll}>
      <Reanimated.FlatList
        {...props.scroll}
        onScrollBeginDrag={(event) => {
          letGo();
          props.scroll?.onScrollBeginDrag(event);
        }}
        inverted
        renderScrollComponent={renderScroll}
        // An inverted scroll view's automatic inset lands on the wrong side: the bar's height is the start line's padding.
        contentInsetAdjustmentBehavior="never"
        // UIKit's status bar tap scrolls a list to the start of its content, which a flipped list has at its newest rows: the opposite of what iOS people expect (the oldest). React Native has no hook to choose the target, so the tap is off.
        scrollsToTop={false}
        itemLayoutAnimation={LAYOUT}
        // A row whose height grows is its cell's animated frame (`LAYOUT`) and the cell clips it: the grown card is drawn only as far as the cell has grown, so it never covers the row beside it (N1).
        CellRendererComponentStyle={CLIP}
        ref={anchor.attach}
        onScroll={anchor.onScroll}
        data={newestFirst}
        keyExtractor={(row) => row.key}
        extraData={extraData}
        renderItem={({ item, index }) => (
          <Rise
            fresh={fresh.get(item.key) === true}
            done={() => fresh.set(item.key, false)}
          >
            <Held
              place={placeOf(held, hidden, rows.length - 1 - index)}
              side={side}
            >
              <Entry item={item} render={props.renderMessage} />
            </Held>
          </Rise>
        )}
        // Older pages are read near the far end (the top of the screen).
        onEndReached={props.onOlder}
        onEndReachedThreshold={0.5}
        // Dragging down follows the finger with the keyboard; a tap while typing acts at once.
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        viewabilityConfig={VIEWABILITY}
        onViewableItemsChanged={onViewable}
        // The list's start is its bottom: the footer the screen gives, then the composer's room.
        ListHeaderComponent={ends.bottom}
        ListFooterComponent={ends.top}
      />
    </ChatScrollContext>
  );
  return (
    <Framed
      list={list}
      // The data is in; an inverted list is at its end from its first layout, so it is drawn at once (an empty chat has no rows to wait for).
      ready={props.ready}
      drawn
      skeletonAfter={props.skeletonAfter}
      {...(props.openedAt === undefined ? {} : { openedAt: props.openedAt })}
      group={props.group}
      // The skeleton rests where the content ends: above the composer (iOS's own inset adds the home indicator's room to the list's padding).
      bottom={room}
      extra={chat.extra}
    />
  );
}
