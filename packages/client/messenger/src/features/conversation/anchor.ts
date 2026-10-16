/*
 * Why the timeline needs an anchor. FlashList 2 has no `inverted` list: the
 * timeline starts rendering from the bottom and scrolls from the top of its
 * content, newest at the bottom. A native scroll view whose frame shrinks
 * keeps its offset from the top, so when the keyboard opens and the screen
 * pads the composer above it, the newest messages end up under the composer.
 * FlashList scrolls to the end itself only when it judged the list near the
 * bottom at its last check, and the check after the frame shrinks compares
 * the old offset with the new, shorter frame, so it does not. An inverted
 * list keeps its offset from the bottom; the anchor does that as the list
 * shrinks.
 */

/** A list's scroll offset from the top, its visible height and its content's height. */
type ListGeometry = {
  offset: number;
  height: number;
  contentHeight: number;
  /** Whether the list showed its end at its last scroll, layout or content change. */
  atEnd: boolean;
};

// Within a point of the end counts as at the end: offsets are fractional.
const END_SLACK = 1;

function showsEnd(offset: number, height: number, contentHeight: number) {
  return offset + height >= contentHeight - END_SLACK;
}

/**
 * Where the list scrolls after its height or its content's height changes.
 * When the list shrinks (the keyboard opens, the composer grows), its bottom
 * edge keeps the row it showed, as an inverted list's does. A list that
 * showed its end (`follow`) keeps showing it as content grows below (a new
 * message, a send's record): FlashList's own autoscroll skips a change
 * within 100 ms of its last bounds check, which the commit that grew the
 * content has just made, and it does not count the footer. Otherwise the
 * offset stays unless it would show past the end of the content: a list
 * scrolled up does not move under the user's finger.
 */
function anchoredOffset(
  before: r<ListGeometry>,
  after: r<Pick<ListGeometry, "height" | "contentHeight">>,
): { offset: number; follow: boolean } {
  // The first layout is no change of height.
  const shrunk =
    before.height > 0 ? Math.max(0, before.height - after.height) : 0;
  const end = Math.max(0, after.contentHeight - after.height);
  const follow = before.atEnd && before.height > 0 && before.contentHeight > 0;
  return {
    offset: follow ? end : Math.min(before.offset + shrunk, end),
    follow,
  };
}

/** The part of FlashList's handle the anchor scrolls with. */
type ScrollTarget = {
  scrollToOffset(params: r<{ offset: number; animated: boolean }>): void;
  scrollToIndex(
    params: r<{
      index: number;
      animated: boolean;
      viewPosition: number;
      viewOffset: number;
    }>,
  ): Promise<void>;
  /** The native scroll view, which scrolls to its end as it is when it runs. */
  getNativeScrollRef(): {
    scrollToEnd(params: r<{ animated: boolean }>): void;
  } | null;
};

type ScrollEvent = {
  nativeEvent: {
    contentOffset: { y: number };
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
   * Scrolls row `index` so its bottom edge sits `clearance` above the list's
   * bottom edge: the reply sheet's top edge, with the message just above it.
   */
  reveal(index: number, clearance: number): void;
};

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
    atEnd: false,
  };
  const settle = (height: number, contentHeight: number) => {
    const { offset, follow } = anchoredOffset(geometry, {
      height,
      contentHeight,
    });
    const changed =
      height !== geometry.height || contentHeight !== geometry.contentHeight;
    const moves = (follow && changed) || offset !== geometry.offset;
    geometry.height = height;
    geometry.contentHeight = contentHeight;
    geometry.atEnd = showsEnd(offset, height, contentHeight);
    if (!moves || list === null) return;
    // A second change before the scroll event arrives builds on this one.
    geometry.offset = offset;
    const native = follow ? list.getNativeScrollRef() : null;
    if (native === null) list.scrollToOffset({ offset, animated: false });
    else native.scrollToEnd({ animated: false });
  };
  return {
    attach: (target) => {
      list = target;
    },
    onScroll: (event) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      geometry.offset = contentOffset.y;
      geometry.atEnd = showsEnd(
        contentOffset.y,
        layoutMeasurement.height,
        contentSize.height,
      );
    },
    onLayout: (event) =>
      settle(event.nativeEvent.layout.height, geometry.contentHeight),
    onContentSizeChange: (_width, height) => settle(geometry.height, height),
    reveal: (index, clearance) => {
      // viewPosition 1 puts the row's bottom at the list's bottom; the offset lifts it.
      void list?.scrollToIndex({
        index,
        animated: true,
        viewPosition: 1,
        viewOffset: clearance,
      });
    },
  };
}
