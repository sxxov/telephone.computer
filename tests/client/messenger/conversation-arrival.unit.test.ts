import { expect, test } from "bun:test";
import { env, load, mount, nodes, type Component } from "./ui.support";
import { fakeTimers } from "./timers.support";

const Arrival = (await load(
  "domain/conversation/Arrival.tsx",
  "Arrival",
)) as unknown as Component;

// The list arriving (OWN-6, T13): a list in hand is drawn at once; one that is not shows nothing for 100 ms after the
// screen opened, then its skeleton, and a single fade-through to the list once its rows are mounted.

const base = {
  skeleton: "skeleton",
  children: "list",
  skeletonAfter: 100,
};

/** The layers the arrival draws: the list's, and the skeleton's once it is mounted. */
function layers(tree: unknown): number {
  return nodes(tree, "Animated.View").length;
}

test("a list that is ready at its first frame is drawn at once: no skeleton layer, no animation", () => {
  env.native.motion.length = 0;
  const timers = fakeTimers();
  const arrival = mount(Arrival, {
    ...base,
    ready: true,
    drawn: false,
    timers,
  });
  arrival.flush();
  expect(layers(arrival.tree)).toBe(1);
  expect(nodes(arrival.tree, "Animated.View")[0]?.props.pointerEvents).toBe(
    "auto",
  );
  timers.advance(1_000);
  arrival.flush();
  expect(layers(arrival.tree)).toBe(1);
  expect(env.native.motion).toEqual([]);
  arrival.unmount();
});

test("a list that is not ready shows nothing for the first 100 ms after the screen opened, then its skeleton fades in", () => {
  env.native.motion.length = 0;
  const timers = fakeTimers();
  const arrival = mount(Arrival, {
    ...base,
    ready: false,
    drawn: false,
    openedAt: timers.now(),
    timers,
  });
  arrival.flush();
  expect(layers(arrival.tree)).toBe(1);
  timers.advance(99);
  arrival.flush();
  expect(layers(arrival.tree)).toBe(1);
  timers.advance(1);
  arrival.flush();
  expect(layers(arrival.tree)).toBe(2);
  expect(env.native.motion).toContain("timing 1 native");
  arrival.unmount();
});

test("a list ready before the skeleton is due arrives without one: a fade of the list alone, a frame after its rows are mounted", () => {
  env.native.motion.length = 0;
  const timers = fakeTimers();
  const props = {
    ...base,
    ready: false,
    drawn: false,
    openedAt: timers.now(),
    timers,
  };
  const arrival = mount(Arrival, props);
  arrival.flush();
  timers.advance(40);
  arrival.update({ ...props, ready: true, drawn: false });
  arrival.flush();
  // The data is in but the rows are not mounted yet: nothing starts.
  timers.advance(500);
  arrival.flush();
  expect(layers(arrival.tree)).toBe(1);
  expect(env.native.motion).toEqual([]);
  arrival.update({ ...props, ready: true, drawn: true });
  arrival.flush();
  timers.advance(16);
  arrival.flush();
  // No skeleton was shown: the list alone fades in, from 0 to 1.
  expect(env.native.motion).toEqual(["timing 1 native"]);
  expect(layers(arrival.tree)).toBe(1);
  arrival.unmount();
});

test("a shown skeleton leaves and the list arrives in one animation, started a frame after the rows are mounted", () => {
  env.native.motion.length = 0;
  const timers = fakeTimers();
  const props = {
    ...base,
    ready: false,
    drawn: false,
    openedAt: timers.now(),
    timers,
  };
  const arrival = mount(Arrival, props);
  arrival.flush();
  timers.advance(100);
  arrival.flush();
  env.native.motion.length = 0;
  arrival.update({ ...props, ready: true, drawn: true });
  arrival.flush();
  expect(env.native.motion).toEqual([]);
  timers.advance(16);
  arrival.flush();
  // One timing on the native driver carries the list's fade and the skeleton's leaving behind it: no second animation waits on a callback from the first, and the skeleton is whole until the list is half in (no empty frame).
  expect(env.native.motion).toEqual(["timing 1 native"]);
  expect(layers(arrival.tree)).toBe(1);
  arrival.unmount();
});

test("a screen that hands over after its wait is over shows the skeleton at once, as the opening frame's was", () => {
  env.native.motion.length = 0;
  const timers = fakeTimers();
  const opened = timers.now();
  timers.advance(150);
  const arrival = mount(Arrival, {
    ...base,
    ready: false,
    drawn: false,
    openedAt: opened,
    timers,
  });
  arrival.flush();
  expect(layers(arrival.tree)).toBe(2);
  // The fade carries on from where the opening's got (50 ms of its 200), not from nothing.
  expect(env.native.motion).toEqual(["timing 1 native"]);
  arrival.unmount();
});
