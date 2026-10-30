/**
 * What the timeline needs of its anchor (the feature's `endAnchor`): the list's handle, the follow of a send, and the reply
 * sheet's hold on a row (DR-17, DR-19, DR-22).
 */
export type TimelineAnchor = {
  // The handle the list's ref gives; the anchor types it as it reads it.
  attach(list: never): void;
  /** The list's scroll events (where it is, for the hold to return to). */
  onScroll(event: r<{ nativeEvent: { contentOffset: { y: number } } }>): void;
  followEnd(): void;
  /** A send was made, or a group arrived late: kept for the callers, an inverted list needs no arming. */
  arm(): void;
  /** Holds the row (its place in the list's own order, newest first) with its bottom `above` points over the list's bottom edge. */
  lift(at: r<{ index: number; above: number }>): void;
  /** The reader's first drag: the list is theirs from here. */
  unpin(): void;
  letGo(): void;
  release(): void;
  /** Whether the menu's lifted copy of the held message is up: its row is hidden under it. */
  copying(): boolean;
  /** The screen is going: the menu's copy is gone at once. */
  leave(): void;
  /** Brings the row (newest-first place) `gap` below the list's top. */
  reveal(index: number, gap: number): void;
};

/**
 * Where the timeline holds the message the reply sheet is up for: its key (a
 * lift for another message starts afresh), its row, and how far above the
 * list's bottom edge its bottom rests.
 */
export type TimelineLift = {
  key: string;
  index: number;
  above: number;
  /** The room the sheet takes at the list's end, which the list's frame leaves once the sheet has risen. */
  room?: number;
};

/** A scroll event's offset, as the list's drag handlers read it. */
type DragEvent = { nativeEvent: { contentOffset: { y: number } } };

/** The list's drag and momentum handlers, which are given the scroll event. */
export type TimelineDrag = {
  onScrollBeginDrag: (event?: r<DragEvent>) => void;
  onScrollEndDrag: (event?: r<DragEvent>) => void;
  onMomentumScrollBegin: () => void;
  onMomentumScrollEnd: (event?: r<DragEvent>) => void;
};
