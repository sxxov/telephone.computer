import { expect, test } from "bun:test";
import {
  scanMessages,
  type MessageRef,
  type MessageSelector,
  type ScanResult,
} from "./ownership";

const messages: r<MessageRef[]> = [
  { conversationId: "chat-a", sentAt: 10, senderId: "me", body: "hello" },
  {
    conversationId: "chat-b",
    sentAt: 20,
    senderId: "peer",
    body: "different chat",
  },
  { conversationId: "chat-a", sentAt: 30, senderId: "peer", body: "reply" },
];

const allMessages: r<MessageSelector> = (_message: r<MessageRef>) => true;
const sentByMe: r<MessageSelector> = (message: r<MessageRef>) =>
  message.senderId === "me";

test("repeated scans overwrite every result field", () => {
  const out: wr<ScanResult> = { count: 99, newestAt: 99, bodyChars: 99 };

  expect(scanMessages(messages, "chat-a", allMessages, out)).toBe(2);
  expect(out).toEqual({ count: 2, newestAt: 30, bodyChars: 10 });

  expect(scanMessages(messages, "chat-a", sentByMe, out)).toBe(1);
  expect(out).toEqual({ count: 1, newestAt: 10, bodyChars: 5 });
});

test("empty results reset the caller-owned output", () => {
  const out: wr<ScanResult> = { count: 3, newestAt: 30, bodyChars: 24 };

  expect(scanMessages(messages, "missing-chat", allMessages, out)).toBe(0);
  expect(out).toEqual({ count: 0, newestAt: 0, bodyChars: 0 });
});

test("selector exceptions leave the previous output unchanged", () => {
  const out: wr<ScanResult> = { count: 7, newestAt: 70, bodyChars: 700 };
  const before = { ...out };
  const throwingSelector: r<MessageSelector> = (message: r<MessageRef>) => {
    if (message.sentAt === 30) throw new Error("selector failed");
    return true;
  };

  expect(() => scanMessages(messages, "chat-a", throwingSelector, out)).toThrow(
    "selector failed",
  );
  expect(out).toEqual(before);
});

test("overlapping async callers keep independent outputs", async () => {
  const sentOutput: wr<ScanResult> = { count: 0, newestAt: 0, bodyChars: 0 };
  const allOutput: wr<ScanResult> = { count: 0, newestAt: 0, bodyChars: 0 };

  const sentRequest = (async () => {
    await Bun.sleep(2);
    return scanMessages(messages, "chat-a", sentByMe, sentOutput);
  })();
  const allRequest = (async () => {
    await Bun.sleep(1);
    return scanMessages(messages, "chat-a", allMessages, allOutput);
  })();

  expect(await Promise.all([sentRequest, allRequest])).toEqual([1, 2]);
  expect(sentOutput).toEqual({ count: 1, newestAt: 10, bodyChars: 5 });
  expect(allOutput).toEqual({ count: 2, newestAt: 30, bodyChars: 10 });
});
