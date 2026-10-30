import { expect, test } from "bun:test";
import { hasGroupWidth } from "../../../packages/client/messenger/src/features/conversation/group-width";

// The width a bubble is drawn at before an inline group arrives and after.

test("a message that heads a group has the group's width", () => {
  expect(hasGroupWidth({ mine: false }, true, true)).toBe(true);
});

test("an incoming message where a Space answers has the group's width before its group arrives, so the group adds height only", () => {
  expect(hasGroupWidth({ mine: false }, false, true)).toBe(true);
});

test("the user's own message and a chat with no Space keep the plain width", () => {
  expect(hasGroupWidth({ mine: true }, false, true)).toBe(false);
  expect(hasGroupWidth({ mine: false }, false, false)).toBe(false);
});
