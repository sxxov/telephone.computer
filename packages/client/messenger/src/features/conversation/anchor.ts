/*
 * Why the timeline needs an anchor. FlashList 2 has no `inverted` list: the
 * timeline starts rendering from the bottom and scrolls from the top of its
 * content, newest at the bottom. The keyboard no longer shrinks the list: it
 * is a `KeyboardChatScrollView` (keyboard-controller), which pads the list's
 * bottom and moves its offset with the keyboard, frame by frame. What is left
 * for the anchor is content that grows under a list showing its end: FlashList
 * scrolls to the end itself only when it judged the list near the bottom at
 * its last check, it skips a change within 100 ms of that check, which the
 * commit that grew the content has just made, and it does not count the
 * footer. An inverted list keeps its offset from the bottom; the anchor does
 * that as the content grows.
 */

import { glideOf, type Glide } from "./anchor-glide";
import { lifter, type HoldTarget } from "./hold";
import { revealer } from "./reveal";

/** A list's scroll offset from the top, its visible height, its content's height and the inset below it. */
type ListGeometry = {
  offset: number;
  height: number;
  contentHeight: number;
  /**
   * The padding keyboard-controller adds below the content, and the room the
   * system's automatic content inset adds (the home indicator's height on iOS).
   * A scroll view scrolls this far past its content, so its end is the
   * adjusted inset, their sum, beyond where `contentHeight` alone puts it.
   */
  padding: number;
  automatic: number;
  /**
   * How far short of its end the list may be because the anchor has told it to
   * follow and the command has not landed yet: the content it grew by and the
   * height it shrank by since the list last showed its end. A scroll event sent in that
   * window (the keyboard moving the offset) shows the list this far short, and
   * is not the reader scrolling away.
   */
  behind: number;
  /** Whether the list showed its end at its last scroll, layout, content or inset change. */
  atEnd: boolean;
  /**
   * The list is where it opened, at its end, and the reader has not scrolled it: a scroll that takes it off its end
   * with nothing changed is the system's (iOS corrects the offset when the bar's inset reaches the scroll view, after
   * the list scrolled to its end), not the reader's, and is put back (`unpin`).
   */
  pinned: boolean;
};

// Within a point of the end counts as at the end: offsets are fractional.
const END_SLACK = 1;

/**
 * Whether a list shows its end: its bottom edge is past the content's, less
 * the adjusted inset it pads below, or short of it by no more than `behind`.
 */
function showsEnd(
  offset: number,
  height: number,
  contentHeight: number,
  inset: number,
  behind: number,
): boolean {
  return offset + height - inset + behind >= contentHeight - END_SLACK;
}

/**
 * Where the list scrolls after its height or its content's height changes. A
 * list that showed its end (`follow`) keeps showing it as content grows below
 * (a new message, a send's record). Otherwise the offset stays unless it would
 * show past the end of the content: a list scrolled up does not move under
 * the user's finger.
 */
function anchoredOffset(
  before: r<ListGeometry>,
  after: r<Pick<ListGeometry, "height" | "contentHeight">>,
): { offset: number; follow: boolean } {
  const end = Math.max(
    0,
    after.contentHeight + before.padding + before.automatic - after.height,
  );
  // The first layout is no change of height.
  const follow = before.atEnd && before.height > 0 && before.contentHeight > 0;
  return {
    offset: follow ? end : Math.min(before.offset, end),
    follow,
  };
}

/** The part of FlashList's handle the anchor scrolls with and the hold measures from. */
type ScrollTarget = HoldTarget;

type ScrollEvent = {
  nativeEvent: {
    contentOffset: { y: number };
    /** iOS tells the padding the list had when it sent the event; Android does not. */
    contentInset?: { bottom: number };
    contentSize: { height: number };
    layoutMeasurement: { height: number };
  };
};

type LayoutEvent = { nativeEvent: { layout: { height: number } } };

