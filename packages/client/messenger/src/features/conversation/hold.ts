/*
 * The reply sheet's hold on the timeline (DR-17, `fc25ec21`; DR-19): the
 * message the sheet is up for sits with its bottom just above the sheet's
 * top edge, floating there. The hold scrolls to an offset it works out from
 * the row's layout as FlashList has it now, not with `scrollToIndex`, which
 * fixes its target from the layout and the padding of the moment it was
 * called: opening the sheet takes the message's inline suggestions away and
 * the keyboard pads the list after that, so the target moves while the
 * scroll is on its way. FlashList measures a changed row a commit later
 * still, so after each hold the list's next commits put the row back on the
 * edge, a few times at most, and only when the row has moved.
 */

/** The part of FlashList's handle the hold scrolls with and measures from. */
export type HoldTarget = {
  scrollToOffset(params: r<{ offset: number; animated: boolean }>): void;
  /**
   * Puts a row where `viewPosition` and `viewOffset` say: with `viewPosition`
   * 1, the row's bottom sits `viewOffset` above the list's bottom edge. Used
   * only for a row FlashList has no layout for.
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
  /** A row's place among the rows: measured once it has drawn, estimated before. */
  getLayout(index: number): r<{ y: number; height: number }> | undefined;
  /** How far down the content the first row starts: the list's header and top padding. */
  getFirstItemOffset(): number;
};

/** What the hold reads of the list (`ListGeometry` in anchor.ts). */
type Room = {
  offset: number;
  height: number;
  contentHeight: number;
  padding: number;
  automatic: number;
  atEnd: boolean;
};

/** Where the list was before it held a row: the reader's place, which it goes back to. */
type Place = { offset: number; atEnd: boolean };

type Held = { index: number; above: number };

/**
 * How many times the commits after one hold may put the row back. A row
 * changed in the commit the hold ran in is measured in the next one, and an
 * estimated row on its first draw; each later commit finds the row where the
 * last correction put it. The bound keeps a list whose rows measure
 * differently on every draw from scrolling without end.
 */
const REHOLDS = 3;

// Within a point counts as on the edge: offsets are fractional.
const SLACK = 1;

/**
 * The offset that puts the held row's bottom `above` points (and the
 * keyboard's padding) over the list's bottom edge, kept between the content's
 * start (`floor`) and its end: a message near the top of a short chat stays
 * where it is rather than pulling blank space down after it.
 */
function edgeOffset(
  room: r<Room>,
  held: r<Held>,
  row: r<{ y: number; height: number }>,
  firstItem: number,
  floor: number,
): number {
  const bottom = firstItem + row.y + row.height;
  const want = bottom - (room.height - held.above - room.padding);
  const end = room.contentHeight + room.padding + room.automatic - room.height;
  return Math.max(floor, Math.min(want, end));
}

/** Whether the list is off the way of the hold's last scroll, from `from` to `last`. */
function strayed(offset: number, from: number, last: number): boolean {
  return (
    offset < Math.min(from, last) - SLACK ||
    offset > Math.max(from, last) + SLACK
  );
}

/** Goes back to where the list was before the hold: its end, if it showed it. */
function goBack(to: r<HoldTarget>, place: r<Place>): void {
  const native = place.atEnd ? to.getNativeScrollRef() : null;
  if (native !== null) native.scrollToEnd({ animated: true });
  else to.scrollToOffset({ offset: place.offset, animated: true });
}

/**
 * The hold of one list (`BottomAnchor.lift`): the row it holds, where the
 * list was before, and the scrolls that put the row on the sheet's edge or go
 * back. `floor` is the list's start (0, or iOS's offset under its bar when the
 * hold began); `from` and `last` are where the last scroll started and went;
 * `owed` is the corrections left.
 */
export function lifter(room: r<Room>, list: () => r<HoldTarget> | null) {
  let held: r<Held> | null = null;
  let before: Place | null = null;
  let floor = 0;
  let last: number | null = null;
  let from = 0;
  let owed = 0;
  let animated = false;
  const target = (to: r<HoldTarget>, at: r<Held>): number | null => {
    const row = to.getLayout(at.index);
    if (row === undefined) return null;
    return edgeOffset(room, at, row, to.getFirstItemOffset(), floor);
  };
  const hold = (animate: boolean) => {
    const to = list();
    if (held === null || to === null) return;
    animated = animate;
    owed = REHOLDS;
    const offset = target(to, held);
    from = room.offset;
    last = offset;
    if (offset !== null) {
      to.scrollToOffset({ offset, animated: animate });
      return;
    }
    void to.scrollToIndex({
      index: held.index,
      animated: animate,
      viewPosition: 1,
      viewOffset: held.above + room.padding,
    });
  };
  return {
    holding: () => held !== null,
    hold,
    lift: (at: r<Held>) => {
      const first = held === null;
      if (first) {
        before = { offset: room.offset, atEnd: room.atEnd };
        floor = Math.min(0, room.offset);
      }
      held = { index: at.index, above: at.above };
      hold(first);
    },
    /** FlashList committed a layout: the row goes back on the edge if it moved. */
    committed: () => {
      const to = list();
      if (held === null || to === null || owed === 0) return;
      const offset = target(to, held);
      if (offset === null) return;
      if (last !== null && Math.abs(offset - last) <= SLACK) return;
      owed -= 1;
      from = room.offset;
      last = offset;
      to.scrollToOffset({ offset, animated });
    },
    /** Scrolled off its own scroll's way (FlashList going to its end): the row goes back at once. */
    scrolled: () => {
      const to = list();
      if (held === null || to === null || owed === 0 || last === null) return;
      if (!strayed(room.offset, from, last)) return;
      const offset = target(to, held) ?? last;
      owed -= 1;
      from = offset;
      last = offset;
      to.scrollToOffset({ offset, animated: false });
    },
    letGo: () => {
      held = null;
      before = null;
      owed = 0;
    },
    release: () => {
      const place = before;
      const to = list();
      held = null;
      before = null;
      owed = 0;
      if (place !== null && to !== null) goBack(to, place);
    },
  };
}
