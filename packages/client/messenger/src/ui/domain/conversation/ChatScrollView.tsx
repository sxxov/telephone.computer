import {
  createContext,
  useCallback,
  useContext,
  useState,
  type Ref,
} from "react";
import type { ScrollViewProps } from "react-native";
import { KeyboardChatScrollView } from "react-native-keyboard-controller";
import type Reanimated from "react-native-reanimated";
import {
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  type AnimatedRef,
  useScrollOffset,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import type { FieldGrowth } from "./fieldGrowth";
import { putBackTo } from "./putBack";
import type { EndHold } from "./usePinnedEnd";

/** What the timeline tells its scroll view, which FlashList creates and so cannot be given props. */
export type ChatScroll = {
  /**
   * How far above the screen's bottom the composer rests with the keyboard
   * down, less its gap above the keyboard: the keyboard lifts the list this
   * much less than its own height, because the composer already stands this
   * far off the bottom.
   */
  offset: number;
  /** The list's bottom inset changed: the keyboard's padding. */
  onInsetChange: (insets: r<{ bottom: number }>) => void;
  /**
   * Room the list makes below its content besides the keyboard's, driven by a spring on the UI thread: the reply's
   * strip comes, and the messages rise with it as one spring, never in one frame (OWN-2). Left out, none.
   */
  extra?: SharedValue<number>;
  /** iOS: where the list's end is and whether it is held there while it opens, for the view's own thread (`useEndPutBack`). */
  hold?: EndHold;
  /**
   * The glide of a send: the list's growth at its end, as a value that springs to its total on the UI thread. The scroll view
   * moves its offset by each frame's change, so the whole list rises with the new row on one spring and no row moves in one
   * frame (C150). `busy` is true until the spring ends.
   */
  glide?: { value: SharedValue<number>; busy: SharedValue<boolean> };
  /**
   * The dock's room and whether a move of it runs. The scroll view moves its offset by the room's change itself, from the offset
   * the move started at, in the frame the room is written, and leaves the keyboard handling alone for the move: the keyboard
   * controller adds each frame's change to the offset it last heard of, which lags a frame behind its own writes and loses part of
   * every spring (UL-71 S0: the list rose 44 pt of 84 on one arrival, and 84 on another).
   */
  dock?: {
    room: SharedValue<number>;
    moving: SharedValue<boolean>;
    /**
     * Where the list lands as the sheet goes (its offset before the hold; -1 for none): the room's next change writes this
     * offset instead of its own change, so the hold's displacement is undone with the room and the list returns to where it was.
     */
    landing: SharedValue<number>;
    /**
     * The composer's field growth: the list's end room has it already (`extra`), and the scroll view moves its offset by its change itself
     * in the frame it is written, from the offset its own thread holds, while it moves, with the keyboard controller's follow frozen. That
     * follow clamps each frame's target to the content size it last heard of, which is a frame stale after a send: it pulled the list
     * back to the end the old content had, and the new message stayed under the field (C150).
     */
    field?: FieldGrowth;
    /** The offset this view had where the dock's last move ended with no sheet up (-1 for none, or after the reader dragged): the landing as the sheet goes. */
    rest: SharedValue<number>;
    /** The sheet was asked for and has not gone. */
    sheetUp: SharedValue<boolean>;
  };
};

/** FlashList's own handler of a drag's start, handed on as it came. */
type DragStart = NonNullable<ScrollViewProps["onScrollBeginDrag"]>;

/** Where the list lands as the sheet goes: the offset this thread saw before it (`rest`) when it has one, else the layout's (`asked`, -1 for none). */
function landingOf(asked: number, rest: number): number {
  "worklet";
  return asked >= 0 && rest >= 0 ? rest : asked;
}

const NONE: ChatScroll = { offset: 0, onInsetChange: () => undefined };

/** Read by `ChatScrollView`; the timeline provides it. */
export const ChatScrollContext = createContext<ChatScroll>(NONE);

/**
 * The composer's growth writes the list's offset by the same rule as the dock's room and a send's glide, from the same running total (a send's
 * glide and the field's collapse move together on one spring): the offset follows the field 1:1, from the offset the move began at plus the
 * change since, never a read of the view's events, which are a frame behind its own writes and would lose part of every frame's change.
 */
function useFieldFollow(
  view: r<AnimatedRef<Reanimated.ScrollView>>,
  written: wr<SharedValue<number>>,
  following: wr<SharedValue<boolean>>,
  offsetNow: () => number,
) {
  const { dock, glide } = useContext(ChatScrollContext);
  useAnimatedReaction(
    () => dock?.field?.grown.get() ?? 0,
    (current, before) => {
      const field = dock?.field;
      if (field === undefined || before === null || current === before) return;
      const base = following.get() ? written.get() : offsetNow();
      written.set(Math.max(0, base + current - before));
      following.set(field.moving.get() || (glide?.busy.get() ?? false));
      scrollTo(
        view as AnimatedRef<Reanimated.ScrollView>,
        0,
        written.get(),
        false,
      );
    },
  );
  useAnimatedReaction(
    () => dock?.field?.moving.get() ?? false,
    (moving, before) => {
      if (moving || before === null) return;
      if (!(glide?.busy.get() ?? false) && !(dock?.moving.get() ?? false))
        following.set(false);
    },
  );
}

/**
 * The scroll view's ref and the offset the JS side heard of (`heard`), and what runs on the view's own thread: the hold's put back, the
 * one writer of the list's offset while the dock's room moves, and where the list lands as the sheet goes. The offset a move starts
 * from is the one the view's own events gave (`position`) when it has one, else `heard`.
 */
function useScrollHandles() {
  const { hold, dock, glide } = useContext(ChatScrollContext);
  const view = useAnimatedRef<Reanimated.ScrollView>();
  // A list that opened at its end and is held there (`EndHold`) goes back to its offset, from the scroll view's own thread,
  // in the frame the system takes it off its end: the JS anchor acts when the event reaches it, and for a list already on
  // screen as its push begins that is a frame the reader sees (UL-71).
  const position = useScrollOffset(view);
  // The offset the JS side last heard of from the list's own scroll events, which reach it whenever they are sent: `position` registers for the
  // view's events in an effect after the view attaches, and a list that opened cold scrolled itself to its end a few hundred
  // milliseconds after that (FlashList's first positioning, `startRenderingFromBottom`), once in a while before the registration, so its
  // event was lost and `position` read 0 at the strip's arrival: the move wrote the offset from 0 and the list jumped to its start (UL-71).
  const heard = useSharedValue(0);
  useAnimatedReaction(
    () => position.value,
    (current, before) => {
      if (hold === undefined) return;
      const to = putBackTo(
        { pinned: hold.pinned.value, end: hold.end.value },
        before,
        current,
      );
      if (to !== null) scrollTo(view, 0, to, false);
    },
  );
  const offsetNow = () => {
    "worklet";
    return position.value > 0 ? position.value : heard.value;
  };
  // The one writer of the offset while the room moves: the offset the move began at, plus the room's change since, never a read that lags.
  const written = useSharedValue(0);
  const following = useSharedValue(false);
  useAnimatedReaction(
    () => dock?.room.value ?? 0,
    (current, before) => {
      if (dock === undefined || before === null || current === before) return;
      const base = following.value ? written.value : offsetNow();
      const asked = dock.landing.value;
      const landing = landingOf(asked, dock.rest.value);
      written.value =
        landing >= 0 ? landing : Math.max(0, base + current - before);
      if (landing >= 0) dock.landing.value = -1;
      following.value = true;
      scrollTo(view, 0, written.value, false);
    },
  );
  useAnimatedReaction(
    () => dock?.moving.value ?? false,
    (moving, before) => {
      // Not at mount: the list is not where it will rest yet (its offset is read 0), and a rest of 0 would land the next sheet's close at the start.
      if (moving || before === null) return;
      if (!(glide?.busy.value ?? false)) following.value = false;
      if (dock === undefined) return;
      // Where a move ended with no sheet up (the strip's arrival, a close): the offset to land at as the next sheet goes.
      if (!dock.sheetUp.value) dock.rest.value = offsetNow();
      // The move is over and nothing else writes: a landing still owed (the room's change came before it was known) lands now.
      const asked = dock.landing.value;
      const landing = landingOf(asked, dock.rest.value);
      dock.landing.value = -1;
      if (landing >= 0) scrollTo(view, 0, landing, false);
    },
  );
  // The send's glide writes the offset by the same rule as the dock's room, from the same running total, so the two compose when they move together.
  useAnimatedReaction(
    () => glide?.value.value ?? 0,
    (current, before) => {
      if (glide === undefined || before === null || current === before) return;
      const base = following.value ? written.value : offsetNow();
      written.value = Math.max(0, base + current - before);
      following.value = true;
      scrollTo(view, 0, written.value, false);
    },
  );
  useAnimatedReaction(
    () => glide?.busy.value ?? false,
    (busy, before) => {
      if (busy || before === null) return;
      if (
        !(dock?.moving.value ?? false) &&
        !(dock?.field?.moving.value ?? false)
      )
        following.value = false;
    },
  );
  useFieldFollow(view, written, following, offsetNow);
  return { view, heard };
}

/**
 * The timeline's scroll view: it follows the keyboard frame by frame, pads
 * its bottom by the keyboard and moves its offset with it (Messages' own
 * behaviour: the newest message stays above the composer). It is a component
 * of its own, with the settings in context, because FlashList takes the type
 * of its scroll component and a new type on every render would mount the list
 * again.
 *
 * The native view the ref holds is kept in state: `useScrollOffset` registers for the view's scroll events in an effect that reads
 * the ref while the component renders, and on a list that mounts cold the view attaches after that first render with nothing to
 * render the component again, so the offset it keeps stayed 0 and the dock's first move wrote the offset from 0 (Android, UL-71 S7:
 * the list jumped to its start as the strip arrived). The state renders the component once the view is there.
 */
export function ChatScrollView(props: r<ScrollViewProps>) {
  const { offset, onInsetChange, extra, dock } = useContext(ChatScrollContext);
  const { view, heard } = useScrollHandles();
  // The keyboard controller's follow of the end room is frozen while the dock moves it, and while the composer's field does.
  const still = useSharedValue(false);
  const frozen = useDerivedValue(
    () =>
      (dock?.moving.get() ?? false) ||
      (dock?.field?.moving.get() ?? still.get()),
  );
  const [, setNode] = useState<unknown>(null);
  const scrolled = useCallback(
    (event: unknown) => {
      heard.value = (
        event as { nativeEvent: { contentOffset: { y: number } } }
      ).nativeEvent.contentOffset.y;
      props.onScroll?.(
        event as Parameters<NonNullable<ScrollViewProps["onScroll"]>>[0],
      );
    },
    [heard, props.onScroll],
  );
  // The reader's drag moves the list off where the dock's last move left it: that offset is no longer the one to land at.
  const dragged = useCallback(
    (event: unknown) => {
      if (dock !== undefined) dock.rest.value = -1;
      props.onScrollBeginDrag?.(event as Parameters<DragStart>[0]);
    },
    [dock, props.onScrollBeginDrag],
  );
  // FlashList's own handle on the view, and this one's.
  const given = (props as { ref?: Ref<unknown> }).ref;
  const ref = useCallback(
    (node: unknown) => {
      view(node as Reanimated.ScrollView);
      if (node !== null) setNode(node);
      if (typeof given === "function") given(node);
      else if (given !== undefined && given !== null)
        (given as { current: unknown }).current = node;
    },
    [view, given],
  );
  return (
    <KeyboardChatScrollView
      // FlashList's own props, handed on as they are and never written; the
      // library's prop type is mutable, so they are asserted to it here.
      {...(props as ScrollViewProps)}
      ref={ref}
      onScroll={scrolled}
      onScrollBeginDrag={dragged}
      keyboardLiftBehavior="always"
      freeze={frozen}
      offset={offset}
      onContentInsetChange={onInsetChange}
      {...(extra === undefined ? {} : { extraContentPadding: extra })}
    />
  );
}
