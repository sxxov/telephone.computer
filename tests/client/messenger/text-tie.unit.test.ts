import { expect, test } from "bun:test";
import {
  tieEnd,
  tieEndChars,
  tieLines,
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

test("a row's supporting text keeps the last words of each line together: three of a long line, two of a short one (AD0-66, AD3-3)", () => {
  expect(tieLines("21 of 5,000,000 messages this month")).toBe(
    `21 of 5,000,000 messages${TIED}this${TIED}month`,
  );
  expect(tieLines("Last active 12h ago")).toBe(`Last active 12h${TIED}ago`);
  expect(tieLines("1 of 100 seats used\nRenews Nov 3")).toBe(
    `1 of 100 seats${TIED}used\nRenews Nov${TIED}3`,
  );
  // Fewer than three words have nothing to tie.
  expect(tieLines("Owner")).toBe("Owner");
  expect(tieLines("Not synced")).toBe("Not synced");
});

test("a message ending in Chinese has its last three characters joined, so no character is alone on the last line", () => {
  const joiner = "\u2060";
  expect(tieEndChars("明天的会议几点开始?")).toBe(
    `明天的会议几点${["开", "始", "?"].join(joiner)}`,
  );
  // Without the mark the last three letters are joined.
  expect(tieEndChars("明天的会议几点开始")).toBe(
    `明天的会议几${["点", "开", "始"].join(joiner)}`,
  );
});

test("words that do not end in Chinese, or are too short to wrap, are left as they are", () => {
  expect(tieEndChars("See you at 8, and bring the cake")).toBe(
    "See you at 8, and bring the cake",
  );
  expect(tieEndChars("好的")).toBe("好的");
  expect(tieEndChars("")).toBe("");
});
