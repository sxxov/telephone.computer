import { useRouter } from "expo-router";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ScrollHandlers } from "../media/api";
import type { SuggestionTarget } from "../suggestions/requests";
import { replySheetRoute } from "./reply-sheet-route";
import type { ChatRoute } from "./routes";

/**
 * Where the reply sheet stands. It is set for one message (`target`), and while
 * it is, the message's strip sits above the composer and its inline card is
 * hidden. `expanded` says the sheet's route is open over the conversation, the
 * half sheet; otherwise the strip is all there is. `refine` says the refine
 * row is open.
 *
 * @public Used by `replySheetState` below and by its unit tests.
 */
export type SheetState = {
  /** The message the sheet shows suggestions for; null while there is none. */
  readonly target: SuggestionTarget | null;
  readonly expanded: boolean;
  readonly refine: boolean;
};

/** @public Used by `replySheetState` below and by its unit tests. */
export type SheetAction =
  | { kind: "open"; target: r<SuggestionTarget>; refine: boolean }
  | { kind: "close" }
  | { kind: "collapse" }
  | { kind: "expand" };

/** @public Used by `replySheetState` below and by the sheet's unit tests. */
export const CLOSED: SheetState = {
  target: null,
  expanded: false,
  refine: false,
};

/**
 * The sheet's transitions. Opening is always expanded: for another message it
 * starts fresh; for the open one it expands, and it opens the refine row when
 * asked (the wand) and keeps it open. Collapse and expand only apply to a sheet
 * with a message, and a change that changes nothing returns the same state, so
 * dragging a timeline that has no sheet over it draws nothing again.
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
        refine: action.refine || (same && state.refine),
      };
    }
    case "close":
      return state.target === null && !state.expanded ? state : CLOSED;
    case "collapse":
      return state.expanded ? { ...state, expanded: false } : state;
    case "expand":
      return state.target === null || state.expanded
        ? state
        : { ...state, expanded: true };
  }
}

// The sheet's state is shared by the conversation, which draws the strip, and
// the sheet's own route, which is a screen of its own over it. One entry per
// chat, so the sheet of one chat never shows in another; it is the screens'
// view of what is open and is not kept anywhere (the draft and the reply
// context are what outlive a screen).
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

/** One chat's sheet state, drawn again when it changes. */
export function useSheetState(chatKey: string): SheetState {
  return useSyncExternalStore(subscribe, () => read(chatKey));
}

/** The reply sheet's state and the changes of it; the changes keep one identity. */
export type ReplySheet = {
  readonly state: SheetState;
  /** Opens the sheet for a message; `refine` opens its refine row too (the composer's wand). */
  open(target: r<SuggestionTarget>, refine?: boolean): void;
  /** Ends the sheet: the strip goes, and the half sheet over the conversation with it. */
  close(): void;
  /** The timeline is dragged: the half sheet goes and the strip stays. */
  collapse(): void;
  /** The strip is tapped: the half sheet opens over the conversation. */
  expand(): void;
};

/** What the sheet's changes navigate with. */
type Navigator = {
  push(href: r<ReturnType<typeof replySheetRoute>>): void;
  back(): void;
};

/**
 * The reply sheet's changes for a chat. Opening or expanding it pushes its
 * route over the conversation, and closing or collapsing it, while that route
 * is open, goes back; whether it is open is the state's `expanded`, so a
 * second drag of the timeline never goes back past the conversation.
 *
 * @public Used by `useSheetActions` below and by the sheet's unit tests.
 */
export function replySheetActions(
  chat: r<ChatRoute>,
  router: r<Navigator>,
): Omit<ReplySheet, "state"> {
  const { chatKey } = chat;
  const apply = (action: r<SheetAction>): SheetState => {
    const before = read(chatKey);
    write(chatKey, replySheetState(before, action));
    return before;
  };
  const showing = () => router.push(replySheetRoute(chat));
  return {
    open: (target, refine = false) => {
      if (!apply({ kind: "open", target, refine }).expanded) showing();
    },
    close: () => {
      if (apply({ kind: "close" }).expanded) router.back();
    },
    collapse: () => {
      if (apply({ kind: "collapse" }).expanded) router.back();
    },
    expand: () => {
      const before = read(chatKey);
      if (before.target === null || before.expanded) return;
      apply({ kind: "expand" });
      showing();
    },
  };
}

/** The reply sheet's changes for a chat, with the app's router. */
export function useSheetActions(chat: r<ChatRoute>): Omit<ReplySheet, "state"> {
  const router = useRouter();
  const { chatKey, network } = chat;
  return useMemo(
    () => replySheetActions({ chatKey, network }, router),
    [chatKey, network, router],
  );
}

/**
 * The reply sheet of the open chat, for its conversation. Its state is not
 * kept past the chat's screen.
 */
export function useReplySheet(chat: r<ChatRoute>): ReplySheet {
  const { chatKey } = chat;
  const state = useSheetState(chatKey);
  const actions = useSheetActions(chat);
  useEffect(() => () => write(chatKey, CLOSED), [chatKey]);
  return useMemo(() => ({ state, ...actions }), [state, actions]);
}

/**
 * The sheet's own route is gone (a drag down, Back, or a close that went back
 * itself): the half sheet is no longer there, and what is left is the strip.
 */
export function useLeaveSheetWhenGone(chatKey: string | null): void {
  useEffect(
    () => () => {
      if (chatKey !== null)
        write(chatKey, replySheetState(read(chatKey), { kind: "collapse" }));
    },
    [chatKey],
  );
}

/**
 * The timeline's scroll handlers with one more job: the person starting to
 * drag the timeline puts the half sheet away, leaving the strip. Only a drag
 * counts, so the scroll that lifts a message above the sheet never does.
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
 * What a message's inline card needs of the sheet: whether it is set for the
 * card's message (the card hides then), and a way to open it. The sheet's
 * other changes (collapse, expand) are not here, so they never draw the
 * timeline's rows again.
 */
export type SheetOpener = {
  readonly openKey: string | null;
  open(target: r<SuggestionTarget>): void;
};
