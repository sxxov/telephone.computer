import { expect, test } from "bun:test";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";
import { timelineRows } from "../../../packages/client/messenger/src/features/conversation/bubbles";
import { sheetLift } from "../../../packages/client/messenger/src/features/conversation/lift";
import {
  bubbleFixture,
  bubbleSurface,
  call,
  draw,
  env,
  loadSource,
  nodes,
  styleOf,
  text,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { createElement, mount } from "./ui.support";
import { message } from "./read-model.support";
import { onAndroid, onIos } from "./native-conversation.support";
import { media } from "./media-native.support";

// The reply sheet's message floats over the sheet (DR-17, `fc25ec21`): the
// sheet holds no copy of it; the timeline scrolls the message itself to sit
// just above the sheet's top edge, lifted, hides the rows the sheet covers,
// and goes back to where it was when the sheet goes. A drag of the timeline
// hands it back to the reader.

const Timeline = await loadSource(
  "features/conversation/components/Timeline.tsx",
  "Timeline",
);
const Bubble = await loadSource(
  "features/conversation/components/Bubble.tsx",
  "Bubble",
);

const NOW = Date.parse(message(5).sentAt);
const events: readonly TimelineEvent[] = [1, 2, 3, 4].map((n) => message(n));
const rows = timelineRows(events, "account", NOW, null);
const indexOf = (messageId: string) =>
  rows.findIndex(
    (row) => row.kind === "message" && row.event.messageId === messageId,
  );
const targetOf = (event: r<TimelineEvent>) => ({
  targetKey: `key-${event.messageId}`,
  messageId: event.messageId,
  sentAt: event.sentAt,
  sequence: event.sequence,
});
const second = targetOf(events[1]!);

test("the timeline holds the sheet's message once the sheet has laid out, and not while it is down or for a message not loaded", () => {
  const up = { target: second, expanded: true, ask: false };
  expect(sheetLift(rows, up, second.targetKey, 320)).toEqual({
    key: second.targetKey,
    index: indexOf(second.messageId),
    above: 320,
  });
  // Not laid out yet (`above` would not hold the sheet), or laid out for another message.
  expect(sheetLift(rows, up, null, 320)).toBeNull();
  expect(sheetLift(rows, up, "key-other", 320)).toBeNull();
  // Down: the strip, or no reply.
  expect(
    sheetLift(rows, { ...up, expanded: false }, second.targetKey, 320),
  ).toBeNull();
  expect(
    sheetLift(rows, { target: null, expanded: false, ask: false }, null, 320),
  ).toBeNull();
  // A message older than the loaded rows.
  const old = { ...second, targetKey: "key-old", messageId: "gone" };
  expect(sheetLift(rows, { ...up, target: old }, "key-old", 320)).toBeNull();
});

/**
 * An anchor on a list 700 tall over 2,000 of content that records what it is
 * told to do. Its rows are 100 apart and 80 tall below a 50 point header, as
 * FlashList has measured them; a test changes a row as FlashList would
 * measure it again.
 */
function heldList(start = { offset: 1_300, content: 2_000 }) {
  const anchor = bottomAnchor();
  const log: string[] = [];
  const rows = new Map<number, { y: number; height: number }>();
  for (let index = 0; index < 20; index += 1)
    rows.set(index, { y: index * 100, height: 80 });
  anchor.attach({
    scrollToOffset: (params) =>
      log.push(`offset ${params.offset}${params.animated ? " animated" : ""}`),
    scrollToIndex: (params) =>
      log.push(
        `index ${params.index} at ${params.viewOffset} from the bottom${params.animated ? " animated" : ""} (position ${params.viewPosition})`,
      ),
    getNativeScrollRef: () => ({
      scrollToEnd: (params) =>
        log.push(`end${params.animated ? " animated" : ""}`),
    }),
    getLayout: (index) => rows.get(index),
    getFirstItemOffset: () => 50,
  });
  const at = (y: number, content = start.content) =>
    anchor.onScroll({
      nativeEvent: {
        contentOffset: { y },
        contentInset: { bottom: 0 },
        contentSize: { height: content },
        layoutMeasurement: { height: 700 },
      },
    });
  anchor.onLayout({ nativeEvent: { layout: { height: 700 } } });
  anchor.onContentSizeChange(0, start.content);
  at(start.offset);
  return { anchor, log, at, rows };
}

test("held, the message's bottom sits the floating area's height (and the keyboard's padding) above the list's bottom, scrolled to with an animation", () => {
  const { anchor, log } = heldList();
  // Row 7 ends at 50 + 700 + 80 = 830; its bottom 320 over the list's bottom edge: 830 - (700 - 320).
  anchor.lift({ index: 7, above: 320 });
  expect(log).toEqual(["offset 450 animated"]);
  // The keyboard comes up under the Ask field: the row rises with it, at once.
  anchor.setPadding(280);
  expect(log.at(-1)).toBe("offset 730");
  // The sheet's height changes with the keyboard up.
  anchor.lift({ index: 7, above: 300 });
  expect(log.at(-1)).toBe("offset 710");
  // The keyboard goes: back to the edge with no padding.
  anchor.setPadding(0);
  expect(log.at(-1)).toBe("offset 430");
});

test("a held row FlashList measures again after the hold (its inline suggestions gone as the sheet opens) goes back on the sheet's edge at the next commit", () => {
  const { anchor, log, rows } = heldList();
  rows.set(7, { y: 700, height: 256 });
  anchor.lift({ index: 7, above: 320 });
  expect(log).toEqual(["offset 626 animated"]);
  // The commit the hold ran in has not measured the row yet: nothing moves.
  anchor.onCommit();
  expect(log).toHaveLength(1);
  // The next one has it 176 shorter.
  rows.set(7, { y: 700, height: 80 });
  anchor.onCommit();
  expect(log.at(-1)).toBe("offset 450 animated");
  // The row where the list put it: later commits move nothing.
  anchor.onCommit();
  anchor.onCommit();
  expect(log).toHaveLength(2);
});

test("FlashList scrolling a held list to its end as the content shrinks puts the row back on the edge; the hold's own scroll passing by does not", () => {
  const { anchor, log, at } = heldList({ offset: 300, content: 2_000 });
  anchor.lift({ index: 7, above: 320 });
  // The animated scroll from 300 to 450 passes through.
  at(380);
  at(450);
  expect(log).toEqual(["offset 450 animated"]);
  // FlashList's own scroll to its end (the content shrank as the sheet opened).
  at(1_300);
  expect(log.at(-1)).toBe("offset 450");
  at(450);
  expect(log).toHaveLength(2);
});

test("on Android the sheet's height reaches the content after the hold: the row goes on the edge as the content grows, and back there when FlashList returns the list to the offset it knew", () => {
  // The newest row, with the list at its end: its place (2,030 - 380) is past the content's end (1,300).
  const { anchor, log, at } = heldList();
  anchor.lift({ index: 19, above: 320 });
  expect(log).toEqual(["offset 1300 animated"]);
  // FlashList follows the content as it grows by the sheet's height, before the size change reaches the anchor.
  at(1_700, 2_400);
  expect(log).toHaveLength(1);
  anchor.onContentSizeChange(0, 2_400);
  expect(log.at(-1)).toBe("offset 1650");
  at(1_650, 2_400);
  // FlashList sets the list back to the offset it last knew.
  at(1_300, 2_400);
  expect(log.at(-1)).toBe("offset 1650");
  at(1_650, 2_400);
  expect(log).toHaveLength(3);

  // The jump's events and the return's arrive as one: the list is back where it started, off the jump's way.
  const once = heldList();
  once.anchor.lift({ index: 19, above: 320 });
  once.anchor.onContentSizeChange(0, 2_400);
  once.at(1_300, 2_400);
  expect(once.log).toEqual([
    "offset 1300 animated",
    "offset 1650",
    "offset 1650",
  ]);
});

test("only a scroll counts against the corrections: a list already where the row wants it takes the place without one", () => {
  const { anchor, log, rows, at } = heldList();
  anchor.lift({ index: 7, above: 320 });
  at(450);
  // The row grows a little on each draw, and the list is there before the commit.
  for (let draw = 1; draw <= 5; draw += 1) {
    rows.set(7, { y: 700, height: 80 + draw * 10 });
    at(450 + draw * 10);
    anchor.onCommit();
  }
  expect(log).toEqual(["offset 450 animated"]);
  // A real move still has every correction left.
  rows.set(7, { y: 700, height: 200 });
  anchor.onCommit();
  expect(log.at(-1)).toBe("offset 570 animated");
});

test("commits put a held row back a few times at most, so a row that measures differently on every draw cannot scroll the list for ever", () => {
  const { anchor, log, rows } = heldList();
  anchor.lift({ index: 7, above: 320 });
  for (let draw = 1; draw <= 10; draw += 1) {
    rows.set(7, { y: 700, height: 80 + draw * 10 });
    anchor.onCommit();
  }
  expect(log).toHaveLength(1 + 3);
  // A new hold (a change of content) may put it back again.
  anchor.onContentSizeChange(0, 2_100);
  expect(log).toHaveLength(5);
});

test("a message near the top of a short chat stays where it is: the hold never pulls blank space down above the chat's start", () => {
  // iOS shows a short chat's start below the bar: its offset is above the content's top.
  const { anchor, log } = heldList({ offset: -116, content: 600 });
  anchor.lift({ index: 1, above: 320 });
  expect(log).toEqual(["offset -116 animated"]);
  // A long chat scrolled near its top stops at the content's top.
  const long = heldList({ offset: 40, content: 2_000 });
  long.anchor.lift({ index: 0, above: 320 });
  expect(long.log).toEqual(["offset 0 animated"]);
});

test("a row FlashList has no layout for is scrolled to by its index, the floating area's height and the padding above the list's bottom", () => {
  const { anchor, log, rows } = heldList();
  rows.delete(7);
  anchor.lift({ index: 7, above: 320 });
  expect(log).toEqual(["index 7 at 320 from the bottom animated (position 1)"]);
  anchor.onCommit();
  expect(log).toHaveLength(1);
});

test("while it holds a row, the list puts the row back when its content or height changes, instead of following the newest rows", () => {
  const { anchor, log } = heldList();
  anchor.lift({ index: 7, above: 320 });
  log.length = 0;
  // The sheet's padding grows the content; a message arrives; the list's height changes.
  anchor.onContentSizeChange(0, 2_300);
  anchor.onContentSizeChange(0, 2_380);
  anchor.onLayout({ nativeEvent: { layout: { height: 650 } } });
  expect(log).toEqual(["offset 450", "offset 450", "offset 500"]);
  // The same numbers again move nothing.
  anchor.onContentSizeChange(0, 2_380);
  expect(log).toHaveLength(3);
});

test("when the sheet goes the list goes back: to its end if it showed it, else to where the reader was", () => {
  const atEnd = heldList();
  atEnd.anchor.lift({ index: 7, above: 320 });
  atEnd.anchor.release();
  expect(atEnd.log.at(-1)).toBe("end animated");
  // Released once, it does nothing more.
  atEnd.anchor.release();
  expect(atEnd.log.at(-1)).toBe("end animated");

  const up = heldList({ offset: 400, content: 2_000 });
  up.anchor.lift({ index: 2, above: 320 });
  up.anchor.release();
  expect(up.log.at(-1)).toBe("offset 400 animated");
});

test("going back to its end, the list keeps to it as the reply's strip and the filled composer grow the content under it (R3-23)", () => {
  const { anchor, log, at } = heldList();
  anchor.lift({ index: 7, above: 320 });
  at(450);
  anchor.release();
  expect(log.at(-1)).toBe("end animated");
  // The glide reports positions short of the end on its way: still at the end.
  at(1_000);
  // The sheet gives way to the strip and the filled composer: the content grows, and the list follows.
  anchor.onContentSizeChange(0, 2_120);
  expect(log.at(-1)).toBe("end");
  // A list that was scrolled up goes back there and stays when the content grows.
  const up = heldList({ offset: 400, content: 2_000 });
  up.anchor.lift({ index: 2, above: 320 });
  up.anchor.release();
  up.at(420);
  up.log.length = 0;
  up.anchor.onContentSizeChange(0, 2_120);
  expect(up.log).toEqual([]);
});

test("a drag hands the list back to the reader: the row is let go, and the sheet going moves nothing", () => {
  const { anchor, log } = heldList({ offset: 400, content: 2_000 });
  anchor.lift({ index: 2, above: 320 });
  anchor.letGo();
  log.length = 0;
  anchor.release();
  expect(log).toEqual([]);
  // Let go, the list follows its content as before: a list scrolled up stays.
  anchor.onContentSizeChange(0, 2_100);
  expect(log).toEqual([]);
});

/** The timeline with a recording anchor. */
function timeline(
  lift: r<{ key: string; index: number; above: number }> | null,
) {
  const told: string[] = [];
  const real = bottomAnchor();
  const anchor = {
    ...real,
    lift: (at: r<{ index: number; above: number }>) =>
      told.push(`lift ${at.index} ${at.above}`),
    letGo: () => told.push("let go"),
    release: () => told.push("release"),
  };
  const drags: string[] = [];
  const props = {
    rows,
    loading: false,
    failed: false,
    hasOlder: false,
    loadingOlder: false,
    onLoadOlder: () => undefined,
    onRetry: () => undefined,
    onVisible: () => undefined,
    renderMessage: (row: r<{ event: TimelineEvent }>) =>
      createElement("View", { testID: `row-${row.event.sequence}` }),
    extraData: undefined,
    scroll: {
      onScrollBeginDrag: () => drags.push("begin"),
      onScrollEndDrag: () => undefined,
      onMomentumScrollBegin: () => undefined,
      onMomentumScrollEnd: () => undefined,
    },
    footer: null,
    anchor,
    inset: { top: 134, bottom: 100 },
    keyboardOffset: 26,
    lift,
  };
  const shown = mount(Timeline, props);
  shown.flush();
  return { shown, props, told, drags };
}

const flashList = (tree: unknown): Node => nodes(tree, "FlashList")[0]!;

/** Where a row stands in the hold, as the kit's `Held` draws it: the modal scrim over its content, or the row hidden. */
type Place = "none" | "dimmed" | "covered";

/** Each row as the list draws it: its place in the hold, read from the scrim and the content it wraps. */
function drawnRows(tree: unknown): Place[] {
  const list = flashList(tree);
  const renderItem = list.props.renderItem as (
    info: r<{ item: unknown; index: number }>,
  ) => unknown;
  const scrim = env.theme.color.scrim.modal;
  return rows.map((item, index): Place => {
    const element = draw(() => renderItem({ item, index }), {}) as Node;
    const views = nodes(element, "View");
    const scrims = views.filter(
      (node) => styleOf(node).backgroundColor === scrim,
    );
    // The rows after the held one keep their place but are not drawn, touched or read out, and carry no scrim of their own: the dock's one scrim dims what is under the sheet (AD1-32).
    const covered = views.find((node) => styleOf(node).opacity === 0);
    if (covered !== undefined) {
      expect(scrims).toHaveLength(0);
      const row = views.find((node) => node.props.pointerEvents === "none");
      expect(row?.props.accessibilityElementsHidden).toBe(true);
      expect(row?.props.importantForAccessibility).toBe("no-hide-descendants");
      return "covered";
    }
    if (scrims.length === 0) return "none";
    // Every row above the sheet, the held message included, has the scrim over its content: the one even dim (UL-71-BAND-1).
    const content = views.findIndex(
      (node) => node.props.testID !== undefined || text(node) !== "",
    );
    expect(views.indexOf(scrims[0]!)).toBeGreaterThan(content);
    return "dimmed";
  });
}

test("the timeline holds the sheet's message: the modal scrim over the held message and the rows above it, the rows after it hidden with no scrim of their own; it lets go when the reader drags, and goes back when the sheet goes", () => {
  useThemeKind("ios-glass");
  const index = indexOf(second.messageId);
  const held = timeline({ key: second.targetKey, index, above: 320 });
  expect(held.told).toEqual([`lift ${index} 320`]);
  expect(drawnRows(held.shown.tree)).toEqual(
    rows.map((_row, at): Place => (at <= index ? "dimmed" : "covered")),
  );
  // The reader drags: the list is theirs again, and every row shows with no scrim.
  call(flashList(held.shown.tree), "onScrollBeginDrag", {
    nativeEvent: { contentOffset: { y: 10 } },
  });
  held.shown.update(held.props);
  held.shown.flush();
  expect(held.told).toEqual([`lift ${index} 320`, "let go"]);
  expect(held.drags).toEqual(["begin"]);
  expect(drawnRows(held.shown.tree).every((place) => place === "none")).toBe(
    true,
  );
  // The sheet goes.
  held.shown.update({ ...held.props, lift: null });
  held.shown.flush();
  expect(held.told.at(-1)).toBe("release");

  // With no sheet, nothing is held, dimmed or hidden.
  const free = timeline(null);
  expect(drawnRows(free.shown.tree).every((place) => place === "none")).toBe(
    true,
  );
  expect(free.told).toEqual(["release"]);
});

test("the message the sheet is up for casts no shadow (the scrim sets it apart), and a tap on it shrinks the sheet back", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    if (kind === "android") onAndroid();
    useThemeKind(kind);
    const taps: string[] = [];
    const held = draw(Bubble, {
      view: bubbleFixture(),
      media: null,
      sparkle: null,
      onPress: () => taps.push("collapse"),
    });
    const surface = bubbleSurface(held);
    // The bubble is drawn as any other: the scrim around it does the lifting, so nothing is cast (R-9).
    const style = styleOf(surface);
    expect(style.elevation).toBeUndefined();
    expect(style.shadowRadius).toBeUndefined();
    expect(style.shadowColor).toBeUndefined();
    expect(surface.type).toBe("Pressable");
    expect(surface.props.accessibilityHint).toBe("Hides the reply suggestions");
    call(surface, "onPress");
    expect(taps).toEqual(["collapse"]);
    // Any other bubble takes no tap.
    const plain = bubbleSurface(
      draw(Bubble, { view: bubbleFixture(), media: null, sparkle: null }),
    );
    expect(styleOf(plain).elevation).toBeUndefined();
    expect(plain.props.onPress).toBeUndefined();
    expect(plain.props.accessibilityHint).toBeUndefined();
  }
  onIos();
});

test("the strip's room goes at once from the commit the sheet replaces the strip, and springs away only when the strip goes by itself", () => {
  useThemeKind("ios-glass");
  // The strip is up with its room; the sheet has not measured itself, so no message is held yet.
  const strip = timeline(null);
  strip.shown.update({ ...strip.props, rise: 60 });
  strip.shown.flush();
  media.springs.length = 0;
  // The sheet replaces the strip: the strip's room is gone at once, in the commit the sheet is up in, not on a spring that runs out
  // while the sheet's own room has come (the list rose, fell back and rose again).
  strip.shown.update({ ...strip.props, rise: 0, sheetUp: true });
  strip.shown.flush();
  expect(media.springs).toEqual([]);
  // The strip going away with no sheet (the reply cancelled) is the spring as before.
  const alone = timeline(null);
  alone.shown.update({ ...alone.props, rise: 60 });
  alone.shown.flush();
  media.springs.length = 0;
  alone.shown.update({ ...alone.props, rise: 0 });
  alone.shown.flush();
  expect(media.springs).toEqual([0]);
});
