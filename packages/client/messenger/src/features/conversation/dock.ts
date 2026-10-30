/*
 * The conversation dock's phases (UL-71, docs/scratch/agents/ul71-dock-design.md): what stands above the composer's row
 * (the reply's strip or the reply sheet) and the room the timeline makes for it, as one machine. The room is one value
 * (`room`), and it is written only by a move this machine names, at the moment the machine names it: never by a layout
 * report, which arrives a commit after the thing it measures and, for a glass host, in two steps.
 */

/** Where the dock stands. `rest`: no reply. */
export type DockPhase =
  | "rest"
  | "stripArriving"
  | "stripRest"
  | "sheetOpening"
  | "sheetOpen"
  | "sheetClosing"
  | "stripLeaving";

export type DockState = {
  phase: DockPhase;
  /** A reply is on: its strip is mounted in the slot, drawn once it has arrived. */
  reply: boolean;
  /** The strip's room (its height and the gap above the row) as its own host measured it; null until then. */
  stripRoom: number | null;
  /** The field's line count has been read, so the row's height is known and nothing shifts when the strip arrives. */
  lineRead: boolean;
  /** The sheet went while the strip's room was not known: the close waits for it. */
  closing: boolean;
  /** Reduce Motion: the strip arrives and leaves at once, with a fade. */
  reduced: boolean;
};

export type DockEvent =
  /** A reply began or ended. */
  | { kind: "reply"; on: boolean }
  /**
   * The strip measured itself. `native` is the glass host's own layout (iOS) or the strip's final one (Android); a
   * measure from React Native's placeholder, taken before the host laid itself out, is ignored.
   */
  | { kind: "strip-measured"; room: number; native: boolean }
  | { kind: "line-read" }
  /** The sheet was asked for (`up`) or put away. */
  | { kind: "sheet"; up: boolean }
  /** The sheet's panel measured itself: its room. */
  | { kind: "sheet-measured"; room: number }
  /** The move the machine named has ended (the strip's spring settled). */
  | { kind: "settled" }
  | { kind: "reduced"; on: boolean };

/** What the dock's worklets do, and when: the only writes of `room`. */
export type DockMove =
  | { kind: "arrive"; room: number; still: boolean }
  /** The strip's room changed after it arrived (its text wrapped otherwise): at once. */
  | { kind: "retarget"; room: number }
  /** The sheet's room, on the spring the strip's arrival has (a fade under Reduce Motion): at once, the rows above it left the screen for 3 frames and came back (W4-SHEET-4). */
  | { kind: "open"; room: number; still: boolean }
  | { kind: "close"; room: number }
  | { kind: "leave"; still: boolean };

export type DockStep = { state: DockState; move: DockMove | null };

export const DOCK_REST: DockState = {
  phase: "rest",
  reply: false,
  stripRoom: null,
  lineRead: false,
  closing: false,
  reduced: false,
};

/** Whether the list's anchor must leave the offset alone: the dock is moving it (the strip arriving or leaving, the sheet's moves). */
export function dockBusy(phase: DockPhase): boolean {
  return phase !== "rest" && phase !== "stripRest";
}

const sheetPhase = (phase: DockPhase): boolean =>
  phase === "sheetOpening" || phase === "sheetOpen" || phase === "sheetClosing";

/** The strip comes once its own measure and the field's line read are in. */
function arrival(state: r<DockState>): DockStep {
  if (
    state.phase !== "rest" ||
    !state.reply ||
    state.stripRoom === null ||
    !state.lineRead
  )
    return { state: { ...state }, move: null };
  return {
    state: { ...state, phase: "stripArriving" },
    move: { kind: "arrive", room: state.stripRoom, still: state.reduced },
  };
}

function stripMeasured(
  state: r<DockState>,
  event: r<{ room: number; native: boolean }>,
): DockStep {
  if (!event.native || event.room <= 0 || event.room === state.stripRoom)
    return { state: { ...state }, move: null };
  const next = { ...state, stripRoom: event.room };
  if (state.phase === "rest") return arrival(next);
  if (state.phase === "stripRest" || state.phase === "stripArriving")
    return { state: next, move: { kind: "retarget", room: event.room } };
  // The sheet is up or going: the close will use the new room; a close that waited for it goes now.
  if (state.phase === "sheetClosing" && state.closing)
    return {
      state: { ...next, closing: false },
      move: { kind: "close", room: event.room },
    };
  return { state: next, move: null };
}

function replyChanged(state: r<DockState>, on: boolean): DockStep {
  if (on === state.reply) return { state: { ...state }, move: null };
  if (on) return arrival({ ...state, reply: true });
  // The reply ended: from the strip or from under the sheet, the room goes. A sheet takes none of its own to leave.
  const next = { ...state, reply: false, stripRoom: null, closing: false };
  if (state.phase === "rest") return { state: next, move: null };
  return {
    state: { ...next, phase: "stripLeaving" },
    move: { kind: "leave", still: state.reduced || sheetPhase(state.phase) },
  };
}

function sheetAsked(state: r<DockState>, up: boolean): DockStep {
  if (up) {
    // The sheet does not wait for the strip: it can open before the strip has measured itself (its room is its own).
    const fromStrip =
      state.phase === "stripRest" ||
      state.phase === "stripArriving" ||
      (state.phase === "rest" && state.reply);
    if (!fromStrip) return { state: { ...state }, move: null };
    return { state: { ...state, phase: "sheetOpening" }, move: null };
  }
  if (state.phase !== "sheetOpening" && state.phase !== "sheetOpen")
    return { state: { ...state }, move: null };
  // Back to the strip's own room, cached: the strip stayed mounted, so its height is known (a placeholder is never used).
  if (state.stripRoom === null)
    return {
      state: { ...state, phase: "sheetClosing", closing: true },
      move: null,
    };
  return {
    state: { ...state, phase: "sheetClosing" },
    move: { kind: "close", room: state.stripRoom },
  };
}

function sheetMeasured(state: r<DockState>, room: number): DockStep {
  if (state.phase !== "sheetOpening" && state.phase !== "sheetOpen")
    return { state: { ...state }, move: null };
  return {
    state: { ...state, phase: "sheetOpen" },
    move: { kind: "open", room, still: state.reduced },
  };
}

function settled(state: r<DockState>): DockStep {
  // A reply that began while the last one was leaving arrives now.
  if (state.phase === "stripLeaving")
    return arrival({ ...state, phase: "rest" });
  if (state.phase === "stripArriving" || state.phase === "sheetClosing")
    return { state: { ...state, phase: "stripRest" }, move: null };
  return { state: { ...state }, move: null };
}

/** The dock's one transition function: a state and an event give the next state and the move to make, if any. */
export function dockStep(state: r<DockState>, event: r<DockEvent>): DockStep {
  switch (event.kind) {
    case "reply":
      return replyChanged(state, event.on);
    case "strip-measured":
      return stripMeasured(state, event);
    case "line-read":
      return arrival({ ...state, lineRead: true });
    case "sheet":
      return sheetAsked(state, event.up);
    case "sheet-measured":
      return sheetMeasured(state, event.room);
    case "settled":
      return settled(state);
    case "reduced":
      return { state: { ...state, reduced: event.on }, move: null };
  }
}
