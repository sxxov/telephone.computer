import { expect, test } from "bun:test";
import { markFresh } from "../../../packages/client/messenger/src/ui/domain/conversation/freshRows";

// Which rows of the inverted timeline enter from below (newest first).

const keys = (...names: readonly string[]) => names.map((key) => ({ key }));
const fresh = (seen: Map<string, boolean>) =>
  [...seen].filter(([, isNew]) => isNew).map(([key]) => key);

test("the rows of the first draw are not new", () => {
  const seen = new Map<string, boolean>();
  markFresh(seen, keys("3", "2", "1"), false);
  expect(fresh(seen)).toEqual([]);
});

test("a send or a message that stands before every row the list had is new, and only those in front", () => {
  const seen = new Map<string, boolean>();
  markFresh(seen, keys("3", "2", "1"), false);
  markFresh(seen, keys("5", "4", "3", "2", "1"), true);
  expect(fresh(seen)).toEqual(["5", "4"]);
});

test("an older page at the list's far end is not new", () => {
  const seen = new Map<string, boolean>();
  markFresh(seen, keys("3", "2"), false);
  markFresh(seen, keys("3", "2", "1", "0"), true);
  expect(fresh(seen)).toEqual([]);
});

test("a row that has entered is not new again when the list draws it once more", () => {
  const seen = new Map<string, boolean>();
  markFresh(seen, keys("2", "1"), false);
  markFresh(seen, keys("3", "2", "1"), true);
  seen.set("3", false);
  markFresh(seen, keys("3", "2", "1"), true);
  expect(fresh(seen)).toEqual([]);
});

test("a new row and an older page arriving together: only the row at the end is new", () => {
  const seen = new Map<string, boolean>();
  markFresh(seen, keys("3", "2"), false);
  markFresh(seen, keys("4", "3", "2", "1"), true);
  expect(fresh(seen)).toEqual(["4"]);
});
