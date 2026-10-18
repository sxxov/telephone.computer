import { expect, test } from "bun:test";
// The sheet's modules load React Native; the shared stand-ins come first.
import "./native-conversation.support";
import type {
  SheetAction,
  SheetState,
} from "../../../packages/client/messenger/src/features/conversation/reply-sheet";
import {
  openSheetFor,
  pickSuggestion,
  replyTo,
} from "../../../packages/client/messenger/src/features/conversation/reply-start";
import {
  sheetCollapses,
  sheetOffset,
  swipeOffset,
  swipeProgress,
  swipeReplies,
} from "../../../packages/client/messenger/src/features/conversation/gestures";
import {
  quickSend,
  quickSendable,
} from "../../../packages/client/messenger/src/features/composer/quick-send";
import { message } from "./read-model.support";
import { option } from "./suggestion-options.support";

const { CLOSED, collapseAfterScroll, replySheetState } =
  await import("../../../packages/client/messenger/src/features/conversation/reply-sheet");
const { sheetRoom } =
  await import("../../../packages/client/messenger/src/features/conversation/use-sheet-drag");
const { sheetOptions } =
  await import("../../../packages/client/messenger/src/features/conversation/sheet-options");

// The reply sheet (C137): its states, what shrinks it back, the numbers of
// its gestures and of swipe to reply, how a reply starts, what the sheet
// lists, and the inline group's quick send.

const target = (key: string) => ({
  targetKey: key.repeat(64),
  messageId: `message-${key}`,
  sentAt: "2026-10-01T00:00:00.000Z",
  sequence: "1",
});

function run(
  actions: readonly r<SheetAction>[],
  from: SheetState = CLOSED,
): SheetState {
  return actions.reduce<SheetState>(replySheetState, from);
}

test("the sheet opens up for a message, and closing puts it all away", () => {
  const open = run([{ kind: "open", target: target("a"), ask: false }]);
  expect(open).toEqual({ target: target("a"), expanded: true, ask: false });
  expect(run([{ kind: "close" }], open)).toBe(CLOSED);
  // Closing a closed sheet is no change at all.
  expect(run([{ kind: "close" }])).toBe(CLOSED);
});

test("shrinking the sheet leaves its strip, and the strip brings it up again", () => {
  const open = run([{ kind: "open", target: target("a"), ask: true }]);
  const strip = run([{ kind: "collapse" }], open);
  expect(strip).toEqual({ target: target("a"), expanded: false, ask: false });
  expect(run([{ kind: "expand" }], strip)).toMatchObject({ expanded: true });
  // Neither applies where there is nothing to shrink or bring up, and the same state comes back, so nothing is drawn again.
  expect(run([{ kind: "collapse" }])).toBe(CLOSED);
  expect(run([{ kind: "expand" }])).toBe(CLOSED);
  expect(run([{ kind: "collapse" }], strip)).toBe(strip);
  expect(run([{ kind: "expand" }], open)).toBe(open);
  // Closing the strip ends the reply's sheet.
  expect(run([{ kind: "close" }], strip)).toBe(CLOSED);
});

test("opening another message starts fresh; the wand opens the sheet on its Ask field", () => {
  const a = run([{ kind: "open", target: target("a"), ask: false }]);
  expect(run([{ kind: "open", target: target("a"), ask: true }], a)).toEqual({
    target: target("a"),
    expanded: true,
    ask: true,
  });
  const strip = run([{ kind: "collapse" }], a);
  expect(
    run([{ kind: "open", target: target("b"), ask: false }], strip),
  ).toEqual({ target: target("b"), expanded: true, ask: false });
});

