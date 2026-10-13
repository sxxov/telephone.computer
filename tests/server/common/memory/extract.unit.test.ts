import {
  extractionKey,
  planExtraction,
  type ExtractionWindow,
  type WindowMessage,
} from "@server/common/memory/extract";
import { memoryResults } from "@server/common/memory/extract-results";
import { validateMemories } from "@server/common/memory/validate";
import { digest } from "@server/common/platform/digest";
import { expect, test } from "bun:test";

const CHAT = "a".repeat(64);
const LIMITS = {
  maxMemories: 32,
  segmentBytes: 256 * 1024,
  messageTextBytes: 64 * 1024,
  contextBytes: 192 * 1024,
};

function message(index: number, fields: Partial<WindowMessage> = {}) {
  return {
    sourceMessageId: `message-${index}`,
    revision: "original",
    sentAt: new Date(Date.UTC(2026, 8, 30, 1, index)).toISOString(),
    senderId: index % 2 === 0 ? "sender-self" : "sender-peer",
    text: `Text ${index}`,
    mediaParts: 0,
    ...fields,
  };
}
function windowOf(messages: readonly WindowMessage[]): ExtractionWindow {
  return {
    chatKey: CHAT,
    messages,
    names: new Map([
      ["sender-self", "Me"],
      ["sender-peer", "Aisha"],
    ]),
    self: new Set(["sender-self"]),
  };
}
const prior = [
  {
    id: "memory-a",
    text: "The workshop is on 2026-10-05.",
    sourceStartAt: "2026-09-20T00:00:00.000Z",
    sourceEndAt: "2026-09-20T01:00:00.000Z",
    calendar: [
      {
        id: "entry-a",
        kind: "date" as const,
        fromDate: "2026-10-05",
        toDate: "2026-10-06",
      },
    ],
  },
  {
    id: "memory-b",
    text: "Ben prefers tea.",
    sourceStartAt: "2026-09-20T00:00:00.000Z",
    sourceEndAt: "2026-09-20T01:00:00.000Z",
    calendar: [],
  },
];

test("one call names messages, senders, prior memories and their entries by refs; media-only messages are counted, not shown", () => {
  const plan = planExtraction(
    windowOf([
      message(0),
      message(1, { text: "", mediaParts: 2 }),
      message(2, { replyToMessageId: "message-0", mediaParts: 1 }),
      message(3, { senderId: "sender-new" }),
    ]),
    prior,
    LIMITS,
  );
  expect(plan.calls).toHaveLength(1);
  expect(plan.calls[0]!.input).toEqual({
    maxMemories: 32,
    participants: [
      { id: "p1", name: "Me", self: true },
      { id: "p2", name: "", self: false },
    ],
    messages: [
      { id: "s1", sentAt: message(0).sentAt, sender: "p1", text: "Text 0" },
      {
        id: "s2",
        sentAt: message(2).sentAt,
        sender: "p1",
        text: "Text 2",
        replyTo: "s1",
      },
      { id: "s3", sentAt: message(3).sentAt, sender: "p2", text: "Text 3" },
    ],
    memories: [
      {
        ...prior[0]!,
        id: "m1",
        calendar: [{ ...prior[0]!.calendar[0]!, id: "c1" }],
      },
      { ...prior[1]!, id: "m2" },
    ],
  });
  expect([plan.mediaSkipped, plan.textTruncated]).toEqual([3, 0]);
  expect(plan.refs.messages.get("s2")?.sourceMessageId).toBe("message-2");
  expect([...plan.refs.memories]).toEqual([
    ["m1", "memory-a"],
    ["m2", "memory-b"],
  ]);
  expect([...plan.refs.calendar]).toEqual([["c1", "entry-a"]]);
  // The window's range spans its shown messages.
  expect(plan.calls[0]!.scope.range).toEqual({
    startAt: message(0).sentAt,
    endAt: new Date(Date.parse(message(3).sentAt) + 1).toISOString(),
  });
});

test("a window without text plans no call", () => {
  const plan = planExtraction(
    windowOf([
      message(0, { text: " ", mediaParts: 1 }),
      message(1, { text: "" }),
    ]),
    prior,
    LIMITS,
  );
  expect(plan.calls).toEqual([]);
  expect(plan.mediaSkipped).toBe(1);
});

test("a long window is split into calls within the segment bound, sharing the memory allowance; each call admits only its own messages", () => {
  const text = "x".repeat(1000);
  const messages = Array.from({ length: 40 }, (_, index) =>
    message(index, { text }),
  );
  const plan = planExtraction(windowOf(messages), prior, {
    ...LIMITS,
    segmentBytes: 10 * 1024,
  });
  // About 1,080 bytes a message: nine fit each 10 KiB segment.
  expect(plan.calls.length).toBe(5);
  const ids = plan.calls.flatMap((call) =>
    call.input.messages.map((item) => item.id),
  );
  expect(ids).toEqual(messages.map((_, index) => `s${index + 1}`));
  for (const call of plan.calls) {
    expect(call.input.maxMemories).toBe(6);
    expect(
      Buffer.byteLength(
        JSON.stringify([call.input.messages, call.input.participants]),
      ),
    ).toBeLessThanOrEqual(10 * 1024 + 64);
    expect(call.input.memories.map((item) => item.id)).toEqual(["m1", "m2"]);
  }
  // A memory of the second call citing a message only the first call showed is not admitted.
  const second = plan.calls[1]!;
  const outside = {
    content: "x",
    sourceRefIds: ["s1"],
    supersedesIds: [],
    calendar: [],
  };
  expect(validateMemories([outside], second.scope, new Set()).rejected).toEqual(
    {
      citation_not_admitted: 1,
    },
  );
});

