import type {
  ExtractionWindow,
  WindowMessage,
} from "@server/common/memory/extract";
import {
  checkReplyability,
  ClassifyReplyabilityInput,
  planReplyability,
} from "@server/common/suggest/replyability";
import { type } from "arktype";
import { expect, test } from "bun:test";

const LIMITS = {
  maxTargets: 100,
  segmentBytes: 96 * 1024,
  messageTextBytes: 4 * 1024,
  contextMessages: 8,
};

function message(
  index: number,
  senderId: string,
  text: string,
  extra: Partial<WindowMessage> = {},
): WindowMessage {
  return {
    sourceMessageId: `message-${index}`,
    revision: "original",
    sentAt: new Date(Date.UTC(2026, 9, 12, 8, index)).toISOString(),
    senderId,
    text,
    mediaParts: 0,
    ...extra,
  };
}

function windowOf(messages: readonly WindowMessage[]): ExtractionWindow {
  return {
    chatKey: "a".repeat(64),
    messages,
    names: new Map([
      ["aisha", "Aisha"],
      ["owner", "Me"],
    ]),
    self: new Set(["owner"]),
  };
}

const chat = windowOf([
  message(1, "aisha", "Are you free for dinner on Friday?"),
  message(2, "owner", "Let me check"),
  message(3, "aisha", "ok"),
  message(4, "aisha", "", { mediaParts: 1 }),
  message(5, "aisha", "Bring the charger pls", {
    replyToMessageId: "message-2",
  }),
  message(6, "owner", "", { mediaParts: 1 }),
]);

test("one call classifies every incoming message with text, with the whole window as context", () => {
  const plan = planReplyability(chat, LIMITS);
  expect(plan.withoutText).toBe(1);
  expect(plan.calls).toHaveLength(1);
  const call = plan.calls[0]!;
  expect(call.input).toEqual({
    participants: [
      { id: "p1", name: "Aisha", self: false },
      { id: "p2", name: "Me", self: true },
    ],
    messages: [
      {
        id: "s1",
        sentAt: "2026-10-12T08:01:00.000Z",
        sender: "p1",
        text: "Are you free for dinner on Friday?",
      },
      {
        id: "s2",
        sentAt: "2026-10-12T08:02:00.000Z",
        sender: "p2",
        text: "Let me check",
      },
      {
        id: "s3",
        sentAt: "2026-10-12T08:03:00.000Z",
        sender: "p1",
        text: "ok",
      },
      {
        id: "s4",
        sentAt: "2026-10-12T08:05:00.000Z",
        sender: "p1",
        text: "Bring the charger pls",
        replyTo: "s2",
      },
    ],
    targets: ["s1", "s3", "s4"],
  });
  expect([...call.targets]).toEqual([
    ["s1", "message-1"],
    ["s3", "message-3"],
    ["s4", "message-5"],
  ]);
  expect(ClassifyReplyabilityInput.allows(call.input)).toBe(true);
  // The model sees refs, never the device's message or sender ids.
  expect(JSON.stringify(call.input)).not.toContain("message-");
  expect(JSON.stringify(call.input)).not.toContain("aisha");
});

test("a window without incoming text makes no call", () => {
  const plan = planReplyability(
    windowOf([
      message(1, "owner", "Running late"),
      message(2, "aisha", " ", { mediaParts: 1 }),
    ]),
    LIMITS,
  );
  expect(plan).toEqual({ calls: [], withoutText: 1 });
});

test("foreign, repeated and missing ids are dropped and counted; answers map to source ids", () => {
  const call = planReplyability(chat, LIMITS).calls[0]!;
  const check = checkReplyability(
    {
      targets: [
        { id: "s1", replyable: true },
        // The owner's own message, a message outside the window and a repeat.
        { id: "s2", replyable: true },
        { id: "s99", replyable: true },
        { id: "s1", replyable: false },
        { id: "s4", replyable: false },
      ],
    },
    call,
  );
  expect(check).toEqual({
    results: [
      { sourceMessageId: "message-1", replyable: true },
      { sourceMessageId: "message-5", replyable: false },
    ],
    foreign: 2,
    duplicate: 1,
    unanswered: 1,
  });
});

test("the input schema refuses a target that is the owner's or not in the call", () => {
  const input = planReplyability(chat, LIMITS).calls[0]!.input;
  expect(ClassifyReplyabilityInput.allows(input)).toBe(true);
  for (const targets of [["s2"], ["s9"], ["s1", "s1"], []]) {
    const checked = ClassifyReplyabilityInput({ ...input, targets });
    expect(checked instanceof type.errors).toBe(true);
  }
});

test("a long window splits by target count; later calls repeat earlier messages as context only", () => {
  const messages = Array.from({ length: 300 }, (_, index) =>
    message(index + 1, index % 4 === 3 ? "owner" : "aisha", `msg ${index}`),
  );
  const plan = planReplyability(windowOf(messages), LIMITS);
  expect(plan.calls.map((call) => call.targets.size)).toEqual([100, 100, 25]);
  const classified = plan.calls.flatMap((call) => [...call.targets.values()]);
  const incoming = messages.filter((item) => item.senderId !== "owner");
  expect(classified).toEqual(incoming.map((item) => item.sourceMessageId));
  const [, second] = plan.calls;
  expect(second!.input.messages).toHaveLength(8 + 133);
  // The repeated messages come first and are not targets.
  const context = second!.input.messages.slice(0, 8).map((item) => item.id);
  expect(context.some((id) => second!.targets.has(id))).toBe(false);
  for (const call of plan.calls)
    expect(ClassifyReplyabilityInput.allows(call.input)).toBe(true);
});

test("a window past the request bound splits by bytes and long texts are cut", () => {
  const long = "x".repeat(10_000);
  const messages = Array.from({ length: 40 }, (_, index) =>
    message(index + 1, "aisha", `${index} ${long}`),
  );
  const plan = planReplyability(windowOf(messages), {
    ...LIMITS,
    segmentBytes: 32 * 1024,
  });
  expect(plan.calls.length).toBeGreaterThan(1);
  for (const call of plan.calls) {
    expect(Buffer.byteLength(JSON.stringify(call.input))).toBeLessThan(
      2 * 32 * 1024,
    );
    expect(call.input.messages.every((item) => item.truncated === true)).toBe(
      true,
    );
  }
  expect(plan.calls.reduce((sum, call) => sum + call.targets.size, 0)).toBe(40);
});

test("the owner is listed by name even when the owner wrote nothing in the window", () => {
  const plan = planReplyability(
    windowOf([message(1, "aisha", "Me, can you bring the cake?")]),
    LIMITS,
  );
  expect(plan.calls[0]!.input.participants).toEqual([
    { id: "p1", name: "Aisha", self: false },
    { id: "p2", name: "Me", self: true },
  ]);
  expect(ClassifyReplyabilityInput.allows(plan.calls[0]!.input)).toBe(true);
});
