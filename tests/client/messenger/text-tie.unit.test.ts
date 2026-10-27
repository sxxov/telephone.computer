import { expect, test } from "bun:test";
import {
  tieEnd,
  tieWords,
} from "../../../packages/client/messenger/src/lib/tie";

const TIED = " ";

test("a link's words are tied with no-break spaces, so it never breaks across two lines", () => {
  expect(tieWords("Terms of Service")).toBe(`Terms${TIED}of${TIED}Service`);
  expect(tieWords("Privacy")).toBe("Privacy");
  expect(tieWords("")).toBe("");
});

test("a text's last two words are tied, so a wrapped line never ends on one word alone", () => {
  expect(tieEnd("Only memories are kept, never your messages")).toBe(
    `Only memories are kept, never your${TIED}messages`,
  );
  // One word, or none, has nothing to tie to.
  expect(tieEnd("Done")).toBe("Done");
  expect(tieEnd("")).toBe("");
  // Only the last pair is tied: the line may still break everywhere else.
  expect(tieEnd("a b c").split(" ")).toEqual(["a", `b${TIED}c`]);
});
