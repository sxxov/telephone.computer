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

/** The part of FlashList's handle the anchor scrolls with. */
type ScrollTarget = {
  scrollToOffset(params: r<{ offset: number; animated: boolean }>): void;
  /**
   * Puts a row where `viewPosition` and `viewOffset` say: with `viewPosition`
   * 1, the row's bottom sits `viewOffset` above the list's bottom edge.
   */
  scrollToIndex(
    params: r<{
      index: number;
      animated: boolean;
      viewPosition: number;
      viewOffset: number;
    }>,
  ): unknown;
  /** The native scroll view, which scrolls to its end as it is when it runs. */
  getNativeScrollRef(): {
    scrollToEnd(params: r<{ animated: boolean }>): void;
  } | null;
};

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
   * change of the list's height or content while it holds, puts the row back
   * at once.
   */
  lift(at: r<{ index: number; above: number }>): void;
  /** The reader scrolled the list while it held a row: it lets the row go, and goes back nowhere. */
  letGo(): void;
  /**
   * The sheet went: the list lets its row go and goes back to where it was
   * before the hold (its end, if it showed it), unless the reader let it go.
   */
  release(): void;
};

/** Where the list was before it held a row: the reader's place, which it goes back to. */
type Place = { offset: number; atEnd: boolean };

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
 * The hold of one list (`BottomAnchor.lift`): the row it holds, where the
 * list was before, and the scrolls that put the row back or go back.
 */
function lifter(geometry: r<ListGeometry>, list: () => r<ScrollTarget> | null) {
  let held: r<{ index: number; above: number }> | null = null;
  let before: Place | null = null;
  const hold = (animated: boolean) => {
    const target = list();
    if (held === null || target === null) return;
    void target.scrollToIndex({
      index: held.index,
      animated,
      viewPosition: 1,
      viewOffset: held.above + geometry.padding,
    });
  };
  return {
    holding: () => held !== null,
    hold,
    lift: (at: r<{ index: number; above: number }>) => {
      const first = held === null;
      if (first) before = { offset: geometry.offset, atEnd: geometry.atEnd };
      held = { index: at.index, above: at.above };
      hold(first);
    },
    letGo: () => {
      held = null;
      before = null;
    },
    release: () => {
      const place = before;
      const target = list();
      held = null;
      before = null;
      if (place === null || target === null) return;
      const native = place.atEnd ? target.getNativeScrollRef() : null;
      if (native !== null) native.scrollToEnd({ animated: true });
      else target.scrollToOffset({ offset: place.offset, animated: true });
    },
  };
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
 */
export function bottomAnchor(): BottomAnchor {
  let list: r<ScrollTarget> | null = null;
  const geometry: ListGeometry = {
    offset: 0,
    height: 0,
    contentHeight: 0,
    padding: 0,
    automatic: 0,
    behind: 0,
    atEnd: false,
  };
  const lifted = lifter(geometry, () => list);
  const settle = (height: number, contentHeight: number) => {
    if (lifted.holding()) {
      const changed =
        height !== geometry.height || contentHeight !== geometry.contentHeight;
      geometry.height = height;
      geometry.contentHeight = contentHeight;
      if (changed) lifted.hold(false);
      return;
    }
    const { offset, follow, moves } = settled(geometry, height, contentHeight);
    if (!moves || list === null) return;
    const native = follow ? list.getNativeScrollRef() : null;
    if (native === null) list.scrollToOffset({ offset, animated: false });
    else native.scrollToEnd({ animated: false });
  };
  return {
    attach: (target) => {
      list = target;
    },
    onScroll: (event) => scrolled(geometry, event),
    onLayout: (event) =>
      settle(event.nativeEvent.layout.height, geometry.contentHeight),
    onContentSizeChange: (_width, height) => settle(geometry.height, height),
    setPadding: (bottom) => {
      if (geometry.height > 0)
        geometry.offset = Math.max(
          0,
          geometry.offset + bottom - geometry.padding,
        );
      geometry.padding = bottom;
      recheck(geometry);
    },
    setAutomatic: (bottom) => {
      geometry.automatic = bottom;
      recheck(geometry);
    },
    lift: lifted.lift,
    letGo: lifted.letGo,
    release: lifted.release,
  };
}
