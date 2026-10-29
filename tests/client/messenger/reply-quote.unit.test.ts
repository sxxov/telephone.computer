import { expect, test } from "bun:test";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { quoteReply } from "../../../packages/client/messenger/src/features/conversation/reply-start";

// A swipe to reply quotes the message in the strip and puts the person in the field, as WhatsApp does (C150): it opens no sheet.

const event = (removed: boolean) =>
  ({ messageId: "m1", removed }) as unknown as TimelineEvent;

function composer(canReply: boolean) {
  const calls: string[] = [];
  return {
    calls,
    // The dock lets the focus wait for the strip: here it runs when the test says so.
    later: [] as (() => void)[],
    steps: {
      canReply,
      selectReply: (picked: r<TimelineEvent>) =>
        calls.push(`quote ${picked.messageId}`),
      askFocus: () => calls.push("focus"),
    },
  };
}

test("a swipe quotes the message in the strip, then asks the field for the keyboard", () => {
  const { calls, steps, later } = composer(true);
  quoteReply(steps, event(false), (focus) => later.push(focus));
  // The message is quoted at once; the field waits for the strip to arrive, and then takes the keyboard.
  expect(calls).toEqual(["quote m1"]);
  later.forEach((focus) => focus());
  expect(calls).toEqual(["quote m1", "focus"]);
});

test("a chat that takes no reply, or a message that is gone, does nothing", () => {
  const closed = composer(false);
  quoteReply(closed.steps, event(false), (focus) => focus());
  const gone = composer(true);
  quoteReply(gone.steps, event(true), (focus) => focus());
  expect([...closed.calls, ...gone.calls]).toEqual([]);
});
