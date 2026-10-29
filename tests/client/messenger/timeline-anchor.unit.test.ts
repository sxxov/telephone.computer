import { expect, test } from "bun:test";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";
import { ScrollViewModel } from "./scroll-view.support";

// A chat 2,000 points tall in a 700-point list. The keyboard no longer shrinks
// the list: it pads its bottom (the inset) and moves its offset, and the home
// indicator's room on iOS is an inset too.
const content = 2_000;
const height = 700;
const home = 34;
const keyboard = 300;

/** A list as FlashList shows it, at its newest message unless `y` says otherwise. */
function list(
  options: {
    height?: number;
    content?: number;
    y?: number;
    padding?: number;
    automatic?: number;
    events?: "ios" | "android";
  } = {},
) {
  const shown = options.height ?? height;
  const total = options.content ?? content;
  const padding = options.padding ?? 0;
  const automatic = options.automatic ?? 0;
  return new ScrollViewModel(bottomAnchor(), {
    height: shown,
    content: total,
    padding,
    automatic,
    ...(options.events === undefined ? {} : { events: options.events }),
    y: options.y ?? Math.max(0, total + padding + automatic - shown),
  });
}

test("new content keeps a list at its end there, and a list scrolled up where it is", () => {
  const model = list();
  // FlashList opens at the newest message; the first layout moves nothing.
  model.settle();
  expect(model.log).toEqual([]);
  // A message or a send's record arrives below the newest row: it shows.
  model.grow(content + 80);
  model.settle();
  expect(model.view.y).toBe(content + 80 - height);
  // The record goes: the list shows its end still.
  model.grow(content - 100);
  model.settle();
  expect(model.view.y).toBe(content - 100 - height);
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

test("the bottom inset is not content: a list short of its end by less than the inset is not at its end", () => {
  // With the home indicator's room below the content the view scrolls 34
  // points past it. Scrolled up by 14 of those, the list is not at its end,
  // though its offset plus its height is past the content's.
  const up = list({ automatic: home, y: content + home - height - 14 });
  up.grow(content + 80);
  up.settle();
  expect(up.log).toEqual([]);
  expect(up.view.y).toBe(content + home - height - 14);
  // At the end, counting the inset, the list follows.
  const end = list({ automatic: home });
  end.grow(content + 80);
  end.settle();
  expect(end.log).toEqual(["end"]);
  expect(end.atEnd()).toBe(true);
});

test("the keyboard lifting the list leaves it where it was: at its end it stays there and follows new messages", () => {
  const model = list({ automatic: home });
  // The keyboard's padding comes with the offset moved by as much.
  model.lift(keyboard);
  model.settle();
  expect(model.log).toEqual([]);
  expect(model.atEnd()).toBe(true);
  model.grow(content + 80);
  model.settle();
  expect(model.atEnd()).toBe(true);
  // The keyboard goes: still at the end.
  model.lift(0);
  model.settle();
  expect(model.atEnd()).toBe(true);
  model.grow(content + 160);
  model.settle();
  expect(model.atEnd()).toBe(true);

  // Scrolled up, the list keeps the rows it showed and is not pulled to its end.
  const up = list({ automatic: home, y: 500 });
  up.lift(keyboard);
  up.settle();
  expect(up.view.y).toBe(800);
  up.grow(content + 80);
  up.settle();
  expect(up.log).toEqual([]);
  expect(up.atEnd()).toBe(false);
});

test("the padding reaching the anchor before the view's scroll event does not lose the list's end", () => {
  const model = list({ automatic: home });
  // The view moves, and its scroll event is still on its way when a message arrives.
  model.lift(keyboard);
  model.grow(content + 80);
  model.settle();
  expect(model.atEnd()).toBe(true);
});

test("a message arriving as the keyboard comes is followed, though the offset moved before the list did", () => {
  for (const events of ["ios", "android"] as const) {
    const model = list({ automatic: home, events });
    // The message's follow is on its way when the keyboard moves the offset
    // from where the list was, which leaves it short of the new end for a
    // moment; the scroll events of that moment are not the reader leaving.
    model.grow(content + 80);
    model.lift(keyboard);
    model.settle();
    model.grow(content + 140);
    model.settle();
    expect(model.atEnd(), events).toBe(true);
  }
});

test("Android's scroll events carry no padding: the padding the anchor was told stands", () => {
  const model = list({ automatic: 0, events: "android" });
  model.lift(keyboard);
  model.settle();
  expect(model.log).toEqual([]);
  model.grow(content + 80);
  model.settle();
  expect(model.atEnd()).toBe(true);
  expect(model.log).toEqual(["end"]);
});

test("a scroll event from before the keyboard came does not take the list off its end", () => {
  const model = list({ automatic: home });
  const before = { ...model.view };
  model.lift(keyboard);
  model.settle();
  // The event was sent before the lift; its offset was the end of what it saw.
  model.late(before);
  model.lift(keyboard + 40);
  model.settle();
  model.grow(content + 70);
  model.settle();
  expect(model.atEnd()).toBe(true);
});

test("a short chat that grows past the list scrolls to its end", () => {
  // FlashList pads a short chat from the top to fill the list, at offset 0.
  const model = list({ content: height, y: 0 });
  model.grow(900);
  model.settle();
  expect(model.view.y).toBe(200);
  expect(model.atEnd()).toBe(true);
});

test("a send keeps its record and then its echo in view above the composer", () => {
  // The keyboard is open. The composer's status line grows the list's padding
  // as the send starts, the record shows below the newest row, and the echo
  // brings the message into the timeline as the record goes.
  const steps: readonly number[] = [content + 24, content + 94, content + 86];
  for (const together of [false, true]) {
    const model = list({ automatic: home, padding: keyboard });
    for (const step of steps) {
      model.grow(step);
      if (!together) {
        model.settle();
        expect(model.atEnd()).toBe(true);
      }
    }
    model.settle();
    expect(model.atEnd()).toBe(true);
    expect(model.view.y).toBe(content + 86 + home + keyboard - height);
  }
});

test("a send's growth is handed to the glide in place of an instant scroll, so no row moves in one frame", () => {
  const glided: number[] = [];
  const anchor = bottomAnchor();
  anchor.glideWith((by: number) => glided.push(by));
  const model = new ScrollViewModel(anchor, {
    height,
    content,
    y: content - height,
  });
  // The send: the new row is laid out in two events (its estimate, then its measure); both go to the glide, none to the view.
  anchor.arm();
  model.grow(content + 60);
  model.settle();
  model.grow(content + 78);
  model.settle();
  expect(glided).toEqual([60, 18]);
  expect(model.log).toEqual([]);
  // Growth within the send's window keeps going to the glide: the rows are measured over several events.
  model.grow(content + 140);
  model.settle();
  expect(glided).toEqual([60, 18, 62]);
  expect(model.log).toEqual([]);
});

test("the instant follow after a send does not cut a glide short, and a list with no glide still follows at once", () => {
  const glided: number[] = [];
  const anchor = bottomAnchor();
  anchor.glideWith((by: number) => glided.push(by));
  const model = new ScrollViewModel(anchor, {
    height,
    content,
    y: content - height,
  });
  anchor.arm();
  model.grow(content + 60);
  model.settle();
  anchor.followEnd();
  expect(model.log).toEqual([]);
  // No glide registered (a screen that has none): the send is followed at once.
  const plain = bottomAnchor();
  const other = new ScrollViewModel(plain, {
    height,
    content,
    y: content - height,
  });
  plain.arm();
  other.grow(content + 60);
  other.settle();
  expect(other.log).toEqual(["end"]);
});

test("a send whose composer collapses in the same frame glides the whole way to the new end, in no single frame (the send's rows never jump)", () => {
  const glided: number[] = [];
  const anchor = bottomAnchor();
  anchor.glideWith((by: number) => glided.push(by));
  const model = new ScrollViewModel(anchor, {
    height,
    content,
    y: content - height,
  });
  anchor.arm();
  // The composer drops from two lines to one: the list gets taller by 22; the new row (86 tall) comes in the same moment.
  model.resize(height + 22);
  model.settle();
  model.grow(content + 86);
  model.settle();
  // Neither the taller list nor the new row is scrolled to at once: both go to the glide, which sums to the way to the new end.
  expect(model.log).toEqual([]);
  expect(glided.reduce((total, by) => total + by, 0)).toBe(86 - 22);
  // A change with no send armed in a list that follows its end is still an instant scroll to the end.
  const plain = new ScrollViewModel(bottomAnchor(), {
    height,
    content,
    y: content - height,
  });
  plain.grow(content + 86);
  plain.settle();
  expect(plain.log).toEqual(["end"]);
});

test("a reader scrolling away from the end is not pulled back", () => {
  const model = list({ automatic: home });
  model.drag(1_000);
  model.settle();
  model.grow(content + 80);
  model.settle();
  expect(model.log).toEqual([]);
  expect(model.atEnd()).toBe(false);
  // Back at the end, the list follows again.
  model.drag(content + 80 + home - height);
  model.settle();
  model.grow(content + 160);
  model.settle();
  expect(model.atEnd()).toBe(true);
});

test("a list scrolled up keeps its offset when its height changes, unless that would show past its end", () => {
  const model = list({ y: 800 });
  model.resize(height - 100);
  model.settle();
  expect(model.view.y).toBe(800);
  model.resize(height + 600);
  model.settle();
  expect(model.view.y).toBe(content - (height + 600));
});

test("an anchor without its list does not scroll", () => {
  const anchor = bottomAnchor();
  const model = new ScrollViewModel(anchor, {
    height,
    content,
    y: content - height,
  });
  anchor.attach(null);
  model.grow(content + 80);
  model.settle();
  expect(model.log).toEqual([]);
});

test("a list that opened at its end and was moved off it by the system, not the reader, goes back to its end", () => {
  // iOS keeps the offset plus the bar's inset when the inset reaches a scroll view that scrolled to its end before it was
  // in a window: the list rests the bar's height short (116 points here) with nothing changed (UL-71, OWN-6).
  const model = list();
  model.settle();
  expect(model.atEnd()).toBe(true);
  model.system(content - height - 116);
  model.settle();
  expect(model.log).toEqual(["end"]);
  expect(model.atEnd()).toBe(true);
  // The command landed and the events of the move reached the anchor late: nothing asks for the end twice.
  model.system(content - height - 116);
  model.settle();
  expect(model.atEnd()).toBe(true);
});

test("a list the reader has scrolled (a drag began), or one that settled, is not put back by the system's moves", () => {
  const dragged = list();
  dragged.settle();
  dragged.drag(content - height - 300);
  dragged.settle();
  expect(dragged.log).toEqual([]);
  expect(dragged.view.y).toBe(content - height - 300);

  const settled = new ScrollViewModel(bottomAnchor(), {
    height,
    content,
    y: content - height,
  });
  settled.settle();
  // The list has settled (`unpin`, the timeline's own after its first moments): a move off the end is the reader's.
  settled.unpinned();
  settled.system(content - height - 116);
  settled.settle();
  expect(settled.log).toEqual([]);
  expect(settled.view.y).toBe(content - height - 116);
});