/** The timeline list's handle and scroll handlers that keep its newest rows in view. */
export type BottomAnchor = {
  /** The list's ref: FlashList hands its handle here, and null on unmount. */
  attach(list: r<ScrollTarget> | null): void;
  onScroll(event: r<ScrollEvent>): void;
  onLayout(event: r<LayoutEvent>): void;
  onContentSizeChange(width: number, height: number): void;
  /**
   * Shows the list's end once the native view has laid out what was added at
   * it: a send's bubble, added in the frame of the tap, is laid out after the
   * follow that its growth called for was sent.
   */
  followEnd(): void;
  /** A send was made: the growth at the list's end that follows goes to the glide (`glideWith`), not to an instant scroll (C150). */
  arm(): void;
  /** Where that growth goes (the kit springs the offset by it on the scroll view's thread); null takes it away. */
  glideWith(run: ((by: number) => void) | null): void;
  /**
   * The padding keyboard-controller adds below the content changed. It scrolls
   * nothing: keyboard-controller moves the list's offset by as much as its
   * padding, so the anchor does the same in what it knows, and a list at its
   * end stays at its end whichever of the padding and the scroll events
   * reaches it first.
   */
  setPadding(bottom: number): void;
  /**
   * The room the system's automatic content inset adds below the content
   * (iOS's home indicator). It is the part of the adjusted inset that scroll
   * events never carry.
   */
  setAutomatic(bottom: number): void;
  /**
   * Holds a row with its bottom `above` points over the list's bottom edge
   * (and the keyboard's padding over that), in place of following the
   * newest rows: the reply sheet's message, floating over the sheet (DR-17).
   * The first hold scrolls there with an animation; a later one, and every
   * change of the list's height, content or padding while it holds, puts the
   * row back at once (hold.ts).
   */
  lift(at: r<{ index: number; above: number }>): void;
  /**
   * The list stops being held at its end when the reader scrolls it (the first drag) or when it has settled: a scroll
   * that takes it off its end is the reader's from then on, not the system's.
   */
  unpin(): void;
  /**
   * FlashList committed a layout (`onCommitLayoutEffect`): a held row it has
   * just measured goes back on the sheet's edge.
   */
  onCommit(): void;
  /** The reader scrolled the list while it held a row: it lets the row go, and goes back nowhere. */
  letGo(): void;
  /**
   * A row grew above its message (Android's selection mode puts the reactions
   * over the selected one): if its top is above the list's, or closer to it
   * than `gap`, the list scrolls so the row's top is `gap` below it, and the
   * reactions and the message both show whole (AD4-19). The row is measured
   * a commit or two later and the list moves under it as it settles, so the
   * check repeats for the next commits and scroll events.
   */
  reveal(index: number, gap: number): void;
  /**
   * The sheet went: the list lets its row go and goes back to where it was
   * before the hold (its end, if it showed it), unless the reader let it go.
   */
  release(): void;
};

/** Where the list's content ends, as the anchor knows it: the offset that shows its end. */
function endOf(geometry: r<ListGeometry>): number {
  return Math.max(
    0,
    geometry.contentHeight +
      geometry.padding +
      geometry.automatic -
      geometry.height,
  );
}

/** The adjusted bottom inset for a padding: the padding and the system's automatic room. */
function insetOf(geometry: r<ListGeometry>, padding: number): number {
  return padding + geometry.automatic;
}

/** Judges again whether the list shows its end, from what is known of it now. */
function recheck(geometry: wr<ListGeometry>): void {
  geometry.atEnd = showsEnd(
    geometry.offset,
    geometry.height,
    geometry.contentHeight,
    insetOf(geometry, geometry.padding),
    geometry.behind,
  );
}

/**
 * Takes in a scroll event: where the list was and whether it showed its end.
 * The event's own padding is used where it has one: the padding may have
 * changed since, and the offset it carries moves with the padding as the
 * keyboard's lift does.
 */
function scrolled(geometry: wr<ListGeometry>, event: r<ScrollEvent>): void {
  const { contentOffset, contentSize, layoutMeasurement, contentInset } =
    event.nativeEvent;
  const sent = contentInset?.bottom ?? geometry.padding;
  geometry.offset = contentOffset.y + geometry.padding - sent;
  const at = (behind: number) =>
    showsEnd(
      contentOffset.y,
      layoutMeasurement.height,
      contentSize.height,
      insetOf(geometry, sent),
      behind,
    );
  geometry.atEnd = at(geometry.behind);
  // The list arrived at the content and height the follow is for, or is
  // further off than the follow explains: nothing is owed. An event sent
  // before the content grew or the list shrank says nothing of the follow.
  const saw =
    contentSize.height >= geometry.contentHeight &&
    layoutMeasurement.height <= geometry.height;
  if ((at(0) && saw) || !geometry.atEnd) geometry.behind = 0;
}

