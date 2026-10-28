import { expect, test } from "bun:test";
import { putBackTo } from "../../../packages/client/messenger/src/ui/domain/conversation/putBack";

// A list that opened at its end is held there while it opens (UL-71): when iOS takes the bar's inset off its offset in one
// event, the scroll view's own thread puts the offset back, in the frame the system moved it.

const held = { pinned: true, end: 318 };

test("a held list that falls from its end by the bar's inset in one event goes back to where it was", () => {
  // The bar's inset is 116 on this phone: the offset falls from the end (318) to 202.
  expect(putBackTo(held, 318, 202)).toBe(318);
});

test("a finger's move, a list not at its end, a list not held and a list with no end to be short of are left alone", () => {
  // A finger moves a list by a few points in one event.
  expect(putBackTo(held, 318, 306)).toBeNull();
  // The list was not at its end before the fall.
  expect(putBackTo(held, 200, 80)).toBeNull();
  // The hold has ended (the reader's first drag, a lift, the list settled).
  expect(putBackTo({ ...held, pinned: false }, 318, 202)).toBeNull();
  // The first event has nothing before it; a short chat has no end to be short of.
  expect(putBackTo(held, null, 202)).toBeNull();
  expect(putBackTo({ pinned: true, end: 0 }, 0, -116)).toBeNull();
  // The list rising (content grew below it, the keyboard) is not a fall.
  expect(putBackTo(held, 318, 340)).toBeNull();
});
