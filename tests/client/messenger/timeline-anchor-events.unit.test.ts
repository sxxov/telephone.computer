import { expect, test } from "bun:test";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";
import { ScrollViewModel } from "./scroll-view.support";

/** A small seeded generator (mulberry32): the same seed gives the same run. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const START_HEIGHT = 700;
const START_CONTENT = 2_000;
const MIN_HEIGHT = 200;
const MIN_CONTENT = 300;
const HEIGHT_RANGE = 300;
const CONTENT_RANGE = 200;
// Content grows more often than it shrinks, as a chat's does.
const CONTENT_BIAS = 0.4;
const VIEWPORT_SHARE = 0.3;
// The keyboard (and the composer's padding) lifts the list now and then.
const INSET_SHARE = 0.2;
const MAX_INSET = 400;
const MOST_DELIVERIES_BETWEEN_CHANGES = 4;

/**
 * One chat that starts at its newest message and then has a run of changes,
 * the list's height changing, the keyboard lifting its padding and messages
 * and records changing its content, while its events, the native view's
 * mounts and the anchor's commands reach each other in an order the seed
 * picks. Whatever the order, the list ends showing its end.
 */
function endsAtItsEnd(seed: number, changes: number): boolean {
  const random = generator(seed);
  const model = new ScrollViewModel(bottomAnchor(), {
    height: START_HEIGHT,
    content: START_CONTENT,
    y: START_CONTENT - START_HEIGHT,
  });
  let height = START_HEIGHT;
  let content = START_CONTENT;
  const pick = (count: number) => Math.floor(random() * count);
  for (let change = 0; change < changes; change++) {
    const kind = random();
    if (kind < INSET_SHARE) {
      model.lift(Math.round(random() * MAX_INSET));
    } else if (kind < INSET_SHARE + VIEWPORT_SHARE) {
      height = Math.max(
        MIN_HEIGHT,
        height + Math.round((random() - 0.5) * HEIGHT_RANGE),
      );
      model.resize(height);
    } else {
      content = Math.max(
        MIN_CONTENT,
        content + Math.round((random() - CONTENT_BIAS) * CONTENT_RANGE),
      );
      model.grow(content);
    }
    for (let n = pick(MOST_DELIVERIES_BETWEEN_CHANGES); n > 0; n--)
      model.step(pick);
  }
  model.settle();
  return model.atEnd();
}

test("a list at its end shows its end after any order of its layout, content and scroll events", () => {
  const failing: number[] = [];
  for (const changes of [3, 6, 12])
    for (let seed = 1; seed <= 400; seed++)
      if (!endsAtItsEnd(seed * 31 + changes, changes))
        failing.push(seed * 31 + changes);
  expect(failing).toEqual([]);
});