/**
 * Takes in a change of the list's height or content, and says where the list
 * goes: nowhere, an offset, or (`follow`) its end.
 */
function settled(
  geometry: wr<ListGeometry>,
  height: number,
  contentHeight: number,
): { offset: number; follow: boolean; moves: boolean } {
  const { offset, follow } = anchoredOffset(geometry, {
    height,
    contentHeight,
  });
  const changed =
    height !== geometry.height || contentHeight !== geometry.contentHeight;
  const moves = (follow && changed) || offset !== geometry.offset;
  // The list is owed whatever it falls short of its end by as this change.
  if (follow)
    geometry.behind +=
      Math.max(0, contentHeight - geometry.contentHeight) +
      Math.max(0, geometry.height - height);
  geometry.height = height;
  geometry.contentHeight = contentHeight;
  geometry.atEnd = showsEnd(
    offset,
    height,
    contentHeight,
    insetOf(geometry, geometry.padding),
    geometry.behind,
  );
  if (moves) {
    // A second change before the scroll event arrives builds on this one.
    geometry.offset = offset;
  }
  return { offset, follow, moves };
}

/**
 * A pinned list (`ListGeometry.pinned`) that showed its end and was moved off it with nothing changed, and that the
 * reader has not touched: the system moved it (iOS keeps the offset plus the bar's inset constant when the inset reaches
 * a scroll view that scrolled to its end before it was in a window, which leaves a list that opened at its end the bar's
 * height short of it). It goes back to its end, counted at once so the events in between do not read as the reader
 * leaving. A list whose content does not fill it has no end to be short of (iOS rests a short chat below the bar).
 */
function putBackAtEnd(
  geometry: wr<ListGeometry>,
  list: r<ScrollTarget> | null,
): void {
  const native = list?.getNativeScrollRef() ?? null;
  if (native === null || endOf(geometry) <= 0) return;
  native.scrollToEnd({ animated: false });
  geometry.behind = Math.max(
    geometry.behind,
    endOf(geometry) - geometry.offset,
  );
  geometry.atEnd = true;
}

/** Shows the list's end if it showed it and is not held: the native view has laid out what grew at it by now. */
function followEnd(
  geometry: r<ListGeometry>,
  list: r<ScrollTarget> | null,
  holding: boolean,
): void {
  if (holding || !geometry.atEnd) return;
  list?.getNativeScrollRef()?.scrollToEnd({ animated: false });
}

/** A command that hands the list to the reader or to a hold: it is no longer pinned to its end (`unpin`). */
function unpinning<Args extends readonly unknown[]>(
  geometry: wr<ListGeometry>,
  run: (...args: Args) => void,
): (...args: Args) => void {
  return (...args) => {
    geometry.pinned = false;
    run(...args);
  };
}

/** Where a change of the list's size sends it: to its end as the view finds it, or to an offset. */
function scrollAfter(
  list: r<ScrollTarget>,
  follow: boolean,
  offset: number,
): void {
  const native = follow ? list.getNativeScrollRef() : null;
  if (native === null) list.scrollToOffset({ offset, animated: false });
  else native.scrollToEnd({ animated: false });
}

/**
 * Takes in a change of the list's size and moves the list for it: to its end as the view finds it, or, while a send is armed, by the
 * way to the new end on the glide (the new row's growth and the composer collapsing in the same frame are one move, never a jump).
 */
function settleMove(
  geometry: wr<ListGeometry>,
  glide: r<Glide>,
  list: r<ScrollTarget> | null,
  height: number,
  contentHeight: number,
): void {
  const from = geometry.offset;
  const step = settled(geometry, height, contentHeight);
  if (!step.moves || list === null) return;
  if (!glide.take(step.offset - from, step.follow))
    scrollAfter(list, step.follow, step.offset);
}

