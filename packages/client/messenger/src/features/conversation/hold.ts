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
 *
 * On Android (DR-22) the sheet's own height reaches the list's content after
 * the hold: the first hold stops at the content's end as it was, and the
 * content's growth holds again, with a jump. FlashList then sets the list
 * back to the offset it last knew, and the scroll events of the jump and of
 * that return may arrive as one, so a list that jumped is off its way
 * anywhere but where the jump went.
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
 * How many times the list may be scrolled to put the row back after one hold.
 * A row changed in the commit the hold ran in is measured in the next one,
 * and an estimated row on its first draw; each later commit finds the row
 * where the last correction put it. Only a scroll counts: a list already
 * where the row wants it takes the new place without one. The bound keeps a
 * list whose rows measure differently on every draw from scrolling without
 * end.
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
  return Math.max(floor, Math.min(want, endOf(room)));
}

/**
 * The hold's last scroll: where it started and went (null for a scroll by
 * index), and whether it is still gliding there (animated, and not yet seen
 * to arrive).
 */
type Way = { from: number; last: number | null; gliding: boolean };

/** Where the list's content ends, as the hold knows it. */
function endOf(room: r<Room>): number {
  return room.contentHeight + room.padding + room.automatic - room.height;
}

/** Records a scroll of the hold's: from where the list is, to `last`. */
function aim(
  way: wr<Way>,
  from: number,
  last: number | null,
  gliding: boolean,
): void {
  way.from = from;
  way.last = last;
  way.gliding = gliding;
}

/**
 * Whether the list is off the way of the hold's last scroll, and the row
 * goes back. A gliding scroll passes everything between `from` and `last`; a
 * jump, or a glide that has arrived, is only ever at `last`. Past the
 * content's end as the hold knows it, the content has grown (the sheet's
 * height), and its size change, on its way, holds again.
 */
function offWay(room: r<Room>, way: wr<Way>): boolean {
  const { from, last } = way;
  if (last === null) return false;
  if (Math.abs(room.offset - last) <= SLACK) {
    way.gliding = false;
    return false;
  }
  const passing =
    way.gliding &&
    room.offset >= Math.min(from, last) - SLACK &&
    room.offset <= Math.max(from, last) + SLACK;
  return !passing && room.offset <= endOf(room) + SLACK;
}

/** Goes back to where the list was before the hold: its end, if it showed it. */
function goBack(to: r<HoldTarget>, place: r<Place>): void {
  const native = place.atEnd ? to.getNativeScrollRef() : null;
  if (native !== null) native.scrollToEnd({ animated: true });
  else to.scrollToOffset({ offset: place.offset, animated: true });
}

/** The offset that puts a held row on the edge, from its layout as the list has it; null for a row it has no layout for. */
function targetOf(
  room: r<Room>,
  floor: number,
  to: r<HoldTarget>,
  at: r<Held>,
): number | null {
  const row = to.getLayout(at.index);
  if (row === undefined) return null;
  return edgeOffset(room, at, row, to.getFirstItemOffset(), floor);
}

/** Scrolls to a held row the list has no layout for: its bottom `above` points (and the padding) over the list's bottom edge. */
function byIndex(
  to: r<HoldTarget>,
  at: r<Held>,
  padding: number,
  animated: boolean,
): void {
  void to.scrollToIndex({
    index: at.index,
    animated,
    viewPosition: 1,
    viewOffset: at.above + padding,
  });
}

/**
 * Where the list goes as the sheet goes: the screen's dock, which moves the room back in the same frames, lands it where it was
 * before the hold (`land`); without one the list glides there.
 */
function giveBack(
  to: r<HoldTarget>,
  place: r<Place>,
  land: ((offset: number) => void) | undefined,
): void {
  if (land === undefined) goBack(to, place);
  else land(place.offset);
}

/**
 * The hold of one list (`BottomAnchor.lift`): the row it holds, where the
 * list was before, and the scrolls that put the row on the sheet's edge or go
 * back. `floor` is the list's start (0, or iOS's offset under its bar when the
 * hold began); `way` is the last scroll; `owed` is the corrections left.
 */
export function lifter(
  room: r<Room>,
  list: () => r<HoldTarget> | null,
  land?: (offset: number) => void,
) {
  let held: r<Held> | null = null;
  let before: Place | null = null;
  let floor = 0;
  const way: Way = { from: 0, last: null, gliding: false };
  let owed = 0;
  let animated = false;
  /** Puts the row back at `offset`: a scroll, unless the list is there already. */
  const steer = (to: r<HoldTarget>, offset: number, animate: boolean) => {
    const there = Math.abs(room.offset - offset) <= SLACK;
    aim(way, room.offset, offset, animate && !there);
    if (there) return;
    owed -= 1;
    to.scrollToOffset({ offset, animated: animate });
  };
  const target = (to: r<HoldTarget>, at: r<Held>) =>
    targetOf(room, floor, to, at);
  const hold = (animate: boolean) => {
    const to = list();
    if (held === null || to === null) return;
    animated = animate;
    owed = REHOLDS;
    const offset = target(to, held);
    aim(way, room.offset, offset, animate);
    if (offset !== null) {
      to.scrollToOffset({ offset, animated: animate });
      return;
    }
    byIndex(to, held, room.padding, animate);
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
      if (way.last !== null && Math.abs(offset - way.last) <= SLACK) return;
      steer(to, offset, animated);
    },
    /** Scrolled off its own scroll's way (FlashList going to its end, or back to the offset it knew): the row goes back at once. */
    scrolled: () => {
      const to = list();
      const back = way.last;
      if (held === null || to === null || owed === 0 || back === null) return;
      if (offWay(room, way)) steer(to, target(to, held) ?? back, false);
    },
    letGo: () => {
      held = null;
      before = null;
      owed = 0;
    },
    /** The sheet went: back to where the list was. True when that is its end, which it then follows. */
    release: (): boolean => {
      const place = before;
      const to = list();
      held = null;
      before = null;
      owed = 0;
      if (place === null || to === null) return false;
      giveBack(to, place, land);
      return place.atEnd;
    },
  };
}
