import { expect, test } from "bun:test";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";
import { timelineRows } from "../../../packages/client/messenger/src/features/conversation/bubbles";
import { sheetLift } from "../../../packages/client/messenger/src/features/conversation/lift";
import {
  bubbleFixture,
  call,
  draw,
  env,
  loadSource,
  nodes,
  styleOf,
  useThemeKind,
  type Node,
} from "./conversation.support";
import { createElement, mount } from "./ui.support";
import { message } from "./read-model.support";
import { onAndroid, onIos } from "./native-conversation.support";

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

/** An anchor on a list that records what it is told to do. */
function heldList() {
  const anchor = bottomAnchor();
  const log: string[] = [];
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
  });
  const at = (y: number, content = 2_000) =>
    anchor.onScroll({
      nativeEvent: {
        contentOffset: { y },
        contentInset: { bottom: 0 },
        contentSize: { height: content },
        layoutMeasurement: { height: 700 },
      },
    });
  anchor.onLayout({ nativeEvent: { layout: { height: 700 } } });
  anchor.onContentSizeChange(0, 2_000);
  return { anchor, log, at };
}

test("held, the message's bottom sits the floating area's height (and the keyboard's padding) above the list's bottom, scrolled to with an animation", () => {
  const { anchor, log, at } = heldList();
  at(1_300);
  anchor.lift({ index: 7, above: 320 });
  expect(log).toEqual(["index 7 at 320 from the bottom animated (position 1)"]);
  // The keyboard comes up under the Ask field: its padding adds to the room under the message.
  anchor.setPadding(280);
  anchor.lift({ index: 7, above: 300 });
  expect(log.at(-1)).toBe("index 7 at 580 from the bottom (position 1)");
});

test("while it holds a row, the list puts the row back when its content or height changes, instead of following the newest rows", () => {
  const { anchor, log, at } = heldList();
  at(1_300);
  anchor.lift({ index: 7, above: 320 });
  log.length = 0;
  // The sheet's padding grows the content; a message arrives.
  anchor.onContentSizeChange(0, 2_300);
  anchor.onContentSizeChange(0, 2_380);
  anchor.onLayout({ nativeEvent: { layout: { height: 650 } } });
  expect(log).toEqual([
    "index 7 at 320 from the bottom (position 1)",
    "index 7 at 320 from the bottom (position 1)",
    "index 7 at 320 from the bottom (position 1)",
  ]);
  // The same numbers again move nothing.
  anchor.onContentSizeChange(0, 2_380);
  expect(log).toHaveLength(3);
});

test("when the sheet goes the list goes back: to its end if it showed it, else to where the reader was", () => {
  const atEnd = heldList();
  atEnd.at(1_300);
  atEnd.anchor.lift({ index: 7, above: 320 });
  atEnd.anchor.release();
  expect(atEnd.log.at(-1)).toBe("end animated");
  // Released once, it does nothing more.
  atEnd.anchor.release();
  expect(atEnd.log.at(-1)).toBe("end animated");

  const up = heldList();
  up.at(400);
  up.anchor.lift({ index: 2, above: 320 });
  up.anchor.release();
  expect(up.log.at(-1)).toBe("offset 400 animated");
});

test("a drag hands the list back to the reader: the row is let go, and the sheet going moves nothing", () => {
  const { anchor, log, at } = heldList();
  at(400);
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

/** Each row as the list draws it, and whether it is hidden. */
function drawnRows(tree: unknown) {
  const list = flashList(tree);
  const renderItem = list.props.renderItem as (
    info: r<{ item: unknown; index: number }>,
  ) => unknown;
  return rows.map((item, index) => {
    const element = draw(() => renderItem({ item, index }), {}) as Node;
    const hidden = nodes(element, "View").some(
      (node) => styleOf(node).opacity === 0,
    );
    return hidden;
  });
}

test("the timeline holds the sheet's message and hides the rows after it, which the sheet covers; it lets go when the reader drags, and goes back when the sheet goes", () => {
  useThemeKind("ios-glass");
  const index = indexOf(second.messageId);
  const held = timeline({ key: second.targetKey, index, above: 320 });
  expect(held.told).toEqual([`lift ${index} 320`]);
  expect(drawnRows(held.shown.tree)).toEqual(
    rows.map((_row, at) => at > index),
  );
  // The reader drags: the list is theirs again, and every row shows.
  call(flashList(held.shown.tree), "onScrollBeginDrag", {
    nativeEvent: { contentOffset: { y: 10 } },
  });
  held.shown.update(held.props);
  held.shown.flush();
  expect(held.told).toEqual([`lift ${index} 320`, "let go"]);
  expect(held.drags).toEqual(["begin"]);
  expect(drawnRows(held.shown.tree).some(Boolean)).toBe(false);
  // The sheet goes.
  held.shown.update({ ...held.props, lift: null });
  held.shown.flush();
  expect(held.told.at(-1)).toBe("release");

  // With no sheet, nothing is held or hidden.
  const free = timeline(null);
  expect(drawnRows(free.shown.tree).some(Boolean)).toBe(false);
  expect(free.told).toEqual(["release"]);
});

test("the message the sheet is up for floats, lifted by a soft shadow (level 2 elevation on Android), and a tap on it shrinks the sheet back", () => {
  for (const kind of ["ios-glass", "android"] as const) {
    if (kind === "android") onAndroid();
    useThemeKind(kind);
    const taps: string[] = [];
    const lifted = draw(Bubble, {
      view: bubbleFixture(),
      media: null,
      sparkle: null,
      lifted: true,
      onPress: () => taps.push("collapse"),
    });
    const [surface] = nodes(lifted, "Pressable");
    if (kind === "android") expect(styleOf(surface!).elevation).toBe(3);
    else
      expect(styleOf(surface!)).toMatchObject({
        shadowColor: env.theme.tokens.scrim,
        shadowRadius: 12,
      });
    expect(surface!.props.accessibilityHint).toBe(
      "Hides the reply suggestions",
    );
    call(surface!, "onPress");
    expect(taps).toEqual(["collapse"]);
    // Any other bubble has no shadow and takes no tap.
    const [plain] = nodes(
      draw(Bubble, { view: bubbleFixture(), media: null, sparkle: null }),
      "Pressable",
    );
    expect(styleOf(plain!).elevation).toBeUndefined();
    expect(styleOf(plain!).shadowRadius).toBeUndefined();
    expect(plain!.props.onPress).toBeUndefined();
  }
  onIos();
});