test("a scroll that travels 300 points from where the drag began shrinks the sheet; shorter ones and the app's own scrolls do not", () => {
  const calls: string[] = [];
  const handlers = collapseAfterScroll(
    {
      onScrollBeginDrag: () => calls.push("media:begin"),
      onScrollEndDrag: () => calls.push("media:end"),
      onMomentumScrollBegin: () => calls.push("media:momentum"),
      onMomentumScrollEnd: () => calls.push("media:momentum-end"),
    },
    () => calls.push("collapse"),
    300,
  );
  const at = (y: number) => ({ nativeEvent: { contentOffset: { y } } });
  handlers.onScrollBeginDrag(at(500));
  handlers.onScrollEndDrag(at(250));
  expect(calls).toEqual(["media:begin", "media:end"]);
  calls.length = 0;
  // Down or up: the distance counts either way, and only once per drag.
  handlers.onScrollBeginDrag(at(500));
  handlers.onScrollEndDrag(at(810));
  handlers.onMomentumScrollBegin();
  handlers.onMomentumScrollEnd(at(1400));
  expect(calls).toEqual([
    "media:begin",
    "collapse",
    "media:end",
    "media:momentum",
    "media:momentum-end",
  ]);
  calls.length = 0;
  // A glide with no drag before it (the list following new messages) never shrinks it.
  handlers.onMomentumScrollBegin();
  handlers.onMomentumScrollEnd(at(3000));
  expect(calls).toEqual(["media:momentum", "media:momentum-end"]);
});

test("the sheet follows a drag down only, and lets go into its strip at 300 points or on a flick", () => {
  expect(sheetOffset(-40)).toBe(0);
  expect(sheetOffset(120)).toBe(120);
  expect(sheetCollapses(299, 0)).toBe(false);
  expect(sheetCollapses(300, 0)).toBe(true);
  // A flick: fast, and moved a little.
  expect(sheetCollapses(48, 1000)).toBe(true);
  expect(sheetCollapses(47, 3000)).toBe(false);
  expect(sheetCollapses(100, 999)).toBe(false);
});

test("a swipe to reply follows the finger to 64 points, then is held, never past 96, and replies past 64", () => {
  expect(swipeOffset(-30)).toBe(0);
  expect(swipeOffset(40)).toBe(40);
  expect(swipeOffset(64)).toBe(64);
  expect(swipeOffset(100)).toBeCloseTo(64 + 36 * 0.35);
  expect(swipeOffset(400)).toBe(96);
  expect(swipeReplies(63)).toBe(false);
  expect(swipeReplies(64)).toBe(true);
  expect(swipeProgress(0)).toBe(0);
  expect(swipeProgress(32)).toBe(0.5);
  expect(swipeProgress(200)).toBe(1);
});

test("the sheet takes what is left between the bar and the composer, about half the screen with the keyboard down, and never less than its handle, message and Ask need", () => {
  // 800 tall, 118 above, 90 below: 592 left, half the screen-ish is 480.
  expect(sheetRoom({ window: 800, above: 118, below: 90, keyboard: 0 })).toBe(
    480,
  );
  // With the keyboard up it takes all that is left above it.
  expect(sheetRoom({ window: 800, above: 118, below: 90, keyboard: 300 })).toBe(
    292,
  );
  // A small screen with a keyboard still gets the least it needs; its suggestions scroll.
  expect(sheetRoom({ window: 600, above: 118, below: 90, keyboard: 300 })).toBe(
    200,
  );
});

test("the sheet lists three suggestions, the answer to an ask first, never the same text twice", () => {
  const view = {
    kind: "options",
    options: ["A", "B", "C"].map((value) => option(value)),
  } as const;
  expect(sheetOptions(null, view).map((row) => row.text)).toEqual([
    "A",
    "B",
    "C",
  ]);
  expect(sheetOptions("Asked", view).map((row) => row.text)).toEqual([
    "Asked",
    "A",
    "B",
  ]);
  expect(sheetOptions("B", view).map((row) => row.text)).toEqual([
    "B",
    "A",
    "C",
  ]);
  // The answer names no memories; with no options yet it stands alone.
  expect(sheetOptions("Asked", { kind: "loading" })).toEqual([
    { text: "Asked", sources: { total: 0, memories: [] } },
  ]);
  expect(sheetOptions(null, { kind: "loading" })).toEqual([]);
});

test("the first suggestion's button sends only where the chat sends and the composer is empty or holds that text", () => {
  expect(quickSendable(true, "", "Yes")).toBe(true);
  expect(quickSendable(true, "  ", "Yes")).toBe(true);
  expect(quickSendable(true, "Yes", "Yes")).toBe(true);
  // A draft the person is writing is never replaced and sent in one tap.
  expect(quickSendable(true, "I think", "Yes")).toBe(false);
  expect(quickSendable(false, "", "Yes")).toBe(false);
  expect(quickSendable(true, "", undefined)).toBe(false);
});

