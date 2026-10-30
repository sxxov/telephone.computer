import { expect, test } from "bun:test";
import { endAnchor } from "../../../packages/client/messenger/src/features/conversation/end-anchor";

// The anchor of the inverted timeline list: offset 0 is the newest message, index 0 the newest row.

type Scroll = readonly [string, ...unknown[]];

function listed(
  held?: r<{
    has(): boolean;
    hold(bottom: number): void;
    release(now: boolean): void;
  }>,
) {
  const calls: Scroll[] = [];
  const list = {
    scrollToOffset: (options: r<{ offset: number; animated: boolean }>) =>
      calls.push(["offset", options.offset, options.animated]),
    scrollToIndex: (
      options: r<{
        index: number;
        animated: boolean;
        viewPosition?: number;
        viewOffset?: number;
      }>,
    ) =>
      calls.push([
        "index",
        options.index,
        options.viewOffset,
        options.viewPosition,
        options.animated,
      ]),
  };
  const anchor = endAnchor(held);
  anchor.attach(list);
  const at = (y: number) =>
    anchor.onScroll({ nativeEvent: { contentOffset: { y } } });
  return { anchor, calls, at };
}

test("a send shows the list's end, which an inverted list has at offset 0", () => {
  const { anchor, calls } = listed();
  anchor.followEnd();
  expect(calls).toEqual([["offset", 0, true]]);
});

test("the sheet's hold brings the row's bottom edge over the list's bottom edge by the room the sheet leaves, and the first hold remembers where the list was", () => {
  const { anchor, calls, at } = listed();
  at(120);
  anchor.lift({ index: 4, above: 300 });
  // A later hold (another message) keeps the first one's place to return to.
  at(900);
  anchor.lift({ index: 7, above: 300 });
  expect(calls).toEqual([
    ["index", 4, 300, undefined, true],
    ["index", 7, 300, undefined, true],
  ]);
  anchor.release();
  expect(calls.at(-1)).toEqual(["offset", 120, true]);
});

test("the sheet going returns the list to where it was before the hold, once; a reader's drag lets the row go and the list goes back nowhere", () => {
  const { anchor, calls, at } = listed();
  at(0);
  anchor.lift({ index: 2, above: 200 });
  anchor.release();
  anchor.release();
  expect(calls.filter((call) => call[0] === "offset")).toEqual([
    ["offset", 0, true],
  ]);
  calls.length = 0;
  anchor.lift({ index: 2, above: 200 });
  anchor.letGo();
  anchor.release();
  expect(calls.filter((call) => call[0] === "offset")).toEqual([]);
});

test("a row that grew above its message is brought a gap below the list's top, the far edge of an inverted list", () => {
  const { anchor, calls } = listed();
  anchor.reveal(3, 8);
  expect(calls).toEqual([["index", 3, -8, 1, true]]);
});

test("nothing moves before the list is attached or after it is let go, and a send arms nothing: the list grows away from its end", () => {
  const anchor = endAnchor();
  expect(() => {
    anchor.followEnd();
    anchor.lift({ index: 1, above: 10 });
    anchor.release();
    anchor.reveal(1, 0);
    anchor.arm();
    anchor.unpin();
  }).not.toThrow();
});

test("the menu's lifted message is given the same place as the held row, and let go with it (W4-SHEET-3)", () => {
  const seen: string[] = [];
  const { anchor } = listed({
    has: () => true,
    hold: (bottom: number) => seen.push(`hold ${bottom}`),
    release: (now: boolean) => seen.push(now ? "release now" : "release"),
  });
  anchor.lift({ index: 0, above: 580 });
  anchor.lift({ index: 0, above: 620 });
  expect(anchor.copying()).toBe(true);
  anchor.release();
  expect(seen).toEqual(["hold 580", "hold 620", "release"]);
  // Without a menu's copy the row is not hidden.
  expect(listed().anchor.copying()).toBe(false);
});
