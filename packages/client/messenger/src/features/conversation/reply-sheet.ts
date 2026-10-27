import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ScrollHandlers } from "../media/api";
import type { SuggestionTarget } from "../suggestions/requests";

/**
 * Where the reply sheet stands (C137). It is set for one message (`target`),
 * the reply being written. `expanded`: the sheet is up above the composer,
 * holding the message, its suggestions and the Ask field, and the message's
 * inline group gives way to it. Collapsed, the sheet is its strip above the
 * composer (the one reply indicator) and the inline group is back under the
 * message. `ask`: the sheet opened on its Ask field, which takes the keyboard
 * (the composer's wand).
 *
 * @public Used by `replySheetState` below and by its unit tests.
 */
export type SheetState = {
  /** The message the sheet shows suggestions for; null while there is none. */
  readonly target: SuggestionTarget | null;
  readonly expanded: boolean;
  readonly ask: boolean;
};

/** @public Used by `replySheetState` below and by its unit tests. */
export type SheetAction =
  | { kind: "open"; target: r<SuggestionTarget>; ask: boolean }
  | { kind: "select"; target: r<SuggestionTarget> }
  | { kind: "close" }
  | { kind: "collapse" }
  | { kind: "expand" };

/** @public Used by `replySheetState` below and by the sheet's unit tests. */
export const CLOSED: SheetState = { target: null, expanded: false, ask: false };

/**
 * A suggestion put in the field from the inline group: the reply is for that
 * message, and its strip is up (collapsed) with the way to every option.
 */
function selected(state: SheetState, target: r<SuggestionTarget>): SheetState {
  const same = state.target?.targetKey === target.targetKey;
  if (same && !state.expanded) return state;
  return {
    target: same ? state.target : { ...target },
    expanded: false,
    ask: false,
  };
}

/**
 * The sheet's transitions. Opening is always expanded: for another message it
 * starts fresh; for the open one it expands, on its Ask field when asked (the
 * wand). Collapse and expand only apply to a sheet with a message, and a
 * change that changes nothing returns the same state, so scrolling a timeline
 * that has no sheet over it draws nothing again.
 *
 * @public Used by the store below and by its unit tests.
 */
export function replySheetState(
  state: SheetState,
  action: r<SheetAction>,
): SheetState {
  switch (action.kind) {
    case "open": {
      const same = state.target?.targetKey === action.target.targetKey;
      return {
        target: same ? state.target : { ...action.target },
        expanded: true,
        ask: action.ask,
      };
    }
    case "select":
      return selected(state, action.target);
    case "close":
      return state.target === null ? state : CLOSED;
    case "collapse":
      return state.expanded ? { ...state, expanded: false, ask: false } : state;
    case "expand":
      return state.target === null || state.expanded
        ? state
        : { ...state, expanded: true };
  }
}

// One entry per chat, so the sheet of one chat never shows in another; it is
// the screen's view of what is open and is not kept anywhere (the draft and
// the reply context are what outlive a screen).
const sheets = new Map<string, SheetState>();
const listeners = new Set<() => void>();

function read(chatKey: string): SheetState {
  return sheets.get(chatKey) ?? CLOSED;
}

function write(chatKey: string, next: SheetState): void {
  if (next === read(chatKey)) return;
  if (next === CLOSED) sheets.delete(chatKey);
  else sheets.set(chatKey, next);
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The reply sheet's state and the changes of it; the changes keep one identity. */
export type ReplySheet = {
  readonly state: SheetState;
  /** Opens the sheet for a message; `ask` opens it on its Ask field (the composer's wand). */
  open(target: r<SuggestionTarget>, ask?: boolean): void;
  /** A suggestion is in the field: the reply's strip is up for the message, collapsed, with Expand. */
  select(target: r<SuggestionTarget>): void;
  /** Ends the reply's sheet: the strip goes, and the inline group is back. */
  close(): void;
  /** Shrinks the sheet back into its strip, and the inline group is back under the message. */
  collapse(): void;
  /** The strip is tapped: the sheet is up again. */
  expand(): void;
};

/**
 * The reply sheet's changes for a chat, writing the chat's entry.
 *
 * @public Used by `useReplySheet` below and by the sheet's unit tests.
 */
export function replySheetActions(chatKey: string): Omit<ReplySheet, "state"> {
  const apply = (action: r<SheetAction>) =>
    write(chatKey, replySheetState(read(chatKey), action));
  return {
    open: (target, ask = false) => apply({ kind: "open", target, ask }),
    select: (target) => apply({ kind: "select", target }),
    close: () => apply({ kind: "close" }),
    collapse: () => apply({ kind: "collapse" }),
    expand: () => apply({ kind: "expand" }),
  };
}

/**
 * The reply sheet of the open chat, for its conversation. Its state is not
 * kept past the chat's screen.
 */
export function useReplySheet(chatKey: string): ReplySheet {
  const state = useSyncExternalStore(subscribe, () => read(chatKey));
  const actions = useMemo(() => replySheetActions(chatKey), [chatKey]);
  useEffect(() => () => write(chatKey, CLOSED), [chatKey]);
  return useMemo(() => ({ state, ...actions }), [state, actions]);
}

/** A scroll event's offset, as a list's drag and momentum events carry it. */
type ScrollEvent = { nativeEvent: { contentOffset: { y: number } } };

/** A list's drag and momentum handlers, which are given the scroll event. */
export type DragHandlers = {
  onScrollBeginDrag: (event?: r<ScrollEvent>) => void;
  onScrollEndDrag: (event?: r<ScrollEvent>) => void;
  onMomentumScrollBegin: () => void;
  onMomentumScrollEnd: (event?: r<ScrollEvent>) => void;
};

/**
 * The timeline's scroll handlers with one more job: a scroll the person
 * starts that travels `distance` (about 300 points, C137), measured from where
 * their drag began to where the drag or its glide ends, shrinks the sheet
 * back. A shorter scroll, and a scroll the app makes itself, leave it up.
 */
export function collapseAfterScroll(
  handlers: r<ScrollHandlers>,
  collapse: () => void,
  distance: number,
): DragHandlers {
  const drag: { from: number | null } = { from: null };
  const settle = (event?: r<ScrollEvent>) => {
    const at = event?.nativeEvent.contentOffset.y;
    if (drag.from === null || at === undefined) return;
    if (Math.abs(at - drag.from) < distance) return;
    drag.from = null;
    collapse();
  };
  return {
    onScrollBeginDrag: (event) => {
      drag.from = event?.nativeEvent.contentOffset.y ?? null;
      handlers.onScrollBeginDrag();
    },
    onScrollEndDrag: (event) => {
      settle(event);
      handlers.onScrollEndDrag();
    },
    onMomentumScrollBegin: () => handlers.onMomentumScrollBegin(),
    onMomentumScrollEnd: (event) => {
      settle(event);
      drag.from = null;
      handlers.onMomentumScrollEnd();
    },
  };
}

/**
 * What a message's inline group needs of the sheet: which message the sheet
 * is up for (that group gives way to it), and a way to open it. The sheet's
 * other changes are not here, so they never draw the timeline's rows again.
 */
export type SheetOpener = {
  readonly expandedKey: string | null;
  /** The message the sheet is up for, which floats over it, lifted (DR-17); null while it is down. */
  readonly expandedId: string | null;
  open(target: r<SuggestionTarget>): void;
  /** A suggestion is put in the field: the strip, with its Expand, is up for that message. */
  select(target: r<SuggestionTarget>): void;
  /** Shrinks the sheet back: a tap on the floating message. */
  collapse(): void;
};
