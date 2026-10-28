import { expect, test } from "bun:test";
import { stripLook } from "../../../packages/client/messenger/src/ui/domain/conversation/dockRoom";

test("the strip's look is a function of the room alone", () => {
  expect(stripLook(0, 84, false)).toEqual({ opacity: 0, top: 84 });
  expect(stripLook(42, 84, false)).toEqual({ opacity: 0.5, top: 42 });
  expect(stripLook(84, 84, false)).toEqual({ opacity: 1, top: 0 });
  // A room past the strip's (the sheet's) leaves it whole and in its place.
  expect(stripLook(334, 84, false)).toEqual({ opacity: 1, top: 0 });
  // Reduce Motion: it fades in its place.
  expect(stripLook(42, 84, true)).toEqual({ opacity: 0.5, top: 0 });
  // No strip room yet: nothing is drawn.
  expect(stripLook(0, 0, false)).toEqual({ opacity: 0, top: 0 });
});