test("however escape-heavy the text, each call's input stays inside its bounds as the request carries it", () => {
  const quoted = '"\\\n'.repeat(500);
  const heavy = Array.from({ length: 20 }, (_, index) => ({
    ...prior[1]!,
    id: `memory-${index}`,
    text: '"'.repeat(8 * 1024),
  }));
  const plan = planExtraction(
    windowOf(
      Array.from({ length: 300 }, (_, index) =>
        message(index, { text: quoted }),
      ),
    ),
    heavy,
    LIMITS,
  );
  expect(plan.calls.length).toBeGreaterThan(1);
  for (const call of plan.calls) {
    const carried = (value: unknown) =>
      Buffer.byteLength(JSON.stringify(JSON.stringify(value)));
    expect(
      carried([call.input.messages, call.input.participants]),
    ).toBeLessThanOrEqual(LIMITS.segmentBytes + 1024);
    expect(carried(call.input.memories)).toBeLessThanOrEqual(
      LIMITS.contextBytes + 1024,
    );
  }
});

test("an overlong message is cut at a code point and marked; prior memories past the context bound are left out", () => {
  const plan = planExtraction(
    windowOf([message(0, { text: `${"é".repeat(40)}${"😀".repeat(40)}` })]),
    prior,
    { ...LIMITS, messageTextBytes: 100, contextBytes: 300 },
  );
  const [shown] = plan.calls[0]!.input.messages;
  expect(shown?.truncated).toBe(true);
  expect(shown!.text).toBe(`${"é".repeat(40)}${"😀".repeat(5)}`);
  expect(plan.textTruncated).toBe(1);
  expect(plan.calls[0]!.input.memories.map((item) => item.id)).toEqual(["m1"]);
  expect([...plan.refs.memories.values()]).toEqual(["memory-a"]);
});

test("accepted memories become commit rows with refs resolved to stored identities", () => {
  const plan = planExtraction(
    windowOf([message(0), message(1)]),
    prior,
    LIMITS,
  );
  const call = plan.calls[0]!;
  const checked = validateMemories(
    [
      {
        content:
          "The workshop moved to 2026-10-07; the call is at 10:00 UTC+08:00.",
        sourceRefIds: ["s2", "s1"],
        supersedesIds: ["m1"],
        calendar: [
          {
            kind: "date",
            previousEntryId: "c1",
            fromDate: "2026-10-07",
            toDate: "2026-10-08",
          },
          {
            kind: "instant",
            previousEntryId: null,
            fromAt: "2026-10-08T02:00:00.000Z",
            toAt: "2026-10-08T02:00:00.000Z",
            timeZone: "+08:00",
            timeZoneSourceRefId: "s2",
          },
        ],
      },
      {
        content: "Aisha likes tea.",
        sourceRefIds: ["s2"],
        supersedesIds: [],
        calendar: [],
      },
    ],
    call.scope,
    new Set(),
  );
  const source = (index: number) => ({
    sourceMessageId: `message-${index}`,
    revision: "original",
  });
  expect(memoryResults(checked.accepted, plan.refs)).toEqual({
    memories: [
      {
        content:
          "The workshop moved to 2026-10-07; the call is at 10:00 UTC+08:00.",
        sourceStartAt: message(0).sentAt,
        sourceEndAt: new Date(Date.parse(message(1).sentAt) + 1).toISOString(),
      },
      {
        content: "Aisha likes tea.",
        sourceStartAt: message(1).sentAt,
        sourceEndAt: new Date(Date.parse(message(1).sentAt) + 1).toISOString(),
      },
    ],
    citations: [
      { memory: 0, ...source(1) },
      { memory: 0, ...source(0) },
      { memory: 1, ...source(1) },
    ],
    supersessions: [{ memory: 0, supersedesMemoryId: "memory-a" }],
    calendar: [
      {
        memory: 0,
        kind: "date",
        previousEntryId: "entry-a",
        fromDate: "2026-10-07",
        toDate: "2026-10-08",
      },
      {
        memory: 0,
        kind: "instant",
        previousEntryId: null,
        fromAt: "2026-10-08T02:00:00.000Z",
        toAt: "2026-10-08T02:00:00.000Z",
        timeZone: "+08:00",
        timeZoneSource: source(1),
      },
    ],
  });
});

test("the extraction key digests the chat, the window, the model and the prompt", () => {
  const inputs = {
    chatKey: CHAT,
    windowDigest: "d".repeat(64),
    model: "gpt-6-luna",
    promptRev: "0123456789ab",
  };
  expect(extractionKey(inputs)).toBe(digest("extraction.v1", inputs));
  expect(extractionKey({ ...inputs, promptRev: "ba9876543210" })).not.toBe(
    extractionKey(inputs),
  );
});
