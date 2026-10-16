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
};

/**
 * Where the list scrolls after its height or its content's height changes,
 * or null to stay. When the list shrinks (the keyboard opens, the composer
 * grows), its bottom edge keeps the row it showed, as an inverted list's
 * does. A list that showed its end keeps showing it as content grows below
 * (a new message, a send's record): FlashList's own autoscroll skips a
 * change within 100 ms of its last bounds check, which the composer's
 * resizing often is. Otherwise the offset stays unless it would show past
 * the end of the content: a list scrolled up does not move under the
 * user's finger.
 */
function anchoredOffset(
  before: r<ListGeometry>,
  after: r<Omit<ListGeometry, "offset">>,
): number | null {
  // The first layout is no change of height.
  const shrunk =
    before.height > 0 ? Math.max(0, before.height - after.height) : 0;
  const end = Math.max(0, after.contentHeight - after.height);
  const atEnd =
    before.height > 0 &&
    before.contentHeight > 0 &&
    before.offset + before.height >= before.contentHeight - END_SLACK;
  const offset = atEnd ? end : Math.min(before.offset + shrunk, end);
  return offset === before.offset ? null : offset;
}

// Within a point of the end counts as at the end: offsets are fractional.
const END_SLACK = 1;

/** The part of FlashList's handle the anchor scrolls with. */
type ScrollTarget = {
  scrollToOffset(params: r<{ offset: number; animated: boolean }>): void;
};

type ScrollEvent = {
  nativeEvent: {
    contentOffset: { y: number };
    contentSize: { height: number };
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
};

/**
 * One timeline list's anchor. It follows the list's geometry from the
 * list's own events and scrolls it at once (no animation) when a change of
 * height or content calls for it (anchoredOffset).
 */
export function bottomAnchor(): BottomAnchor {
  let list: r<ScrollTarget> | null = null;
  const geometry: ListGeometry = { offset: 0, height: 0, contentHeight: 0 };
  const settle = (height: number, contentHeight: number) => {
    const offset = anchoredOffset(geometry, { height, contentHeight });
    geometry.height = height;
    geometry.contentHeight = contentHeight;
    if (offset === null || list === null) return;
    // A second change before the scroll event arrives builds on this one.
    geometry.offset = offset;
    list.scrollToOffset({ offset, animated: false });
  };
  return {
    attach: (target) => {
      list = target;
    },
    onScroll: (event) => {
      geometry.offset = event.nativeEvent.contentOffset.y;
      geometry.contentHeight = event.nativeEvent.contentSize.height;
    },
    onLayout: (event) =>
      settle(event.nativeEvent.layout.height, geometry.contentHeight),
    onContentSizeChange: (_width, height) => settle(geometry.height, height),
  };
}
