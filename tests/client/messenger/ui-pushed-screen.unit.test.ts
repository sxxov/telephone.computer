import { expect, test } from "bun:test";
import { transitions } from "./navigation.support";
import { mount, load, type Component } from "./ui.support";

const PushedScreen = (await load(
  "screens/PushedScreen.tsx",
  "PushedScreen",
)) as unknown as Component;

/** Timers a test moves by hand: `after` records the run, `fire` runs every one still armed. */
function handTimers() {
  const armed = new Map<number, () => void>();
  let next = 0;
  return {
    timers: {
      now: () => 0,
      after: (_ms: number, run: () => void) => {
        const id = next++;
        armed.set(id, run);
        return () => armed.delete(id);
      },
    },
    armed: () => armed.size,
    fire: () => {
      for (const run of [...armed.values()]) run();
      armed.clear();
    },
  };
}

test("a pushed screen draws its skeleton at once and its content when the push has ended", () => {
  transitions.clear();
  const screen = mount(PushedScreen, {
    skeleton: "skeleton",
    children: "content",
  });
  screen.flush();
  // The first frame, and every frame while the screen slides in, is the skeleton: the content is not mounted.
  expect(screen.tree).toBe("skeleton");
  // A pop's end (closing) is not the push's.
  transitions.get("transitionEnd")?.({ data: { closing: true } });
  screen.flush();
  expect(screen.tree).toBe("skeleton");
  transitions.get("transitionEnd")?.({ data: { closing: false } });
  screen.flush();
  expect(screen.tree).toBe("content");
  screen.unmount();
  expect(transitions.size).toBe(0);
});

test("a screen that mounted without a push settles by itself, and a settled screen keeps no timer or listener", () => {
  transitions.clear();
  const hand = handTimers();
  const screen = mount(PushedScreen, {
    skeleton: "skeleton",
    children: "content",
    timers: hand.timers,
  });
  screen.flush();
  expect(screen.tree).toBe("skeleton");
  expect(hand.armed()).toBe(1);
  hand.fire();
  screen.flush();
  expect(screen.tree).toBe("content");
  screen.unmount();
  expect(hand.armed()).toBe(0);
  expect(transitions.size).toBe(0);
});
