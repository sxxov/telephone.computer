import { expect, test } from "bun:test";
import { transitions } from "./navigation.support";
import {
  load,
  mount,
  nodes,
  styleOf,
  themeOf,
  useThemeKind,
  type Component,
} from "./ui.support";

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

test("a pushed screen draws its skeleton at once and its content one frame later, without waiting for the push to end", () => {
  transitions.clear();
  const hand = handTimers();
  const screen = mount(PushedScreen, {
    skeleton: "skeleton",
    children: "content",
    timers: hand.timers,
  });
  screen.flush();
  // The first frame is the skeleton: the content is not mounted, and the push's own events are not waited for.
  expect(screen.tree).toBe("skeleton");
  expect(transitions.size).toBe(0);
  expect(hand.armed()).toBe(1);
  hand.fire();
  screen.flush();
  expect(screen.tree).toBe("content");
  screen.unmount();
  expect(hand.armed()).toBe(0);
});

test("a screen that is unmounted before its first frame is over never mounts its content", () => {
  const hand = handTimers();
  const screen = mount(PushedScreen, {
    skeleton: "skeleton",
    children: "content",
    timers: hand.timers,
  });
  screen.flush();
  screen.unmount();
  expect(hand.armed()).toBe(0);
});

test("a pushed screen with no skeleton of its own draws the destination's tone from its first frame: the page's, or the conversation's canvas", () => {
  for (const kind of ["ios", "ios-dark", "android", "android-dark"] as const) {
    useThemeKind(kind);
    const theme = themeOf(kind);
    const toneOf = (tone: "page" | "conversation" | undefined) => {
      transitions.clear();
      const screen = mount(PushedScreen, {
        skeleton: null,
        ...(tone === undefined ? {} : { tone }),
        children: "content",
      });
      screen.flush();
      const [view] = nodes(screen.tree, "View");
      const fill = styleOf(view!).backgroundColor;
      screen.unmount();
      return fill;
    };
    expect(toneOf(undefined), kind).toEqual(theme.color.surface.screen.base);
    expect(toneOf("page"), kind).toEqual(theme.color.surface.screen.base);
    expect(toneOf("conversation"), kind).toEqual(
      theme.color.surface.conversation.canvas,
    );
  }
  // In light the two pages are different tones (so the prop matters: the flash was a page tone replaced by the canvas).
  const light = themeOf("ios");
  expect(light.color.surface.conversation.canvas).not.toEqual(
    light.color.surface.screen.base,
  );
});
