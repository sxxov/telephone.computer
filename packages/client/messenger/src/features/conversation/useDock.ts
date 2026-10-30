import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { scheduleOnRN } from "react-native-worklets";
import {
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import type { FieldGrowth } from "../../ui/domain/conversation/fieldGrowth";
import { useReducedMotion } from "../../ui/hooks/useReducedMotion";
import { MOTION_ROLES, physics } from "../../ui/theme/motion";
import {
  DOCK_REST,
  dockBusy,
  dockStep,
  type DockEvent,
  type DockMove,
  type DockState,
} from "./dock";

/** What the conversation's dock is, for the screen: the shared values the kit draws from and the list scrolls by. */
export type Dock = {
  /** The room the dock holds above the composer's row: 0, the strip's room or the sheet's. Written only by the dock's moves. */
  room: SharedValue<number>;
  /** The strip's own room, once its host measured it. */
  stripRoom: SharedValue<number>;
  /** How much taller than one line the composer's field is, and whether it is moving: written by the composer on its own spring (C150); the list and the dock's layers follow it. */
  field: FieldGrowth;
  /** A move of `room` is running: the list's keyboard handling is frozen, and the scroll view follows the room itself. */
  moving: SharedValue<boolean>;
  /** Where the list lands as the sheet goes (its offset before the hold), -1 for none: the room's next change writes it. */
  landing: SharedValue<number>;
  /**
   * The list's offset as the scroll view's own thread had it where the last move ended with no sheet up (-1 for none, or once the
   * reader dragged): where the list lands as the sheet goes. The layout's JS mirror of the offset is a room too high on Android
   * once a strip's padding change has been counted twice, and an offset read after the sheet was asked for is already short of
   * the target's group, which the sheet takes out of the list.
   */
  rest: SharedValue<number>;
  /** The sheet was asked for and has not gone: `rest` is not written meanwhile. */
  sheetUp: SharedValue<boolean>;
  /** Tells the dock where the list lands as the sheet goes. */
  land: (offset: number) => void;
  /** The sheet's room once its panel measured itself; null while it has not (the list's hold waits for it). */
  sheetRoom: number | null;
  /** Whether the list's anchor must leave the offset alone (the dock is moving it, or about to). */
  busy: () => boolean;
  send: (event: r<DockEvent>) => void;
  /**
   * Runs `fn` as the reply's strip starts to rise (its host has mounted and measured itself): now when it is already up. A swipe to reply
   * puts the person in the field then, so the strip and the keyboard rise in one motion and the keyboard never starts while the strip
   * is still mounting. A strip that never comes (a chat that takes no reply, a message that is gone) lets it run after `ARRIVAL_WAIT_MS`.
   */
  afterArrival: (fn: () => void) => void;
};

/** The longest a field's focus waits for the strip to start rising: its host measures itself within a fraction of this. */
const ARRIVAL_WAIT_MS = 600;

/**
 * An at-once move: a timing too short to see, so it lands in the next frame, after the scroll view is told it is moving, then held
 * for a few frames at the room it reached: the move is over (and the keyboard handling unfrozen) only after the frame the room
 * arrived in, or the keyboard controller added the same change to the offset a second time from a stale read.
 */
const AT_ONCE_MS = 1;
const SETTLE_MS = 48;

/** The move on the UI thread: the room written by a spring, a timing or an at-once step, `done` when it ends. */
function writeRoom(
  move: r<DockMove>,
  room: wr<SharedValue<number>>,
  done: (finished?: boolean) => void,
): void {
  switch (move.kind) {
    case "arrive":
      room.value = move.still
        ? withTiming(move.room, { duration: MOTION_ROLES.duration.fade }, done)
        : withSpring(move.room, physics(MOTION_ROLES.spatial.default), done);
      return;
    case "leave":
      room.value = move.still
        ? withTiming(0, { duration: MOTION_ROLES.duration.fade }, done)
        : withSpring(0, physics(MOTION_ROLES.spatial.default), done);
      return;
    case "open":
      room.value = move.still
        ? withTiming(move.room, { duration: MOTION_ROLES.duration.fade }, done)
        : withSpring(move.room, physics(MOTION_ROLES.spatial.default), done);
      return;
    case "retarget":
    case "close":
      room.value = withSequence(
        withTiming(move.room, { duration: AT_ONCE_MS }),
        withTiming(move.room, { duration: SETTLE_MS }, done),
      );
      return;
  }
}

/** Whether the dock owns the list's offset: it is moving, or a reply began and its strip has not arrived yet (nothing moves the list before the strip). */
function busyIn(current: r<DockState>): boolean {
  return dockBusy(current.phase) || (current.reply && current.phase === "rest");
}

/**
 * The flag the scroll view reads (`Dock.sheetUp`): a sheet is up from the commit that asks for it (it takes the target's group out of
 * the list, which shortens the list under the offset) until its close has ended (`writeRoom`'s `done`), or at once when the sheet
 * goes with no close to make.
 */
function flagSheet(
  event: r<DockEvent>,
  move: r<DockMove> | null,
  sheetUp: wr<SharedValue<boolean>>,
): void {
  if (event.kind !== "sheet") return;
  if (event.up) sheetUp.value = true;
  else if (move === null) sheetUp.value = false;
}

/** The composer's field growth and whether it moves (`Dock.field`): written by the composer, read by the list and the dock's layers. */
function useFieldValues(): FieldGrowth {
  const grown = useSharedValue(0);
  const moving = useSharedValue(false);
  return useMemo(() => ({ grown, moving }), [grown, moving]);
}

/** Tells the dock's machine the system's Reduce Motion setting once it is known, and when it changes. */
function useReducedDock(send: r<{ current: (event: r<DockEvent>) => void }>) {
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced.current !== null)
      send.current({ kind: "reduced", on: reduced.current });
  }, [reduced.current]);
}

