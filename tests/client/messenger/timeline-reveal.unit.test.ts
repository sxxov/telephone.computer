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
  anchor.reveal(3);
  expect(commands).toEqual([920]);
});

test("a selected row that shows whole is not scrolled", () => {
  const { anchor, commands } = scrolledTo(
    960,
    new Map([[4, { y: 1_100, height: 100 }]]),
  );
  anchor.reveal(4);
  expect(commands).toEqual([]);
});

test("a row measured a commit later is revealed on that commit", () => {
  const layouts = new Map<number, { y: number; height: number }>();
  const { anchor, commands } = scrolledTo(960, layouts);
  anchor.reveal(3);
  expect(commands).toEqual([]);
  layouts.set(3, { y: 880, height: 220 });
  anchor.onCommit();
  expect(commands).toEqual([920]);
});