test("a quick send replies to the message with an explicit reply link, puts the text in the draft and sends it, in that order", async () => {
  const calls: string[] = [];
  const steps = (canReply: boolean, readable = true) => ({
    canReply,
    readReply: (event: r<{ messageId: string }>) => {
      calls.push(`read ${event.messageId}`);
      return Promise.resolve(
        readable
          ? {
              chat: {
                network: "whatsapp",
                accountId: "a",
                conversationId: "c",
              },
              messageId: event.messageId,
            }
          : null,
      );
    },
    setReply: (source: r<{ messageId: string }>) =>
      calls.push(`reply ${source.messageId}`),
    setText: (text: string) => calls.push(`text ${text}`),
    send: () => {
      calls.push("send");
      return Promise.resolve(true);
    },
  });
  expect(await quickSend(steps(true) as never, message(1), "Yes")).toBe(true);
  expect(calls).toEqual([
    "read message-1",
    "reply message-1",
    "text Yes",
    "send",
  ]);
  calls.length = 0;
  // A message that can no longer be replied to is answered without the link; a chat with no replies gets the text alone.
  await quickSend(steps(true, false) as never, message(1), "Yes");
  expect(calls).toEqual(["read message-1", "text Yes", "send"]);
  calls.length = 0;
  await quickSend(steps(false) as never, message(1), "Yes");
  expect(calls).toEqual(["text Yes", "send"]);
});

const events = [message(1), message(2, { removed: true })];
const listed = {
  sourceMessageId: "message-1",
  targetKey: "a".repeat(64),
  sentAt: "2026-10-01T00:00:00.000Z",
};

function steps(canReply = true) {
  const calls: string[] = [];
  return {
    calls,
    steps: {
      sheet: {
        open: (next: r<{ messageId: string }>, ask?: boolean) =>
          calls.push(`open ${next.messageId} ${String(ask)}`),
      },
      composer: {
        canReply,
        selectReply: (event: r<{ messageId: string }>) =>
          calls.push(`reply ${event.messageId}`),
      },
    },
  };
}

test("opening the sheet for a message is replying to it, where the chat takes replies", () => {
  const sending = steps();
  openSheetFor(sending.steps, events, target("1"), false);
  expect(sending.calls).toEqual(["open message-1 false", "reply message-1"]);
  // A chat that takes no replies gets the sheet but no reply context; a removed message gets no reply either.
  const quiet = steps(false);
  openSheetFor(quiet.steps, events, target("1"), true);
  expect(quiet.calls).toEqual(["open message-1 true"]);
  const removed = steps();
  openSheetFor(removed.steps, events, target("2"), false);
  expect(removed.calls).toEqual(["open message-2 false"]);
});

test("the menus' Reply and a swipe to reply open the sheet for a message with suggestions and the reply context alone for the others", () => {
  const space = {
    events,
    replyable: new Map([["message-1", listed]]),
    scope: {} as never,
  };
  const withSuggestions = steps();
  replyTo(withSuggestions.steps, space, events[0]!);
  expect(withSuggestions.calls).toEqual([
    "open message-1 false",
    "reply message-1",
  ]);
  // Outside a Space there is no sheet: only the reply context.
  const outside = steps();
  replyTo(outside.steps, { ...space, scope: null }, events[0]!);
  expect(outside.calls).toEqual(["reply message-1"]);
  // A message that needs no reply has no suggestions either.
  const plain = steps();
  replyTo(plain.steps, { ...space, replyable: new Map() }, events[0]!);
  expect(plain.calls).toEqual(["reply message-1"]);
  // A removed message gets nothing, and a chat that takes no replies gets no reply context.
  const gone = steps();
  replyTo(gone.steps, { ...space, replyable: new Map() }, events[1]!);
  expect(gone.calls).toEqual([]);
  const quiet = steps(false);
  replyTo(quiet.steps, { ...space, replyable: new Map() }, events[0]!);
  expect(quiet.calls).toEqual([]);
});

test("a tapped suggestion fills the composer with its whole text and shrinks the sheet; nothing is sent", () => {
  const calls: string[] = [];
  const text = "I can pick her up, I'll leave at 10:30";
  pickSuggestion(text, {
    fill: (filled: string) => calls.push(`fill ${filled}`),
    close: () => calls.push("close"),
  });
  expect(calls).toEqual([`fill ${text}`, "close"]);
});
