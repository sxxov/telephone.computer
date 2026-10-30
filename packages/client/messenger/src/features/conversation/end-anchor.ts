/** What the anchor needs of the list: its handle's scrolls (the list is inverted, so offset 0 is its end and index 0 its newest row). */
type EndList = {
  scrollToOffset(options: r<{ offset: number; animated: boolean }>): void;
  scrollToIndex(
    options: r<{
      index: number;
      animated: boolean;
      viewPosition?: number;
      viewOffset?: number;
    }>,
  ): void;
};

/** A scroll event as the anchor reads it: where the list is, measured from its end. */
type ScrollEvent = { nativeEvent: { contentOffset: { y: number } } };

/**
 * The timeline list's handle (W3-anchored). The list is inverted, so its end, the newest message, is offset 0: it opens there, a send
 * grows away from it, a late group grows above it and the keyboard's padding is the scroll view's own (`KeyboardChatScrollView`). The
 * anchor keeps the handle, to show the end after a send, to hold a row over the reply sheet and to put it back, and to reveal a row.
 * Rows are named by their place in the list's own order, newest first.
 */
export type EndAnchor = {
  attach(list: r<EndList> | null): void;
  /** The list's scroll events: where it is, so a hold knows where to return to. */
  onScroll(event: r<ScrollEvent>): void;
  /** Shows the list's end (a send was made). */
  followEnd(): void;
  /** A send was made or a group arrived: an inverted list grows away from its end, so nothing is armed. */
  arm(): void;
  /**
   * Holds a row with its bottom `above` points over the list's bottom edge: the reply sheet's message, floating over the sheet (DR-17).
   * The first hold remembers where the list was; the sheet's room is the list's own end room, so only the row is brought to its place.
   */
  lift(at: r<{ index: number; above: number }>): void;
  /** The reader scrolled the list while it held a row: the row is let go and the list goes back nowhere. */
  letGo(): void;
  /** Whether the menu's lifted copy stands for the held row: the row is hidden while it does. */
  copying(): boolean;
  /** The screen is going (popped, covered, unmounted): the menu's copy is gone at once, with no scroll back. */
  leave(): void;
  /** The sheet went: the list returns to where it was before the hold, unless the reader let it go. */
  release(): void;
  unpin(): void;
  /** A row grew above its message (Android's selection puts the reactions over it): the list brings its top `gap` below the list's top. */
  reveal(index: number, gap: number): void;
};

/** The message the menu's Reply keeps lifted over the sheet (modules/context-preview): given its place, let go. Nothing without a menu. */
export type HeldMessage = {
  /** Whether a menu keeps its message lifted now. */
  has(): boolean;
  hold(bottom: number): void;
  /** `now`: the screen is going, and the copy is gone at once. */
  release(now: boolean): void;
};

export function endAnchor(held?: r<HeldMessage>): EndAnchor {
  let list: r<EndList> | null = null;
  let offset = 0;
  /** Where the list was before the hold: null while nothing is held. */
  let rest: number | null = null;
  return {
    attach(next) {
      list = next;
    },
    onScroll(event) {
      offset = event.nativeEvent.contentOffset.y;
    },
    followEnd() {
      list?.scrollToOffset({ offset: 0, animated: true });
    },
    arm() {},
    lift(at) {
      rest ??= offset;
      // The menu's lifted copy of the message goes to the same place, over the page's dim.
      held?.hold(at.above);
      // The row's bottom edge stands `above` over the list's bottom edge: the offset is the row's own less that (the list's `viewOffset`).
      list?.scrollToIndex({
        index: at.index,
        viewOffset: at.above,
        animated: true,
      });
    },
    copying() {
      return held?.has() ?? false;
    },
    letGo() {
      rest = null;
    },
    leave() {
      held?.release(true);
    },
    release() {
      held?.release(false);
      if (rest === null) return;
      list?.scrollToOffset({ offset: rest, animated: true });
      rest = null;
    },
    unpin() {},
    reveal(index, gap) {
      // An inverted list's far edge is its top: the row's top edge is brought `gap` below it.
      list?.scrollToIndex({
        index,
        viewPosition: 1,
        viewOffset: -gap,
        animated: true,
      });
    },
  };
}
