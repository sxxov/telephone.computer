import { expect, test } from "bun:test";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";

// A chat 2,000 points tall in a 700-point list; the keyboard takes 300.
const content = 2_000;
const open = 700;
const typing = 400;

/** An anchored list as FlashList reports it, and where the anchor scrolled it. */
function list(height = open, contentHeight = content) {
  const scrolled: { offset: number; animated: boolean }[] = [];
  const anchor = bottomAnchor();
  anchor.attach({
    scrollToOffset: (params: r<{ offset: number; animated: boolean }>) => {
      scrolled.push({ ...params });
    },
  });
  const layout = (next: number) =>
    anchor.onLayout({ nativeEvent: { layout: { height: next } } });
  const scroll = (offset: number) =>
    anchor.onScroll({
      nativeEvent: {
        contentOffset: { y: offset },
        contentSize: { height: contentHeight },
      },
    });
  layout(height);
  anchor.onContentSizeChange(390, contentHeight);
  return { anchor, scrolled, layout, scroll };
}

test("the keyboard opening keeps the newest message above the composer, as an inverted list does", () => {
  const { scrolled, layout, scroll } = list();
  // FlashList opens at the newest message; the first layout moves nothing.
  scroll(content - open);
  expect(scrolled).toEqual([]);

  layout(typing);
  expect(scrolled).toEqual([{ offset: content - typing, animated: false }]);
  // A suggestion strip appears before the scroll event arrives: it builds
  // on the first move.
  layout(typing - 40);
  expect(scrolled.at(-1)).toEqual({
    offset: content - typing + 40,
    animated: false,
  });
});

test("scrolled up, the row at the bottom edge stays above the composer", () => {
  const { scrolled, layout, scroll } = list();
  scroll(500);
  layout(typing);
  expect(scrolled).toEqual([{ offset: 800, animated: false }]);
  // At the top, the list still moves with the keyboard.
  const top = list();
  top.layout(typing);
  expect(top.scrolled).toEqual([{ offset: 300, animated: false }]);
});

test("the keyboard closing keeps the newest at the bottom and leaves a list scrolled up alone", () => {
  const atNewest = list(typing);
  atNewest.scroll(content - typing);
  atNewest.layout(open);
  expect(atNewest.scrolled).toEqual([
    { offset: content - open, animated: false },
  ]);

  const scrolledUp = list(typing);
  scrolledUp.scroll(800);
  scrolledUp.layout(open);
  expect(scrolledUp.scrolled).toEqual([]);
});

test("new content keeps a list at its end there, and moves a list scrolled up only to stay within it", () => {
  const { anchor, scrolled, scroll } = list();
  scroll(content - open);
  // A message or a send's record arrives below the newest row: it shows.
  anchor.onContentSizeChange(390, content + 80);
  expect(scrolled).toEqual([{ offset: content + 80 - open, animated: false }]);
  // Content shrinks under the offset: back to its end.
  anchor.onContentSizeChange(390, content - 100);
  expect(scrolled.at(-1)).toEqual({
    offset: content - open - 100,
    animated: false,
  });

  const up = list();
  up.scroll(500);
  up.anchor.onContentSizeChange(390, content + 80);
  expect(up.scrolled).toEqual([]);
});

test("a short chat that the keyboard makes scroll ends at its newest message", () => {
  // FlashList pads a short chat from the top to fill the list: 500 points of
  // rows below 200 of padding, at offset 0.
  const { anchor, scrolled, layout } = list(open, open);
  layout(typing);
  expect(scrolled).toEqual([{ offset: open - typing, animated: false }]);
  // The padding goes: 500 points of rows in a 400-point list end at 100.
  anchor.onContentSizeChange(390, 500);
  expect(scrolled.at(-1)).toEqual({ offset: 100, animated: false });
});

test("an anchor without its list does not scroll", () => {
  const { anchor, scrolled, layout, scroll } = list();
  scroll(content - open);
  anchor.attach(null);
  layout(typing);
  expect(scrolled).toEqual([]);
});
