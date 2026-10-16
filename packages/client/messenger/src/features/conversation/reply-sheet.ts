import { useCallback, useMemo, useReducer } from "react";
import type { ScrollHandlers } from "../media/api";
import type { SuggestionTarget } from "../suggestions/requests";

/**
 * Where the reply sheet stands. It is open for one message (`target`), as the
 * full sheet or collapsed to the strip above the composer; `refine` says the
 * refine row is open. While a target is set the message's inline card is
 * hidden.
 *
 * @public Used by `replySheetState` below and by its unit tests.
 */
export type SheetState = {
  /** The message the sheet shows suggestions for; null while it is closed. */
  readonly target: SuggestionTarget | null;
  readonly collapsed: boolean;
  readonly refine: boolean;
};

/** @public Used by `replySheetState` below and by its unit tests. */
export type SheetAction =
  | { kind: "open"; target: r<SuggestionTarget>; refine: boolean }
  | { kind: "close" }
  | { kind: "collapse" }
  | { kind: "expand" };

/** @public Used by `useReplySheet` below and by the sheet's unit tests. */
export const CLOSED: SheetState = {
  target: null,
  collapsed: false,
  refine: false,
};

/**
 * The sheet's transitions. Opening is always expanded: for another message it
 * starts fresh; for the open one it expands, and it opens the refine row when
 * asked (the wand) and keeps it open.
 * Collapse and expand only apply to an open sheet, and a change that changes
 * nothing returns the same state, so scrolling a collapsed or closed sheet's
 * timeline draws nothing again.
 *
 * @public Used by `useReplySheet` below and by its unit tests.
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
        collapsed: false,
        refine: action.refine || (same && state.refine),
      };
    }
    case "close":
      return state.target === null ? state : CLOSED;
    case "collapse":
      return state.target === null || state.collapsed
        ? state
        : { ...state, collapsed: true };
    case "expand":
      return state.target === null || !state.collapsed
        ? state
        : { ...state, collapsed: false };
  }
}

/** The reply sheet's state and the changes of it; the changes keep one identity. */
export type ReplySheet = {
  readonly state: SheetState;
  /** Opens the sheet for a message; `refine` opens its refine row too (the composer's wand). */
  open(target: r<SuggestionTarget>, refine?: boolean): void;
  close(): void;
  /** The timeline is scrolled: the sheet becomes the strip. */
  collapse(): void;
  /** The strip is tapped: it becomes the sheet again. */
  expand(): void;
};

export function useReplySheet(): ReplySheet {
  const [state, dispatch] = useReducer(replySheetState, CLOSED);
  const open = useCallback(
    (target: r<SuggestionTarget>, refine = false) =>
      dispatch({ kind: "open", target, refine }),
    [],
  );
  const close = useCallback(() => dispatch({ kind: "close" }), []);
  const collapse = useCallback(() => dispatch({ kind: "collapse" }), []);
  const expand = useCallback(() => dispatch({ kind: "expand" }), []);
  return useMemo(
    () => ({ state, open, close, collapse, expand }),
    [state, open, close, collapse, expand],
  );
}

/**
 * The timeline's scroll handlers with one more job: the person starting to
 * drag the timeline collapses the open sheet to its strip. Only a drag counts,
 * so the scroll that lifts a message above the sheet never collapses it.
 */
export function collapseOnDrag(
  handlers: r<ScrollHandlers>,
  collapse: () => void,
): ScrollHandlers {
  return {
    ...handlers,
    onScrollBeginDrag: () => {
      collapse();
      handlers.onScrollBeginDrag();
    },
  };
}

/**
 * What a message's inline card needs of the sheet: whether it is open for the
 * card's message (the card hides then), and a way to open it. The sheet's other
 * changes (collapse, expand) are not here, so they never draw the timeline's rows again.
 */
export type SheetOpener = {
  readonly openKey: string | null;
  open(target: r<SuggestionTarget>): void;
};
