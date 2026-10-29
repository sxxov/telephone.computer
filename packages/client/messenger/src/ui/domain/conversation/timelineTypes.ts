/** A scroll event as the anchor reads it: iOS also tells the padding it was sent with. */
type ScrollEvent = {
  nativeEvent: {
    contentOffset: { y: number };
    contentInset?: { bottom: number };
    contentSize: { height: number };
    layoutMeasurement: { height: number };
  };
};

type LayoutEvent = { nativeEvent: { layout: { height: number } } };

/**
 * What the timeline needs of its anchor (the feature's `bottomAnchor`): the
 * list's handle and scroll handlers that keep its newest rows in view, and the
 * reply sheet's hold on a row (DR-17, DR-19, DR-22).
 */
export type TimelineAnchor = {
  // The handle FlashList hands its ref; the anchor types it as it reads it.
  attach(list: never): void;
  onScroll(event: r<ScrollEvent>): void;
  onLayout(event: r<LayoutEvent>): void;
  onContentSizeChange(width: number, height: number): void;
  onCommit(): void;
  /** The reader scrolled the list, or it has settled: the list is no longer held at its end for the system's corrections. */
  unpin(): void;
  setPadding(bottom: number): void;
  /** A send was made: the growth at the list's end that follows is glided (`glideWith`), not scrolled to at once. */
  arm?(): void;
  /** Where that growth goes: the kit moves the scroll view's offset by it on its spring; null takes it away. */
  glideWith?(run: ((by: number) => void) | null): void;
  lift(at: r<{ index: number; above: number }>): void;
  letGo(): void;
  release(): void;
};

/**
 * Where the timeline holds the message the reply sheet is up for: its key (a
 * lift for another message starts afresh), its row, and how far above the
 * list's bottom edge its bottom rests.
 */
export type TimelineLift = { key: string; index: number; above: number };

/** A scroll event's offset, as the list's drag handlers read it. */
type DragEvent = { nativeEvent: { contentOffset: { y: number } } };

/** The list's drag and momentum handlers, which are given the scroll event. */
export type TimelineDrag = {
  onScrollBeginDrag: (event?: r<DragEvent>) => void;
  onScrollEndDrag: (event?: r<DragEvent>) => void;
  onMomentumScrollBegin: () => void;
  onMomentumScrollEnd: (event?: r<DragEvent>) => void;
};
