import { expect, test } from "bun:test";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";

// Android's selection mode puts the reactions above the selected message, inside its row: a row selected at the top of
// the list grows upward and its reactions are above the list's edge. The anchor scrolls to the row (AD4-19).

/** An anchor over a 700-point list 2,000 points tall, scrolled to `y`, whose rows are measured as `layouts` says. */
function scrolledTo(
  y: number,
  layouts: ReadonlyMap<number, { y: number; height: number }>,
) {
  const anchor = bottomAnchor();
  const commands: number[] = [];
  anchor.attach({
    scrollToOffset: (params: r<{ offset: number; animated: boolean }>) => {
      commands.push(params.offset);
    },
    scrollToIndex: () => undefined,
    getNativeScrollRef: () => null,
    getLayout: (index: number) => layouts.get(index),
    getFirstItemOffset: () => 40,
  });
  anchor.onLayout({ nativeEvent: { layout: { height: 700 } } });
  anchor.onContentSizeChange(0, 2_000);
  anchor.onScroll({
    nativeEvent: {
      contentOffset: { y },
      contentSize: { height: 2_000 },
      layoutMeasurement: { height: 700 },
    },
  });
  return { anchor, commands };
}

test("a selected row whose top is above the list's top scrolls to it, so its reactions show with it", () => {
  const { anchor, commands } = scrolledTo(
    960,
    new Map([[3, { y: 880, height: 220 }]]),
  );
  anchor.reveal(3, 0);
  expect(commands).toEqual([920]);
});

test("a selected row that shows whole is not scrolled", () => {
  const { anchor, commands } = scrolledTo(
    960,
    new Map([[4, { y: 1_100, height: 100 }]]),
  );
  anchor.reveal(4, 8);
  expect(commands).toEqual([]);
});

test("the row's top is kept the gap below the list's top: a row nearer than that is scrolled too, and one exactly there is not (AD4-19)", () => {
  // The row's top is at 920 (40 + 880); the list shows from 925: 5 below the top, nearer than the gap of 8.
  const near = scrolledTo(925, new Map([[3, { y: 880, height: 220 }]]));
  near.anchor.reveal(3, 8);
  expect(near.commands).toEqual([912]);
  // From 912 the row is at the gap: it stays.
  const there = scrolledTo(912, new Map([[3, { y: 880, height: 220 }]]));
  there.anchor.reveal(3, 8);
  expect(there.commands).toEqual([]);
  // A row at the very start of the content cannot go above it.
  const first = scrolledTo(30, new Map([[0, { y: 0, height: 220 }]]));
  first.anchor.reveal(0, 100);
  expect(first.commands).toEqual([0]);
});

test("the list moving the row out of view after it was measured, to keep the message where it was, is answered by the next scroll event (AD4-19 after a reaction)", () => {
  const { anchor, commands } = scrolledTo(
    900,
    new Map([[3, { y: 880, height: 220 }]]),
  );
  anchor.reveal(3, 8);
  // The row's top (920 - 8) shows: nothing yet.
  expect(commands).toEqual([]);
  // The list scrolls by the row's growth, which takes its top above the list's top.
  anchor.onScroll({
    nativeEvent: {
      contentOffset: { y: 1_000 },
      contentSize: { height: 2_000 },
      layoutMeasurement: { height: 700 },
    },
  });
  expect(commands).toEqual([912]);
});

test("a row left alone for the commits and events it was watched for is not revealed by later ones", () => {
  const { anchor, commands } = scrolledTo(
    900,
    new Map([[3, { y: 880, height: 220 }]]),
  );
  anchor.reveal(3, 8);
  const scroll = (y: number) =>
    anchor.onScroll({
      nativeEvent: {
        contentOffset: { y },
        contentSize: { height: 2_000 },
        layoutMeasurement: { height: 700 },
      },
    });
  for (let seen = 0; seen < 10; seen++) {
    anchor.onCommit();
    scroll(900);
  }
  scroll(1_400);
  expect(commands).toEqual([]);
});

test("a list the reader drags is the reader's: the row is let go", () => {
  const { anchor, commands } = scrolledTo(
    900,
    new Map([[3, { y: 880, height: 220 }]]),
  );
  anchor.reveal(3, 8);
  anchor.letGo();
  anchor.onScroll({
    nativeEvent: {
      contentOffset: { y: 1_500 },
      contentSize: { height: 2_000 },
      layoutMeasurement: { height: 700 },
    },
  });
  expect(commands).toEqual([]);
});

test("a row measured a commit later is revealed on that commit", () => {
  const layouts = new Map<number, { y: number; height: number }>();
  const { anchor, commands } = scrolledTo(960, layouts);
  anchor.reveal(3, 0);
  expect(commands).toEqual([]);
  layouts.set(3, { y: 880, height: 220 });
  anchor.onCommit();
  expect(commands).toEqual([920]);
});
