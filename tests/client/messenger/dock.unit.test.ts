import { expect, test } from "bun:test";
import {
  DOCK_REST,
  dockBusy,
  dockStep,
  type DockEvent,
  type DockMove,
  type DockState,
} from "../../../packages/client/messenger/src/features/conversation/dock";

// The conversation dock's phases (UL-71): what the dock does to the room above the composer's row, and when. The machine is
// pure: a state and an event give the next state and the move, so every claim below is about those two outputs.

/** Runs events in order; returns the final state and every move made. */
function run(
  events: readonly DockEvent[],
  from: DockState = DOCK_REST,
): { state: DockState; moves: DockMove[] } {
  let state = from;
  const moves: DockMove[] = [];
  for (const event of events) {
    const step = dockStep(state, event);
    state = step.state;
    if (step.move !== null) moves.push(step.move);
  }
  return { state, moves };
}

const reply: DockEvent = { kind: "reply", on: true };
const line: DockEvent = { kind: "line-read" };
const strip = (room: number): DockEvent => ({
  kind: "strip-measured",
  room,
  native: true,
});

test("the strip arrives once its own measure and the field's line read are both in, in either order", () => {
  for (const events of [
    [reply, strip(84), line],
    [reply, line, strip(84)],
    [line, strip(84), reply],
  ]) {
    const { state, moves } = run(events);
    expect(moves).toEqual([{ kind: "arrive", room: 84, still: false }]);
    expect(state.phase).toBe("stripArriving");
  }
  // With only one of them in, nothing moves and no room is made.
  expect(run([reply, strip(84)]).moves).toEqual([]);
  expect(run([reply, line]).moves).toEqual([]);
});

test("a measure from React Native's placeholder is ignored: only the host's own room counts", () => {
  const placeholder: DockEvent = {
    kind: "strip-measured",
    room: 101,
    native: false,
  };
  const { state, moves } = run([reply, line, placeholder]);
  expect(moves).toEqual([]);
  expect(state.stripRoom).toBeNull();
  const own = run([reply, line, placeholder, strip(84)]);
  expect(own.moves).toEqual([{ kind: "arrive", room: 84, still: false }]);
});

test("Reduce Motion: the strip arrives and leaves at once", () => {
  const { state, moves } = run([
    { kind: "reduced", on: true },
    reply,
    line,
    strip(84),
    { kind: "settled" },
    { kind: "reply", on: false },
  ]);
  expect(moves).toEqual([
    { kind: "arrive", room: 84, still: true },
    { kind: "leave", still: true },
  ]);
  expect(state.phase).toBe("stripLeaving");
});

test("a strip that measures again after it arrived moves the room to its new height at once", () => {
  const { moves, state } = run([
    reply,
    line,
    strip(84),
    { kind: "settled" },
    strip(101),
  ]);
  expect(moves.at(-1)).toEqual({ kind: "retarget", room: 101 });
  expect(state.stripRoom).toBe(101);
  // The same room again is no move.
  expect(run([reply, line, strip(84), strip(84)]).moves).toHaveLength(1);
});

test("the sheet opens at its own measure, and closes to the strip's cached room, never a placeholder's", () => {
  const { state, moves } = run([
    reply,
    line,
    strip(84),
    { kind: "settled" },
    { kind: "sheet", up: true },
    { kind: "sheet-measured", room: 334 },
    // The strip stays mounted under the sheet and may measure again: React Native's 93 is ignored.
    { kind: "strip-measured", room: 101, native: false },
    { kind: "sheet", up: false },
    { kind: "settled" },
  ]);
  expect(moves).toEqual([
    { kind: "arrive", room: 84, still: false },
    { kind: "open", room: 334, still: false },
    { kind: "close", room: 84 },
  ]);
  expect(state.phase).toBe("stripRest");
});

test("a sheet whose panel measures twice moves the room to the second, on the same spring", () => {
  const { moves } = run([
    reply,
    line,
    strip(84),
    { kind: "settled" },
    { kind: "sheet", up: true },
    { kind: "sheet-measured", room: 290 },
    { kind: "sheet-measured", room: 334 },
  ]);
  expect(moves.slice(1)).toEqual([
    { kind: "open", room: 290, still: false },
    { kind: "open", room: 334, still: false },
  ]);
});

