import { expect, test } from "bun:test";
import { groupLayout } from "../../../packages/client/messenger/src/features/conversation/group-width";

// How a bubble is sized beside its inline group: decided at first paint, never changed by a group that arrives.

test("a message that is a replyable target at first paint takes the group's width, its words wrapping to all of it", () => {
  expect(groupLayout(true, true)).toEqual({ wide: true, fit: false });
});

test("a message with no group hugs its words", () => {
  expect(groupLayout(false, false)).toEqual({ wide: false, fit: false });
});

test("a group that arrives late fits the bubble it came to; the bubble keeps the width it had", () => {
  expect(groupLayout(false, true)).toEqual({ wide: false, fit: true });
});

test("the width a bubble had at first paint stays if its group goes", () => {
  expect(groupLayout(true, false)).toEqual({ wide: true, fit: false });
});