/** A list nothing is known of yet: pinned to its end until it settles or is scrolled. */
function emptyGeometry(): ListGeometry {
  return {
    offset: 0,
    height: 0,
    contentHeight: 0,
    padding: 0,
    automatic: 0,
    behind: 0,
    atEnd: false,
    pinned: true,
  };
}

/** Takes in a change of the list's size and scrolls nothing; whether it is at its end is judged again. */
function takeSize(
  geometry: wr<ListGeometry>,
  height: number,
  contentHeight: number,
): boolean {
  const changed =
    height !== geometry.height || contentHeight !== geometry.contentHeight;
  geometry.height = height;
  geometry.contentHeight = contentHeight;
  return changed;
}

/**
 * One timeline list's anchor. It follows the list's geometry from the
 * list's own events and scrolls it at once (no animation) when a change of
 * height or content calls for it (anchoredOffset). Events reach it late and
 * out of step with the native view, so two rules keep it right:
 * - a scroll event says whether the list showed its end from its own
 *   offset, height and content (the layout events may be newer), and
 * - a list that follows scrolls to its end as the native view finds it when
 *   the command runs, not to an offset computed from numbers that a later
 *   change may have outdated.
 * While the conversation's dock is moving the room above the composer (`busy`: the reply's strip is arriving, the sheet is up or
 * going) the dock is the one writer of the offset: the anchor takes in what changed and scrolls nothing, so the list is never put
 * at its end in a frame of the dock's own (UL-71).
 */
export function bottomAnchor(
  busy: () => boolean = () => false,
  land?: (offset: number) => void,
): BottomAnchor {
  let list: r<ScrollTarget> | null = null;
  const geometry = emptyGeometry();
  const lifted = lifter(geometry, () => list, land);
  const revealing = revealer(geometry, () => list, lifted.holding);
  const glide = glideOf();
  const settle = (height: number, contentHeight: number) => {
    if (lifted.holding()) {
      if (takeSize(geometry, height, contentHeight)) lifted.hold(false);
      return;
    }
    if (busy()) return void takeSize(geometry, height, contentHeight);
    settleMove(geometry, glide, list, height, contentHeight);
  };
  return {
    attach: (target) => void (list = target),
    followEnd: () =>
      glide.unlessRunning(() => followEnd(geometry, list, lifted.holding())),
    arm: glide.arm,
    glideWith: glide.to,
    onScroll: (event) => {
      const wasAtEnd = geometry.atEnd;
      scrolled(geometry, event);
      if (
        geometry.pinned &&
        wasAtEnd &&
        !geometry.atEnd &&
        !lifted.holding() &&
        !busy()
      )
        putBackAtEnd(geometry, list);
      revealing.scrolled();
      lifted.scrolled();
    },
    onLayout: (event) =>
      settle(event.nativeEvent.layout.height, geometry.contentHeight),
    onContentSizeChange: (_width, height) => settle(geometry.height, height),
    setPadding: (bottom) => {
      if (geometry.height > 0)
        geometry.offset = Math.max(
          0,
          geometry.offset + bottom - geometry.padding,
        );
      const changed = bottom !== geometry.padding;
      geometry.padding = bottom;
      recheck(geometry);
      // The keyboard moved under a held row: it stays on the sheet's edge.
      if (changed && lifted.holding()) lifted.hold(false);
    },
    setAutomatic: (bottom) => {
      geometry.automatic = bottom;
      recheck(geometry);
    },
    lift: unpinning(geometry, lifted.lift),
    unpin: unpinning(geometry, () => undefined),
    onCommit: () => {
      lifted.committed();
      revealing.committed();
    },
    reveal: unpinning(geometry, revealing.reveal),
    letGo: () => {
      revealing.cancel();
      lifted.letGo();
    },
    release: () => {
      // Going back to the end, the list keeps to it through the glide and
      // what grows under it next: the reply's strip and the filled composer
      // come as the sheet goes, and the newest message stays above them (R3-23).
      if (!lifted.release()) return;
      geometry.behind = Math.max(
        geometry.behind,
        endOf(geometry) - geometry.offset,
      );
      geometry.atEnd = true;
    },
  };
}
