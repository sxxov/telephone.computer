import { expect, test } from "bun:test";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";
import { ScrollViewModel } from "./scroll-view.support";

// A chat 2,000 points tall in a 700-point list; the keyboard takes 300.
const content = 2_000;
const open = 700;
const typing = 400;

/** A list as FlashList shows it, at its newest message unless `y` says otherwise. */
function list(options: { height?: number; content?: number; y?: number } = {}) {
  const height = options.height ?? open;
  const total = options.content ?? content;
  return new ScrollViewModel(bottomAnchor(), {
    height,
    content: total,
    y: options.y ?? Math.max(0, total - height),
  });
}

test("the keyboard opening keeps the newest message above the composer, as an inverted list does", () => {
  const model = list();
  // FlashList opens at the newest message; the first layout moves nothing.
  model.settle();
  expect(model.log).toEqual([]);

  model.resize(typing);
  model.settle();
  expect(model.view.y).toBe(content - typing);
  // A suggestion strip appears before the scroll event arrives: it builds
  // on the first move.
  model.resize(typing - 40);
  model.resize(typing - 80);
  model.settle();
  expect(model.view.y).toBe(content - typing + 80);
  expect(model.atEnd()).toBe(true);
});

test("scrolled up, the row at the bottom edge stays above the composer", () => {
  const model = list({ y: 500 });
  model.resize(typing);
  model.settle();
  expect(model.log).toEqual(["offset 800"]);
  expect(model.view.y).toBe(800);
  // At the top, the list still moves with the keyboard.
  const top = list({ y: 0 });
  top.resize(typing);
  top.settle();
  expect(top.view.y).toBe(300);
});

test("the keyboard closing keeps the newest at the bottom and leaves a list scrolled up alone", () => {
  const atNewest = list({ height: typing });
  atNewest.resize(open);
  atNewest.settle();
  expect(atNewest.view.y).toBe(content - open);

  const scrolledUp = list({ height: typing, y: 800 });
  scrolledUp.resize(open);
  scrolledUp.settle();
  expect(scrolledUp.log).toEqual([]);
  expect(scrolledUp.view.y).toBe(800);
});

test("new content keeps a list at its end there, and a list scrolled up where it is", () => {
  const model = list();
  // A message or a send's record arrives below the newest row: it shows.
  model.grow(content + 80);
  model.settle();
  expect(model.view.y).toBe(content + 80 - open);
  // The record goes: the list shows its end still.
  model.grow(content - 100);
  model.settle();
  expect(model.view.y).toBe(content - 100 - open);
  expect(model.atEnd()).toBe(true);

  const up = list({ y: 500 });
  up.grow(content + 80);
  up.settle();
  expect(up.log).toEqual([]);
  expect(up.view.y).toBe(500);
});

test("a list at its end scrolls to the end as the view finds it, not to a computed offset", () => {
  const model = list();
  model.grow(content + 80);
  model.settle();
  expect(model.log).toEqual(["end"]);
  // Content that changed again before the command ran does not leave the
  // list short of its end: the view works the end out when it runs.
  model.grow(content + 150);
  model.grow(content + 230);
  model.settle();
  expect(model.log).toEqual(["end", "end", "end"]);
  expect(model.atEnd()).toBe(true);
});

test("a short chat that the keyboard makes scroll ends at its newest message", () => {
  // FlashList pads a short chat from the top to fill the list: 500 points of
  // rows below 200 of padding, at offset 0.
  const model = list({ content: open });
  model.resize(typing);
  model.settle();
  expect(model.view.y).toBe(open - typing);
  // The padding goes: 500 points of rows in a 400-point list end at 100.
  model.grow(500);
  model.settle();
  expect(model.view.y).toBe(100);
});

test("a send keeps its record and then its echo in view above the composer", () => {
  // The keyboard is open. The composer's status line takes the list 24 points
  // as the send starts, the record shows below the newest row, and the echo
  // brings the message into the timeline as the record goes.
  const steps: readonly { resize?: number; grow?: number }[] = [
    { resize: typing - 24 },
    { grow: content + 70 },
    { grow: content + 62 },
  ];
  for (const together of [false, true]) {
    const model = list({ height: typing, y: content - typing });
    for (const step of steps) {
      if (step.resize !== undefined) model.resize(step.resize);
      if (step.grow !== undefined) model.grow(step.grow);
      if (!together) {
        model.settle();
        expect(model.atEnd()).toBe(true);
      }
    }
    model.settle();
    expect(model.atEnd()).toBe(true);
    expect(model.view.y).toBe(content + 62 - (typing - 24));
  }
});

test("a scroll event from before the viewport shrank does not take the list off its end", () => {
  const model = list();
  const before = { ...model.view };
  model.resize(typing);
  model.settle();
  // The event was sent at the old height; it reaches the anchor after the
  // layout of the new one. It was at the end of what it saw.
  model.late(before);
  model.settle();
  model.grow(content + 70);
  model.settle();
  expect(model.atEnd()).toBe(true);
  expect(model.view.y).toBe(content + 70 - typing);
});

test("a reader scrolling away from the end is not pulled back", () => {
  const model = list();
  model.drag(1_000);
  model.settle();
  model.grow(content + 80);
  model.resize(typing);
  model.settle();
  // The bottom edge stays on the row it showed; nothing scrolls to the end.
  expect(model.log).toEqual(["offset 1300"]);
  expect(model.atEnd()).toBe(false);
  // Back at the end, the list follows again.
  model.drag(content + 80 - typing);
  model.settle();
  model.grow(content + 160);
  model.settle();
  expect(model.atEnd()).toBe(true);
});

test("an anchor without its list does not scroll", () => {
  const anchor = bottomAnchor();
  const model = new ScrollViewModel(anchor, {
    height: open,
    content,
    y: content - open,
  });
  anchor.attach(null);
  model.resize(typing);
  model.settle();
  expect(model.log).toEqual([]);
});
