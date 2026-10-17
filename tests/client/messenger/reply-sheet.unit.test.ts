import { expect, test } from "bun:test";
// The sheet's state module reads the router; the shared stand-ins come first.
import "./native-conversation.support";
import { bottomAnchor } from "../../../packages/client/messenger/src/features/conversation/anchor";
import {
  messageRowIndex,
  timelineRows,
} from "../../../packages/client/messenger/src/features/conversation/bubbles";
import type {
  SheetAction,
  SheetState,
} from "../../../packages/client/messenger/src/features/conversation/reply-sheet";
import {
  openSheetFor,
  pickSuggestion,
  replyTo,
} from "../../../packages/client/messenger/src/features/conversation/reply-start";
import { message } from "./read-model.support";
import { ScrollViewModel } from "./scroll-view.support";

// The sheet's state module reads the router, so it loads after the stand-ins.
const { CLOSED, collapseOnDrag, replySheetState } =
  await import("../../../packages/client/messenger/src/features/conversation/reply-sheet");

// The reply sheet (ui.md 3.4): its states, what a scroll of the timeline does to
// it, how a reply starts, and that a tapped suggestion only fills the composer.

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

test("the sheet opens expanded for a message, and closing puts it all away", () => {
  const open = run([{ kind: "open", target: target("a"), refine: false }]);
  expect(open).toEqual({
    target: target("a"),
    expanded: true,
    refine: false,
  });
  expect(run([{ kind: "close" }], open)).toBe(CLOSED);
  // Closing a closed sheet is no change at all.
  expect(run([{ kind: "close" }])).toBe(CLOSED);
});

test("dragging the timeline puts the half sheet away and leaves the strip, and the strip opens it again", () => {
  const open = run([{ kind: "open", target: target("a"), refine: false }]);
  const strip = run([{ kind: "collapse" }], open);
  expect(strip).toMatchObject({ target: target("a"), expanded: false });
  expect(run([{ kind: "expand" }], strip)).toMatchObject({ expanded: true });
  // Neither applies where there is nothing to put away or open, and the same state comes back, so nothing is drawn again.
  expect(run([{ kind: "collapse" }])).toBe(CLOSED);
  expect(run([{ kind: "expand" }])).toBe(CLOSED);
  expect(run([{ kind: "collapse" }], strip)).toBe(strip);
  expect(run([{ kind: "expand" }], open)).toBe(open);
  // Closing the strip ends the reply's sheet.
  expect(run([{ kind: "close" }], strip)).toBe(CLOSED);
});

test("opening another message starts fresh; opening the open one keeps it and the wand opens its refine row", () => {
  const a = run([{ kind: "open", target: target("a"), refine: false }]);
  const refining = run(
    [{ kind: "open", target: target("a"), refine: true }],
    a,
  );
  expect(refining).toMatchObject({ target: target("a"), refine: true });
  // The refine row stays open while the sheet is put away and opened again for the same message.
  const strip = run([{ kind: "collapse" }], refining);
  expect(strip.refine).toBe(true);
  expect(
    run([{ kind: "open", target: target("a"), refine: false }], strip),
  ).toEqual({ target: target("a"), expanded: true, refine: true });
  // Another message is a new sheet: open, refine closed.
  expect(
    run([{ kind: "open", target: target("b"), refine: false }], strip),
  ).toEqual({ target: target("b"), expanded: true, refine: false });
});

test("only a drag of the timeline collapses the sheet; the scroll that lifts a message does not", () => {
  const calls: string[] = [];
  const handlers = collapseOnDrag(
    {
      onScrollBeginDrag: () => calls.push("media:begin"),
      onScrollEndDrag: () => calls.push("media:end"),
      onMomentumScrollBegin: () => calls.push("media:momentum"),
      onMomentumScrollEnd: () => calls.push("media:momentum-end"),
    },
    () => calls.push("collapse"),
  );
  handlers.onScrollBeginDrag();
  expect(calls).toEqual(["collapse", "media:begin"]);
  calls.length = 0;
  handlers.onMomentumScrollBegin();
  handlers.onMomentumScrollEnd();
  handlers.onScrollEndDrag();
  expect(calls).toEqual(["media:momentum", "media:momentum-end", "media:end"]);
});

test("the message is lifted above the sheet: its row's bottom edge goes to the sheet's top edge", () => {
  const events = [message(1), message(2), message(3)];
  const rows = timelineRows(events, "me", Date.parse(events[2]!.sentAt), null);
  // A day row comes first, so the third message is the fourth row.
  expect(messageRowIndex(rows, "message-3")).toBe(3);
  expect(messageRowIndex(rows, "message-9")).toBe(-1);
  const anchor = bottomAnchor();
  const model = new ScrollViewModel(anchor, {
    height: 700,
    content: 2000,
    y: 1300,
  });
  anchor.reveal(3, 560);
  expect(model.log).toEqual(["index 3 at 1 lifted 560"]);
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
        open: (next: r<{ messageId: string }>, refine?: boolean) =>
          calls.push(`open ${next.messageId} ${String(refine)}`),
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

test("the menu's Reply opens the sheet for a message with suggestions and the reply context alone for the others", () => {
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

test("a tapped suggestion fills the composer with its whole text and closes the sheet; nothing is sent", () => {
  const calls: string[] = [];
  const text = "I can pick her up, I'll leave at 10:30";
  pickSuggestion(text, {
    fill: (filled: string) => calls.push(`fill ${filled}`),
    close: () => calls.push("close"),
  });
  expect(calls).toEqual([`fill ${text}`, "close"]);
});