test("the sheet asked for before the strip has arrived opens on the arrival's room", () => {
  const { state, moves } = run([
    reply,
    line,
    strip(84),
    { kind: "sheet", up: true },
    { kind: "sheet-measured", room: 334 },
  ]);
  expect(moves).toEqual([
    { kind: "arrive", room: 84, still: false },
    { kind: "open", room: 334, still: false },
  ]);
  expect(state.phase).toBe("sheetOpen");
});

test("the strip leaves from either strip state, and from under the sheet at once", () => {
  const arriving = run([reply, line, strip(84), { kind: "reply", on: false }]);
  expect(arriving.moves.at(-1)).toEqual({ kind: "leave", still: false });
  const resting = run([
    reply,
    line,
    strip(84),
    { kind: "settled" },
    { kind: "reply", on: false },
  ]);
  expect(resting.moves.at(-1)).toEqual({ kind: "leave", still: false });
  const under = run([
    reply,
    line,
    strip(84),
    { kind: "settled" },
    { kind: "sheet", up: true },
    { kind: "sheet-measured", room: 334 },
    { kind: "reply", on: false },
  ]);
  expect(under.moves.at(-1)).toEqual({ kind: "leave", still: true });
  expect(under.state.phase).toBe("stripLeaving");
  // It ends at rest, and the next reply measures afresh.
  const done = run([{ kind: "settled" }], under.state);
  expect(done.state.phase).toBe("rest");
  expect(done.state.stripRoom).toBeNull();
});

test("a close that finds no strip room waits for it", () => {
  const { moves } = run(
    [
      { kind: "sheet", up: false },
      { kind: "strip-measured", room: 84, native: true },
    ],
    { ...DOCK_REST, phase: "sheetOpen", reply: true, lineRead: true },
  );
  expect(moves).toEqual([{ kind: "close", room: 84 }]);
});

test("a reply that begins while the last strip is leaving arrives once it has gone", () => {
  const { moves, state } = run([
    reply,
    line,
    strip(84),
    { kind: "reply", on: false },
    reply,
    strip(84),
    { kind: "settled" },
  ]);
  expect(moves).toEqual([
    { kind: "arrive", room: 84, still: false },
    { kind: "leave", still: false },
    { kind: "arrive", room: 84, still: false },
  ]);
  expect(state.phase).toBe("stripArriving");
});

test("events that mean nothing in a phase change nothing", () => {
  expect(run([{ kind: "sheet", up: true }, { kind: "settled" }]).state).toEqual(
    DOCK_REST,
  );
  expect(run([{ kind: "sheet-measured", room: 334 }]).moves).toEqual([]);
  expect(run([{ kind: "reply", on: false }]).state).toEqual(DOCK_REST);
});

test("the anchor leaves the offset alone in every phase but rest and the strip at rest", () => {
  expect(dockBusy("rest")).toBe(false);
  expect(dockBusy("stripRest")).toBe(false);
  for (const phase of [
    "stripArriving",
    "sheetOpening",
    "sheetOpen",
    "sheetClosing",
    "stripLeaving",
  ] as const)
    expect(dockBusy(phase)).toBe(true);
});

test("a sheet asked for before the strip has measured opens on its own measure, and the close waits for the strip's room", () => {
  const { state, moves } = run([
    reply,
    line,
    { kind: "sheet", up: true },
    { kind: "sheet-measured", room: 334 },
    { kind: "sheet", up: false },
    strip(84),
  ]);
  expect(moves).toEqual([
    { kind: "open", room: 334, still: false },
    { kind: "close", room: 84 },
  ]);
  expect(state.phase).toBe("sheetClosing");
});

test("the sheet's room comes on the spring, as the strip's does, so the rows above it never leave the screen; under Reduce Motion it is a fade (W4-SHEET-4)", () => {
  const steps = [
    reply,
    line,
    strip(84),
    { kind: "settled" },
    { kind: "sheet", up: true },
    { kind: "sheet-measured", room: 334 },
  ] as const;
  expect(run([...steps]).moves.at(-1)).toEqual({
    kind: "open",
    room: 334,
    still: false,
  });
  expect(run([{ kind: "reduced", on: true }, ...steps]).moves.at(-1)).toEqual({
    kind: "open",
    room: 334,
    still: true,
  });
});