/** The wait of `Dock.afterArrival`: what waits for the strip, and the release the dock's settling (or the wait's end) gives it. */
function useAfterArrival(state: r<{ current: DockState }>) {
  const waiting = useRef<(() => void) | null>(null);
  const release = useCallback(() => {
    const fn = waiting.current;
    waiting.current = null;
    fn?.();
  }, []);
  const afterArrival = useCallback(
    (fn: () => void) => {
      const { phase } = state.current;
      if (phase === "stripRest" || phase === "stripArriving") {
        fn();
        return;
      }
      waiting.current = fn;
      setTimeout(release, ARRIVAL_WAIT_MS);
    },
    [state, release],
  );
  return { afterArrival, release };
}

/**
 * The conversation's dock (UL-71): the reducer's phase in a ref, the shared values on the UI thread, and the moves that write
 * the room. The strip and the list never read a layout report for the room: the strip's host measures itself once, the sheet's
 * panel once, and the moves land in the frame the machine names (`dock.ts`).
 */
export function useDock(): Dock {
  const room = useSharedValue(0);
  const stripRoom = useSharedValue(0);
  const field = useFieldValues();
  const moving = useSharedValue(false);
  const landing = useSharedValue(-1);
  const rest = useSharedValue(-1);
  const sheetUp = useSharedValue(false);
  const state = useRef<DockState>(DOCK_REST);
  const [sheetRoom, setSheetRoom] = useState<number | null>(null);
  const send = useRef<(event: r<DockEvent>) => void>(() => undefined);
  const { afterArrival, release } = useAfterArrival(state);
  const run = useCallback(
    (move: r<DockMove>) => {
      const settled = () => send.current({ kind: "settled" });
      const done = (finished?: boolean) => {
        "worklet";
        moving.value = false;
        if (move.kind === "close" || move.kind === "leave")
          sheetUp.value = false;
        if (finished === true) scheduleOnRN(settled);
      };
      moving.value = true;
      writeRoom(move, room, done);
    },
    [room, moving, sheetUp],
  );
  send.current = (event: r<DockEvent>) => {
    const step = dockStep(state.current, event);
    state.current = step.state;
    if (event.kind === "strip-measured" && event.native)
      stripRoom.value = event.room;
    // The strip's host has mounted and measured itself (its heavy first frames are behind it) and its spring starts now: the field takes the
    // keyboard with it, so the strip and the keyboard rise in one motion. A keyboard that began while the strip mounted stalled the frames
    // that move the composer and the list, and they caught up in one frame, ahead of it.
    if (step.move?.kind === "arrive") release();
    if (event.kind === "sheet-measured" && step.state.phase === "sheetOpen")
      setSheetRoom(event.room);
    if (event.kind === "sheet" && !event.up) setSheetRoom(null);
    flagSheet(event, step.move, sheetUp);
    if (step.move !== null) run(step.move);
  };
  useReducedDock(send);
  const busy = useCallback(() => busyIn(state.current), []);
  const land = useCallback(
    (offset: number) => {
      landing.value = offset;
    },
    [landing],
  );
  const stable = useCallback((event: r<DockEvent>) => send.current(event), []);
  return useMemo(
    () => ({
      room,
      stripRoom,
      field,
      moving,
      landing,
      rest,
      sheetUp,
      land,
      sheetRoom,
      busy,
      send: stable,
      afterArrival,
    }),
    [
      room,
      stripRoom,
      field,
      moving,
      landing,
      rest,
      sheetUp,
      land,
      sheetRoom,
      busy,
      stable,
      afterArrival,
    ],
  );
}

/**
 * Tells the dock's machine of the reply and the sheet in the commit they happen in (its moves land in the next frame): a reply
 * began or ended, the sheet was asked for or put away, and the field's lines are read from its first frame (`firstFrameLines`).
 */
export function useDockEvents(
  dock: r<Pick<Dock, "send">>,
  reply: boolean,
  sheet: boolean,
): void {
  const { send } = dock;
  useLayoutEffect(() => send({ kind: "line-read" }), [send]);
  useLayoutEffect(() => send({ kind: "reply", on: reply }), [send, reply]);
  useLayoutEffect(() => send({ kind: "sheet", up: sheet }), [send, sheet]);
}

/**
 * The dock's measure of the reply sheet, held until the sheet's layout is final (W4-SHEET-3). The sheet lays out at once and again as its
 * suggestions arrive (338 then 470 pt, 90 ms apart, in a run), and each layout was an `open` move of the room and a new hold of the
 * message over it: three writers of the list's offset in turn, and a snap. Now the room is measured once, with the sheet's own settled
 * signal (`onSettled`, as the sheet starts to rise), which is also when the list is told the sheet has shown and holds its message once.
 * Layouts after that, a longer wait for the suggestions, go through at once as a retarget.
 */
export function useSheetMeasure(
  dock: r<Pick<Dock, "send">>,
  asSheet: boolean,
  setShown: (targetKey: string | null) => void,
) {
  const room = useRef(0);
  const settled = useRef(false);
  const armed = useRef(asSheet);
  armed.current = asSheet;
  const { send } = dock;
  const onSlotLayout = useCallback(
    (next: number) => {
      room.current = next;
      if (armed.current && !settled.current) return;
      send({ kind: "sheet-measured", room: next });
    },
    [send],
  );
  const onShown = useCallback(
    (targetKey: string | null) => {
      settled.current = targetKey !== null;
      if (targetKey !== null)
        send({ kind: "sheet-measured", room: room.current });
      setShown(targetKey);
    },
    [send, setShown],
  );
  return { onSlotLayout, onShown };
}
